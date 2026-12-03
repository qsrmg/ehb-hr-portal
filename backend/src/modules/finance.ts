// Finance dashboard: a consolidated overview of the things Finance works across — outstanding loans,
// expense claims to pay, unsettled travel advances, requisitions waiting on the budget-confirmation step,
// exit clearance and payroll — instead of checking each list page separately.
import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { HttpError } from "../middleware/error.js";
import { currentUser, hasRole, requireAuth, requireRole } from "../middleware/auth.js";
import { pendingForRoleWhere, TYPE_LABELS } from "../services/approvals.js";
import { outstandingBalance } from "../services/loans.js";
import { lineApproved, round2 } from "../services/expenses.js";
import { addMonths, MONTHS, toDate, todayYmd } from "../lib/dates.js";
import type { PayrollUpload, RequestType } from "../generated/prisma/client.js";

export const financeRouter = Router();
financeRouter.use(requireAuth, requireRole("FINANCE", "HR", "MANAGEMENT"));

/** The current month plus the five before it, most recent first. */
function last6Months() {
  const now = toDate(todayYmd());
  return Array.from({ length: 6 }, (_, i) => {
    const d = addMonths(now, -i);
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
  });
}

financeRouter.get("/dashboard", async (req, res) => {
  const user = currentUser(req);
  const months = last6Months();
  const { year: curYear, month: curMonth } = months[0]!;
  const monthEnd = new Date(Date.UTC(curYear, curMonth, 0));

  const [pendingSteps, activeLoans, toPayClaims, unsettledAdvances, pendingFinanceClearances, historyUploads, eligibleEmployees, payslipsThisMonth, corrections] = await Promise.all([
    prisma.requestStep.findMany({
      where: pendingForRoleWhere("FINANCE"),
      include: { request: { select: { type: true, title: true, employee: { select: { fullName: true } } } } },
      orderBy: { pendingSince: "asc" },
    }),
    prisma.loanRequest.findMany({
      where: { request: { status: "APPROVED" }, settledEarlyAt: null },
      include: { instalments: { select: { amount: true, recoveredAt: true } } },
    }),
    prisma.expenseClaim.findMany({
      where: { paidAt: null, travelId: null, request: { status: "APPROVED", type: "EXPENSE" } },
      include: { lines: true },
    }),
    prisma.travelRequest.findMany({
      where: { advanceRequested: { gt: 0 }, advancePaidAt: null, request: { status: "APPROVED" } },
      select: { advanceRequested: true },
    }),
    prisma.exitClearance.count({ where: { area: "FINANCE", status: { in: ["WAITING", "PENDING"] }, case: { status: "OPEN" } } }),
    // Every upload touching the last six calendar months; re-uploads of the same month are collapsed below
    // (most recent first) to the latest one, the same rule the old single "latest payroll" card used.
    prisma.payrollUpload.findMany({ where: { OR: months }, orderBy: { createdAt: "desc" } }),
    // Active employees who had joined by the end of this month: who a pay slip is expected for.
    prisma.employee.findMany({ where: { status: "ACTIVE", joiningDate: { lte: monthEnd } }, select: { id: true, fullName: true } }),
    prisma.payslip.findMany({ where: { year: curYear, month: curMonth }, select: { employeeId: true } }),
    // HR's pay slip corrections in the last 30 days — employee, month, who and when only, never the
    // amounts or the reason (PayslipRevision carries both, but Finance's dashboard is not told either,
    // the same privacy rule the correction notification to the employee already follows).
    prisma.payslipRevision.findMany({
      where: { createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      include: { correctedBy: { select: { fullName: true } }, payslip: { select: { year: true, month: true, employee: { select: { fullName: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  const pendingCountByType = (type: RequestType) => pendingSteps.filter((s) => s.request.type === type).length;
  const outstandingLoans = activeLoans.map((l) => outstandingBalance(l, l.instalments)).filter((b) => b > 0);

  const latestByMonth = new Map<string, PayrollUpload>();
  for (const u of historyUploads) if (!latestByMonth.has(`${u.year}-${u.month}`)) latestByMonth.set(`${u.year}-${u.month}`, u);
  const thisMonthUpload = latestByMonth.get(`${curYear}-${curMonth}`) ?? null;
  const uploadedBy = thisMonthUpload ? await prisma.employee.findUnique({ where: { id: thisMonthUpload.uploadedById }, select: { fullName: true } }) : null;

  const paidIds = new Set(payslipsThisMonth.map((p) => p.employeeId));
  const missing = eligibleEmployees.filter((e) => !paidIds.has(e.id));

  const canSeeTotals = hasRole(user, "FINANCE", "MANAGEMENT");
  const totals =
    canSeeTotals && thisMonthUpload
      ? await prisma.payslip.aggregate({ where: { year: curYear, month: curMonth }, _sum: { gross: true, netPay: true } }).then((a) => ({
          grossTotal: round2(Number(a._sum.gross ?? 0)),
          netTotal: round2(Number(a._sum.netPay ?? 0)),
        }))
      : null;

  res.json({
    loans: {
      outstandingTotal: round2(outstandingLoans.reduce((s, b) => s + b, 0)),
      outstandingCount: outstandingLoans.length,
      pendingApprovalCount: pendingCountByType("LOAN"),
    },
    expenses: {
      toPayTotal: round2(toPayClaims.reduce((s, c) => s + c.lines.reduce((ls, l) => ls + lineApproved(l), 0), 0)),
      toPayCount: toPayClaims.length,
      pendingApprovalCount: pendingCountByType("EXPENSE"),
    },
    travel: {
      unsettledAdvanceTotal: round2(unsettledAdvances.reduce((s, t) => s + Number(t.advanceRequested), 0)),
      unsettledAdvanceCount: unsettledAdvances.length,
      pendingApprovalCount: pendingCountByType("TRAVEL") + pendingCountByType("TRAVEL_SETTLEMENT"),
    },
    hiring: { pendingBudgetConfirmationCount: pendingCountByType("MANPOWER") },
    training: { pendingApprovalCount: pendingCountByType("TRAINING") },
    exits: { pendingClearanceCount: pendingFinanceClearances },
    payroll: {
      thisMonth: {
        year: curYear, month: curMonth, monthName: MONTHS[curMonth - 1],
        uploaded: !!thisMonthUpload,
        uploadedAt: thisMonthUpload?.createdAt ?? null,
        uploadedBy: uploadedBy?.fullName ?? null,
        employeesCount: thisMonthUpload?.rowsImported ?? 0,
        skippedCount: thisMonthUpload?.unmatched.length ?? 0,
      },
      payslips: { published: payslipsThisMonth.length, pending: missing.length, missing: missing.map((e) => ({ id: e.id, fullName: e.fullName })) },
      corrections: corrections.map((r) => ({
        id: r.id, employee: r.payslip.employee.fullName, year: r.payslip.year, month: r.payslip.month, monthName: MONTHS[r.payslip.month - 1],
        date: r.createdAt, correctedBy: r.correctedBy.fullName,
      })),
      history: months.map(({ year, month }) => {
        const u = latestByMonth.get(`${year}-${month}`);
        return { year, month, monthName: MONTHS[month - 1], uploaded: !!u, employeesCount: u?.rowsImported ?? 0 };
      }),
      ...(canSeeTotals ? { totals } : {}),
    },
    needsAction: pendingSteps.slice(0, 15).map((s) => ({
      id: s.requestId, title: s.request.title, type: s.request.type, typeLabel: TYPE_LABELS[s.request.type],
      employee: s.request.employee.fullName, pendingSince: s.pendingSince,
    })),
  });
});

const NO_DEPARTMENT = "No department";

/**
 * Payroll for one month (?year=&month=, default this month): pay slips issued vs expected, per department.
 * Money figures (gross, deductions, net) go to Finance and Management only, never HR (DECISIONS.md);
 * HR gets the counts. Departments are each employee's current one: pay slips do not store a department.
 */
financeRouter.get("/payroll", async (req, res) => {
  const user = currentUser(req);
  const today = toDate(todayYmd());
  const year = req.query.year ? Number(req.query.year) : today.getUTCFullYear();
  const month = req.query.month ? Number(req.query.month) : today.getUTCMonth() + 1;
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new HttpError(400, "Choose a valid month and year");
  }
  const canSeeMoney = hasRole(user, "FINANCE", "MANAGEMENT");
  const monthEnd = new Date(Date.UTC(year, month, 0));

  const [uploadedMonths, slips, expected] = await Promise.all([
    prisma.payrollUpload.findMany({ distinct: ["year", "month"], select: { year: true, month: true }, orderBy: [{ year: "desc" }, { month: "desc" }] }),
    prisma.payslip.findMany({
      where: { year, month },
      select: { employeeId: true, gross: true, totalDeductions: true, netPay: true, employee: { select: { department: { select: { name: true } } } } },
    }),
    // Same rule as "missing a pay slip" on the dashboard: active and joined by the end of the month.
    prisma.employee.findMany({ where: { status: "ACTIVE", joiningDate: { lte: monthEnd } }, select: { id: true, department: { select: { name: true } } } }),
  ]);

  const issuedIds = new Set(slips.map((s) => s.employeeId));
  const missing = expected.filter((e) => !issuedIds.has(e.id));
  const sum = (rows: typeof slips) => ({
    gross: round2(rows.reduce((t, s) => t + Number(s.gross), 0)),
    deductions: round2(rows.reduce((t, s) => t + Number(s.totalDeductions), 0)),
    net: round2(rows.reduce((t, s) => t + Number(s.netPay), 0)),
  });

  const names = [...new Set([...slips.map((s) => s.employee.department?.name ?? NO_DEPARTMENT), ...missing.map((e) => e.department?.name ?? NO_DEPARTMENT)])]
    .sort((a, b) => (a === NO_DEPARTMENT ? 1 : b === NO_DEPARTMENT ? -1 : a.localeCompare(b)));
  const departments = names.map((name) => {
    const rows = slips.filter((s) => (s.employee.department?.name ?? NO_DEPARTMENT) === name);
    return {
      department: name,
      issued: rows.length,
      missing: missing.filter((e) => (e.department?.name ?? NO_DEPARTMENT) === name).length,
      ...(canSeeMoney ? sum(rows) : {}),
    };
  });

  if (canSeeMoney && slips.length) await audit(user.id, "VIEW_SENSITIVE", "PayrollSummary", `${year}-${String(month).padStart(2, "0")}`);
  res.json({
    year, month, monthName: MONTHS[month - 1],
    months: uploadedMonths.map((m) => ({ ...m, monthName: MONTHS[m.month - 1] })),
    payslips: { issued: slips.length, missing: missing.length },
    ...(canSeeMoney ? { totals: sum(slips) } : {}),
    departments,
  });
});
