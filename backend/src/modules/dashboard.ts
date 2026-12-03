import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { minutesToHm, MONTHS, parseMonth, toDate, todayYmd, ymd } from "../lib/dates.js";
import type { Prisma } from "../generated/prisma/client.js";
import { currentUser, hasRole, requireAuth } from "../middleware/auth.js";
import { monthlyAttendance } from "../services/attendance.js";
import { balancesFor } from "../services/leave.js";
import { pendingForUserWhere, TYPE_LABELS } from "../services/approvals.js";
import { getSettings } from "../lib/settings.js";
import { myTasksSummary } from "../services/tasks.js";
import { outstandingBalance, outstandingLoan } from "../services/loans.js";

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

const onLeaveTodayWhere = (today: string): Prisma.EmployeeWhereInput => ({
  requests: { some: { status: "APPROVED", leaveRequest: { startDate: { lte: toDate(today) }, endDate: { gte: toDate(today) } } } },
});

/**
 * HR only: a short feed of organisation events from the audit log — an employee added or imported, a month's
 * pay slips uploaded, a policy uploaded. Each line is a fixed label with a name or month; nothing else from
 * the audit entry (amounts, unmatched rows, settings) is passed on.
 */
async function organisationEvents() {
  const rows = await prisma.auditLog.findMany({
    where: {
      OR: [
        { entity: "Employee", action: { in: ["CREATE", "IMPORT"] } },
        { entity: "Payroll", action: "IMPORT" },
        { entity: "Document", action: "CREATE" },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const ids = (entity: string) => rows.filter((r) => r.entity === entity && r.entityId).map((r) => Number(r.entityId));
  const [employees, documents] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: ids("Employee") } }, select: { id: true, fullName: true } }),
    prisma.document.findMany({ where: { id: { in: ids("Document") }, category: "POLICY" }, select: { id: true, title: true } }),
  ]);
  const events: { id: number; label: string; at: Date; link: string }[] = [];
  for (const r of rows) {
    const d = (r.details ?? {}) as { created?: number; year?: number; month?: number };
    if (r.entity === "Employee" && r.action === "CREATE") {
      const e = employees.find((x) => x.id === Number(r.entityId));
      if (e) events.push({ id: r.id, label: `Employee added: ${e.fullName}`, at: r.createdAt, link: `/admin/employees/${e.id}` });
    } else if (r.entity === "Employee") {
      if (d.created) events.push({ id: r.id, label: `${d.created} employee${d.created === 1 ? "" : "s"} imported`, at: r.createdAt, link: "/admin/employees" });
    } else if (r.entity === "Payroll") {
      if (d.year && d.month) events.push({ id: r.id, label: `Pay slips uploaded: ${MONTHS[d.month - 1]} ${d.year}`, at: r.createdAt, link: "/admin/payroll" });
    } else {
      const doc = documents.find((x) => x.id === Number(r.entityId));
      if (doc) events.push({ id: r.id, label: `Policy uploaded: ${doc.title}`, at: r.createdAt, link: "/policies" });
    }
  }
  return events.slice(0, 5);
}

/** Today's in-time, this month's attendance, leave balances, pending requests and approval tasks in one call. */
dashboardRouter.get("/", async (req, res) => {
  const user = currentUser(req);
  const today = todayYmd();
  const { year, month } = parseMonth(undefined);

  const [todayRecord, attendance, balances, myPending, tasks, unread, latestPayslip, recent, settings, annual, loan] = await Promise.all([
    prisma.attendanceRecord.findUnique({ where: { employeeId_date: { employeeId: user.id, date: toDate(today) } } }),
    monthlyAttendance(user.id, year, month),
    balancesFor(user.id, year),
    prisma.request.findMany({
      where: { employeeId: user.id, status: { in: ["PENDING", "RETURNED"] } },
      include: { steps: { select: { order: true, label: true } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
    prisma.requestStep.findMany({
      where: pendingForUserWhere(user),
      include: { request: { include: { employee: { select: { fullName: true, code: true } } } } },
      orderBy: { pendingSince: "asc" },
      take: 10,
    }),
    prisma.notification.count({ where: { employeeId: user.id, read: false } }),
    prisma.payslip.findFirst({ where: { employeeId: user.id }, orderBy: [{ year: "desc" }, { month: "desc" }] }),
    prisma.request.findMany({
      where: { employeeId: user.id },
      include: { steps: { select: { order: true, label: true } } },
      orderBy: { updatedAt: "desc" },
      take: 5,
    }),
    getSettings(),
    prisma.leaveType.findUnique({ where: { code: "AL" }, select: { carryForwardMax: true } }),
    outstandingLoan(user.id),
  ]);
  const stepLabel = (r: (typeof recent)[number]) => (r.status === "PENDING" ? r.steps.find((s) => s.order === r.currentStep)?.label ?? null : null);

  const [upcomingTraining, notifications] = await Promise.all([
    prisma.trainingRequest.findFirst({
      where: { startDate: { gte: toDate(today) }, request: { employeeId: user.id, status: "APPROVED" } },
      orderBy: { startDate: "asc" },
      select: { requestId: true, programmeTitle: true, startDate: true },
    }),
    prisma.notification.findMany({ where: { employeeId: user.id }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, title: true, link: true, createdAt: true } }),
  ]);

  let hr = null;
  if (hasRole(user, "HR")) {
    const [lateWarnings, employees, inactiveEmployees, onLeaveToday, orgEvents] = await Promise.all([
      prisma.lateWarning.count({ where: { year, month } }),
      prisma.employee.count({ where: { status: "ACTIVE" } }),
      prisma.employee.count({ where: { status: "INACTIVE" } }),
      // People, not leave requests: one person with two overlapping approved requests counts once.
      prisma.employee.count({ where: onLeaveTodayWhere(today) }),
      organisationEvents(),
    ]);
    hr = {
      lateWarningsThisMonth: lateWarnings, activeEmployees: employees, onLeaveToday,
      inactiveEmployees, totalEmployees: employees + inactiveEmployees, events: orgEvents,
    };
  }

  // Line Manager (and anyone else with direct reports, short of HR's own company-wide figure above): how
  // many of their own reports are on leave today — the same `managerId: user.id` "my team" scope already
  // used for Team and Attendance, never the whole company.
  let team = null;
  if (!hr) {
    const [reportsCount, onLeaveToday] = await Promise.all([
      prisma.employee.count({ where: { managerId: user.id, status: "ACTIVE" } }),
      prisma.leaveRequest.count({
        where: { startDate: { lte: toDate(today) }, endDate: { gte: toDate(today) }, request: { status: "APPROVED", employee: { managerId: user.id } } },
      }),
    ]);
    if (reportsCount > 0) team = { onLeaveToday };
  }

  res.json({
    today,
    todayAttendance: todayRecord
      ? {
          checkIn: minutesToHm(todayRecord.correctedCheckIn ?? todayRecord.checkIn),
          checkOut: minutesToHm(todayRecord.correctedCheckOut ?? todayRecord.checkOut),
          status: todayRecord.correctedStatus ?? todayRecord.status,
        }
      : null,
    month: { year, month, name: MONTHS[month - 1], summary: attendance.summary, lastImported: attendance.lastImported },
    balances,
    myPending: myPending.map((r) => ({
      id: r.id, title: r.title, type: r.type, typeLabel: TYPE_LABELS[r.type], status: r.status, createdAt: r.createdAt,
      currentStepLabel: r.status === "PENDING" ? r.steps.find((s) => s.order === r.currentStep)?.label ?? null : null,
    })),
    recent: recent.map((r) => ({
      id: r.id, title: r.title, type: r.type, typeLabel: TYPE_LABELS[r.type], status: r.status, createdAt: r.createdAt, updatedAt: r.updatedAt,
      currentStepLabel: stepLabel(r), inProgress: r.status === "PENDING" && r.currentStep > 0,
    })),
    upcomingTraining: upcomingTraining ? { requestId: upcomingTraining.requestId, title: upcomingTraining.programmeTitle, startDate: ymd(upcomingTraining.startDate) } : null,
    activity: notifications,
    rules: {
      lateAfter: settings["attendance.lateAfter"],
      payslipsDueDay: Number(settings["payroll.availableByDay"]),
      annualCarryForwardMax: annual?.carryForwardMax == null ? null : Number(annual.carryForwardMax),
    },
    tasks: tasks.map((s) => ({
      requestId: s.requestId, type: s.request.type, title: s.request.title, typeLabel: TYPE_LABELS[s.request.type], step: s.label,
      employee: s.request.employee.fullName, pendingSince: s.pendingSince,
    })),
    unreadNotifications: unread,
    loan: loan ? { requestId: loan.request.id, outstandingBalance: outstandingBalance(loan, loan.instalments) } : null,
    latestPayslip: latestPayslip ? { id: latestPayslip.id, year: latestPayslip.year, month: latestPayslip.month, monthName: MONTHS[latestPayslip.month - 1], netPay: Number(latestPayslip.netPay) } : null,
    hr,
    team,
    myTasks: await myTasksSummary(user.id),
  });
});
