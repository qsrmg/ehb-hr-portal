import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { sheetUpload } from "../lib/upload.js";
import { readSheet } from "../lib/sheet.js";
import { getSettings } from "../lib/settings.js";
import { isYmd, minutesToHm, monthRange, MONTHS, parseMonth, toDate, todayYmd } from "../lib/dates.js";
import { HttpError } from "../middleware/error.js";
import { canSeeWorkInfo, currentUser, hasRole, requireAuth, requireRole } from "../middleware/auth.js";
import { approvedTripsWhere, importAttendance, monthlyAttendance, holidayMap, lastImportedDate } from "../services/attendance.js";
import { ensureBalance, flagForSalaryDeduction } from "../services/leave.js";

export const attendanceRouter = Router();
attendanceRouter.use(requireAuth);

async function updateRequestsUsed(employeeId: number, year: number, month: number) {
  const { start, end } = monthRange(year, month);
  return prisma.attendanceUpdateRequest.count({
    where: { date: { gte: start, lte: end }, request: { employeeId, status: { in: ["PENDING", "APPROVED", "RETURNED"] } } },
  });
}

attendanceRouter.get("/me", async (req, res) => {
  const user = currentUser(req);
  const { year, month } = parseMonth(req.query.month);
  const settings = await getSettings();
  res.json({
    ...(await monthlyAttendance(user.id, year, month)),
    updateRequests: { used: await updateRequestsUsed(user.id, year, month), max: Number(settings["attendanceUpdate.maxPerMonth"]), windowDays: Number(settings["attendanceUpdate.windowDays"]) },
    rules: { lateAfter: settings["attendance.lateAfter"], presentHours: settings["attendance.presentHours"], halfDayHours: settings["attendance.halfDayHours"] },
  });
});

/** The signed-in user's own totals for a calendar year (default this year), month by month up to this month. */
attendanceRouter.get("/me/year", async (req, res) => {
  const user = currentUser(req);
  const today = todayYmd();
  const thisYear = Number(today.slice(0, 4));
  const year = req.query.year ? Number(req.query.year) : thisYear;
  if (!Number.isInteger(year) || year < 2000 || year > thisYear) throw new HttpError(400, "Choose a valid year");
  const lastMonth = year === thisYear ? Number(today.slice(5, 7)) : 12;
  const months = await Promise.all(Array.from({ length: lastMonth }, (_, i) => monthlyAttendance(user.id, year, i + 1)));
  const summary = { onTime: 0, late: 0, halfDay: 0, absent: 0, leave: 0, travel: 0, workingDays: 0 };
  for (const m of months) for (const k of Object.keys(summary) as (keyof typeof summary)[]) summary[k] += m.summary[k];
  res.json({ year, lastImported: months[0]?.lastImported ?? null, summary });
});

attendanceRouter.get("/employee/:id", async (req, res) => {
  const user = currentUser(req);
  const id = Number(req.params.id);
  if (!(await canSeeWorkInfo(user, id))) throw new HttpError(403, "You can only view your own team's attendance");
  const { year, month } = parseMonth(req.query.month);
  const emp = await prisma.employee.findUnique({ where: { id }, select: { fullName: true, code: true } });
  if (!emp) throw new HttpError(404, "Employee not found");
  res.json({ employee: emp, ...(await monthlyAttendance(id, year, month)) });
});

/** Who is in, late, on leave or absent on a day. HR / Management see everyone; line managers see their team. */
attendanceRouter.get("/daily", async (req, res) => {
  const user = currentUser(req);
  const date = typeof req.query.date === "string" && isYmd(req.query.date) ? req.query.date : todayYmd();
  const all = hasRole(user, "HR", "MANAGEMENT");
  const employees = await prisma.employee.findMany({
    where: { status: "ACTIVE", ...(all ? {} : { managerId: user.id }) },
    select: { id: true, code: true, fullName: true, designation: true, department: { select: { name: true } } },
    orderBy: { fullName: "asc" },
  });
  const d = toDate(date);
  const ids = employees.map((e) => e.id);
  const [records, leaves, holidays, lastImported, trips] = await Promise.all([
    prisma.attendanceRecord.findMany({ where: { date: d, employeeId: { in: ids } } }),
    prisma.leaveRequest.findMany({
      where: { startDate: { lte: d }, endDate: { gte: d }, request: { status: "APPROVED", employeeId: { in: ids } } },
      include: { leaveType: { select: { name: true } }, request: { select: { employeeId: true } } },
    }),
    holidayMap(d, d),
    lastImportedDate(),
    prisma.travelRequest.findMany({
      where: { ...approvedTripsWhere(d, d), request: { status: "APPROVED", employeeId: { in: ids } } },
      select: { destination: true, request: { select: { employeeId: true } } },
    }),
  ]);
  const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
  const rows = employees.map((e) => {
    const r = records.find((x) => x.employeeId === e.id);
    const leave = leaves.find((l) => l.request.employeeId === e.id);
    const trip = trips.find((t) => t.request.employeeId === e.id);
    const effective = r ? r.correctedStatus ?? r.status : null;
    let status: string;
    if (weekend) status = "WEEKEND";
    else if (holidays.size) status = "HOLIDAY";
    else if (leave && (!effective || effective === "ABSENT")) status = "LEAVE";
    else if (trip && (!effective || effective === "ABSENT" || effective === "HALF_DAY")) status = "TRAVEL";
    else if (effective) status = effective;
    else status = lastImported && date <= lastImported ? "ABSENT" : "NO_DATA";
    return {
      employeeId: e.id, code: e.code, fullName: e.fullName, designation: e.designation, department: e.department?.name ?? null,
      status, leaveType: leave?.leaveType.name ?? (status === "TRAVEL" && trip ? `Travel: ${trip.destination}` : null),
      checkIn: minutesToHm(r?.correctedCheckIn ?? r?.checkIn), checkOut: minutesToHm(r?.correctedCheckOut ?? r?.checkOut),
    };
  });
  res.json({ date, lastImported, rows });
});

attendanceRouter.post("/import", requireRole("HR"), sheetUpload.single("file"), async (req, res) => {
  if (!req.file) throw new HttpError(400, "Choose a file to import");
  const rows = await readSheet(req.file.buffer, req.file.originalname);
  res.json(await importAttendance(rows, req.file.originalname, currentUser(req).id));
});

attendanceRouter.get("/imports", requireRole("HR"), async (_req, res) => {
  const rows = await prisma.attendanceImport.findMany({ orderBy: { createdAt: "desc" }, take: 50 });
  res.json(rows);
});

const convertAbsenceSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"), reason: z.string().trim().min(3, "Give a reason") });

/**
 * Leave & Attendance Policy §4: leave taken without prior approval is an absence, adjusted against Annual
 * Leave and flagged for Finance to deduct from salary — no amount is calculated. An HR action, not automatic
 * (the policy does not say how "without prior approval" should be detected), and only ever for a day already
 * recorded as Absent that is not already covered by approved leave or travel. Safe to call only once per day:
 * a repeat gives a clear error rather than deducting twice.
 */
attendanceRouter.post("/employee/:id/convert-absence", requireRole("HR"), async (req, res) => {
  const parsed = convertAbsenceSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  const { date, reason } = parsed.data;
  const employeeId = Number(req.params.id);
  const d = toDate(date);

  const record = await prisma.attendanceRecord.findUnique({ where: { employeeId_date: { employeeId, date: d } } });
  const effective = record ? record.correctedStatus ?? record.status : null;
  if (effective !== "ABSENT") throw new HttpError(400, "That date is not recorded as Absent");
  const coveredByLeave = await prisma.leaveRequest.findFirst({ where: { startDate: { lte: d }, endDate: { gte: d }, request: { employeeId, status: "APPROVED" } } });
  if (coveredByLeave) throw new HttpError(400, "That date is already covered by approved leave");
  const coveredByTrip = await prisma.travelRequest.findFirst({ where: { ...approvedTripsWhere(d, d), request: { employeeId, status: "APPROVED" } } });
  if (coveredByTrip) throw new HttpError(400, "That date is already covered by approved travel");
  const already = await prisma.auditLog.findFirst({ where: { entity: "AbsenceConversion", entityId: `${employeeId}:${date}` } });
  if (already) throw new HttpError(400, "That absence has already been converted to Annual Leave");

  const al = await prisma.leaveType.findUniqueOrThrow({ where: { code: "AL" } });
  const balance = await ensureBalance(prisma, employeeId, al, d.getUTCFullYear());
  await prisma.leaveBalance.update({ where: { id: balance.id }, data: { used: { increment: 1 } } });
  await flagForSalaryDeduction(employeeId, 1, `Unapproved absence on ${date}, adjusted to Annual Leave`);
  await audit(currentUser(req).id, "CREATE", "AbsenceConversion", `${employeeId}:${date}`, { employeeId, date, reason });
  res.status(201).json({ ok: true });
});

attendanceRouter.get("/late-warnings", requireRole("HR", "MANAGEMENT"), async (_req, res) => {
  const rows = await prisma.lateWarning.findMany({
    orderBy: [{ year: "desc" }, { month: "desc" }, { lateCount: "desc" }],
    include: { employee: { select: { id: true, code: true, fullName: true, department: { select: { name: true } }, manager: { select: { fullName: true } } } } },
    take: 200,
  });
  res.json(rows.map((w) => ({
    id: w.id, year: w.year, month: w.month, monthName: MONTHS[w.month - 1], lateCount: w.lateCount, createdAt: w.createdAt,
    employee: { id: w.employee.id, code: w.employee.code, fullName: w.employee.fullName, department: w.employee.department?.name ?? null, manager: w.employee.manager?.fullName ?? null },
  })));
});
