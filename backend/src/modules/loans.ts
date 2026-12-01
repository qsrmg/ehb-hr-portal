// Loan / Salary Advance Policy (effective 5 October 2026): Finance-only actions once a loan is approved
// (recording an instalment recovered, early settlement, withdrawing the facility) and the Finance overview.
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { notify } from "../lib/notify.js";
import { HttpError } from "../middleware/error.js";
import { currentUser, hasRole, requireAuth, requireRole, type AuthUser } from "../middleware/auth.js";
import { pkr } from "../services/expenses.js";
import { loanRules, outstandingBalance } from "../services/loans.js";
import type { Prisma } from "../generated/prisma/client.js";

export const loansRouter = Router();
loansRouter.use(requireAuth);

const loanInclude = {
  request: { select: { id: true, status: true, employeeId: true, employee: { select: { fullName: true, code: true, department: { select: { name: true } } } } } },
  instalments: { orderBy: { order: "asc" as const }, include: { recoveredBy: { select: { fullName: true } } } },
} satisfies Prisma.LoanRequestInclude;

async function loadLoan(requestId: number) {
  const loan = await prisma.loanRequest.findUnique({ where: { requestId }, include: loanInclude });
  if (!loan) throw new HttpError(404, "Loan request not found");
  return loan;
}
type Loan = Awaited<ReturnType<typeof loadLoan>>;

/** Finance acting on someone else's loan only — the self-decision guard for these follow-on actions. */
function assertFinanceFor(user: AuthUser, loan: Loan) {
  if (!hasRole(user, "FINANCE")) throw new HttpError(403, "Only Finance can do this");
  if (loan.request.employeeId === user.id) throw new HttpError(403, "You cannot do this for your own loan");
}

function assertApprovedAndOpen(loan: Loan) {
  if (loan.request.status !== "APPROVED") throw new HttpError(400, "This loan has not been approved");
  if (loan.settledEarlyAt) throw new HttpError(400, "This loan was already settled early");
}

// ---------- Rules (so the request form can show the current limits) ----------

loansRouter.get("/rules", async (_req, res) => {
  const rules = await loanRules();
  res.json({ minMonths: rules.minMonths, maxMonths: rules.maxMonths, maxPercentOfSalary: rules.maxPercentOfSalary });
});

// ---------- Overview ----------

loansRouter.get("/", requireRole("FINANCE", "HR", "MANAGEMENT"), async (req, res) => {
  const view = typeof req.query.view === "string" ? req.query.view : "active";
  const where: Prisma.LoanRequestWhereInput =
    view === "active" ? { request: { status: "APPROVED" }, settledEarlyAt: null }
    : view === "withdrawn" ? { facilityWithdrawnAt: { not: null } }
    : {};
  const rows = await prisma.loanRequest.findMany({ where, include: loanInclude, orderBy: { request: { createdAt: "desc" } } });
  const list = rows
    .map((l) => ({
      requestId: l.request.id,
      status: l.request.status,
      employee: { fullName: l.request.employee.fullName, code: l.request.employee.code, department: l.request.employee.department?.name ?? null },
      amountRequested: Number(l.amountRequested),
      monthsRequested: l.monthsRequested,
      amountApproved: l.amountApproved == null ? null : Number(l.amountApproved),
      monthsApproved: l.monthsApproved,
      outstandingBalance: outstandingBalance(l, l.instalments),
      instalmentsTotal: l.instalments.length,
      instalmentsRecovered: l.instalments.filter((i) => i.recoveredAt).length,
      facilityWithdrawn: !!l.facilityWithdrawnAt,
      settledEarly: !!l.settledEarlyAt,
    }))
    .filter((l) => (view === "active" ? l.outstandingBalance > 0 : true));
  res.json(list);
});

// ---------- Instalment recovery ----------

loansRouter.post("/:requestId/instalments/:order/recover", requireRole("FINANCE"), async (req, res) => {
  const user = currentUser(req);
  const loan = await loadLoan(Number(req.params.requestId));
  assertFinanceFor(user, loan);
  assertApprovedAndOpen(loan);
  const instalment = loan.instalments.find((i) => i.order === Number(req.params.order));
  if (!instalment) throw new HttpError(404, "Instalment not found");
  if (instalment.recoveredAt) throw new HttpError(400, "This instalment is already recorded as recovered");
  await prisma.loanInstalment.update({ where: { id: instalment.id }, data: { recoveredAt: new Date(), recoveredById: user.id } });
  await audit(user.id, "RECOVER", "LoanInstalment", instalment.id, { loanRequestId: loan.request.id, order: instalment.order, amount: Number(instalment.amount) });
  res.json({ ok: true });
});

// ---------- Early settlement ----------

const settleSchema = z.object({ amount: z.coerce.number().min(0, "Enter the amount that was settled") });

loansRouter.post("/:requestId/settle-early", requireRole("FINANCE"), async (req, res) => {
  const user = currentUser(req);
  const loan = await loadLoan(Number(req.params.requestId));
  assertFinanceFor(user, loan);
  assertApprovedAndOpen(loan);
  const input = settleSchema.parse(req.body);
  await prisma.loanRequest.update({
    where: { id: loan.id },
    data: { settledEarlyAt: new Date(), settledEarlyById: user.id, settledEarlyAmount: input.amount },
  });
  await audit(user.id, "SETTLE_EARLY", "LoanRequest", loan.id, { amount: input.amount });
  await notify([loan.request.employeeId], `Loan settled: ${pkr(input.amount)}`, `Finance recorded an early settlement of ${pkr(input.amount)} for your loan/salary advance. It is now closed.`, `/requests/${loan.request.id}`);
  res.json({ ok: true });
});

// ---------- Misrepresentation / misuse (clause 9) ----------

const withdrawSchema = z.object({ note: z.string().trim().min(5, "Give a reason") });

loansRouter.post("/:requestId/withdraw-facility", requireRole("FINANCE", "HR"), async (req, res) => {
  const user = currentUser(req);
  const loan = await loadLoan(Number(req.params.requestId));
  if (loan.request.employeeId === user.id) throw new HttpError(403, "You cannot do this for your own loan");
  if (loan.request.status !== "APPROVED") throw new HttpError(400, "This loan has not been approved");
  if (loan.facilityWithdrawnAt) throw new HttpError(400, "The facility was already withdrawn");
  const input = withdrawSchema.parse(req.body);
  await prisma.loanRequest.update({
    where: { id: loan.id },
    data: { facilityWithdrawnAt: new Date(), facilityWithdrawnById: user.id, facilityWithdrawnNote: input.note },
  });
  await audit(user.id, "WITHDRAW_FACILITY", "LoanRequest", loan.id, { note: input.note });
  await notify([loan.request.employeeId], "Loan facility withdrawn", `Your loan/salary advance facility has been withdrawn. ${input.note} The outstanding balance remains recoverable.`, `/requests/${loan.request.id}`);
  res.json({ ok: true });
});
