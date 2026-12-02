// Finance dashboard: a consolidated overview of the things Finance works across — outstanding loans,
// expense claims to pay, unsettled travel advances, requisitions waiting on the budget-confirmation step,
// exit clearance and the latest payroll upload — instead of checking each list page separately.
import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { pendingForRoleWhere, TYPE_LABELS } from "../services/approvals.js";
import { outstandingBalance } from "../services/loans.js";
import { lineApproved, round2 } from "../services/expenses.js";
import { MONTHS } from "../lib/dates.js";
import type { RequestType } from "../generated/prisma/client.js";

export const financeRouter = Router();
financeRouter.use(requireAuth, requireRole("FINANCE", "HR", "MANAGEMENT"));

financeRouter.get("/dashboard", async (req, res) => {
  const [pendingSteps, activeLoans, toPayClaims, unsettledAdvances, pendingFinanceClearances, latestPayroll] = await Promise.all([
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
    prisma.payrollUpload.findFirst({ orderBy: [{ year: "desc" }, { month: "desc" }, { createdAt: "desc" }] }),
  ]);

  const pendingCountByType = (type: RequestType) => pendingSteps.filter((s) => s.request.type === type).length;
  const outstandingLoans = activeLoans.map((l) => outstandingBalance(l, l.instalments)).filter((b) => b > 0);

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
      latest: latestPayroll
        ? { year: latestPayroll.year, month: latestPayroll.month, monthName: MONTHS[latestPayroll.month - 1], rowsImported: latestPayroll.rowsImported, createdAt: latestPayroll.createdAt }
        : null,
    },
    needsAction: pendingSteps.slice(0, 15).map((s) => ({
      id: s.requestId, title: s.request.title, type: s.request.type, typeLabel: TYPE_LABELS[s.request.type],
      employee: s.request.employee.fullName, pendingSince: s.pendingSince,
    })),
  });
});
