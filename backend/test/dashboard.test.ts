import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { addDays, isWeekend, toDate, todayYmd, ymd } from "../src/lib/dates.js";
import { PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

describe("Dashboard widgets", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};
  let leaveTypeId: number;
  const today = todayYmd();
  const dashboard = async (who: string) => (await api.call(token[who]!, "GET", "/dashboard")).data;

  const leave = async (employeeId: number, status: "APPROVED" | "PENDING", start: string, end: string) => {
    const r = await prisma.request.create({ data: { type: "LEAVE", employeeId, status, title: "Casual Leave" } });
    await prisma.leaveRequest.create({ data: { requestId: r.id, leaveTypeId, startDate: toDate(start), endDate: toDate(end), days: 1, reason: "Family event" } });
    return r.id;
  };
  const training = async (employeeId: number, status: "APPROVED" | "PENDING", start: string, title: string) => {
    const r = await prisma.request.create({ data: { type: "TRAINING", employeeId, status, title: `Training: ${title}` } });
    await prisma.trainingRequest.create({
      data: {
        requestId: r.id, programmeTitle: title, provider: "Acme Learning", trainingType: "COURSE", startDate: toDate(start), endDate: toDate(start),
        mode: "ONLINE", estimatedCost: 15000, justification: "Needed for the role",
      },
    });
    return r.id;
  };

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const dept = await prisma.department.create({ data: { name: "Engineering" } });
    const person = async (key: string, fullName: string, roles: string[], managerId: number | null = null, status: "ACTIVE" | "INACTIVE" = "ACTIVE") => {
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(Object.keys(id).length + 1).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
          joiningDate: toDate("2024-01-01"), departmentId: dept.id, managerId, roles: ["EMPLOYEE", ...roles] as never, status,
        },
      });
      id[key] = e.id;
    };
    await person("ceo", "Imran Qureshi", ["MANAGEMENT"]);
    await person("hr", "Ayesha Siddiqui", ["HR"], id.ceo!);
    await person("fin", "Bilal Ahmed", ["FINANCE"], id.ceo!);
    await person("lm", "Hamza Malik", ["LINE_MANAGER"], id.ceo!);
    await person("emp", "Ali Raza", [], id.lm!);
    await person("other", "Sara Javed", [], id.ceo!);
    await person("gone", "Omar Farooq", [], id.lm!, "INACTIVE");
    leaveTypeId = (await prisma.leaveType.create({ data: { code: "CL", name: "Casual Leave", annualQuota: 10 } })).id;
    api = await startServer();
    for (const key of ["ceo", "hr", "fin", "lm", "emp", "other"]) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  beforeEach(async () => {
    await prisma.request.deleteMany({});
    await prisma.notification.deleteMany({});
    await prisma.auditLog.deleteMany({});
    await prisma.document.deleteMany({});
    await prisma.attendanceRecord.deleteMany({});
  });

  describe("organisation events and the HR block", () => {
    beforeEach(async () => {
      await prisma.auditLog.create({ data: { actorId: id.hr, action: "CREATE", entity: "Employee", entityId: String(id.emp), details: { code: "EHB-2024-005" } } });
      await prisma.auditLog.create({ data: { actorId: id.fin, action: "IMPORT", entity: "Payroll", entityId: "1", details: { year: 2026, month: 10, rows: 7, unmatched: ["EHB-9999"] } } });
      const policy = await prisma.document.create({ data: { title: "Leave and Attendance Policy", category: "POLICY", fileName: "a.pdf", path: "x/a.pdf", mimeType: "application/pdf", size: 1, uploadedById: id.hr! } });
      const form = await prisma.document.create({ data: { title: "Expense Claim Form", category: "HR_FORM", fileName: "b.pdf", path: "x/b.pdf", mimeType: "application/pdf", size: 1, uploadedById: id.hr! } });
      for (const d of [policy, form]) await prisma.auditLog.create({ data: { actorId: id.hr, action: "CREATE", entity: "Document", entityId: String(d.id), details: { title: d.title } } });
      await prisma.auditLog.create({ data: { actorId: id.hr, action: "UPDATE", entity: "Employee", entityId: String(id.emp), details: { changes: { grossSalary: { from: 1, to: 2 } } } } });
    });

    test("an employee, a Line Manager, Finance and Management never receive the HR block or organisation events", async () => {
      for (const who of ["emp", "lm", "fin", "ceo"]) {
        const d = await dashboard(who);
        assert.equal(d.hr, null, who);
        assert.ok(!JSON.stringify(d).includes("Pay slips uploaded"), who);
        assert.ok(!JSON.stringify(d).includes("Employee added"), who);
      }
    });

    test("HR sees fixed-label events only: employee added, pay slips uploaded, policy uploaded — no HR forms, no other audit entries, no details", async () => {
      const { events } = (await dashboard("hr")).hr;
      assert.deepEqual(events.map((e: { label: string }) => e.label).sort(), ["Employee added: Ali Raza", "Pay slips uploaded: October 2026", "Policy uploaded: Leave and Attendance Policy"]);
      for (const e of events) assert.deepEqual(Object.keys(e).sort(), ["at", "id", "label", "link"]);
      assert.ok(!JSON.stringify(events).includes("EHB-9999"), "unmatched rows from the payroll upload never leak");
      assert.ok(!JSON.stringify(events).includes("grossSalary"));
    });
  });

  test("Employee snapshot: total, active and inactive, and on leave today counts people, not leave requests", async () => {
    await leave(id.emp!, "APPROVED", today, today);
    await leave(id.emp!, "APPROVED", ymd(addDays(toDate(today), -1)), today); // overlapping second request, same person
    await leave(id.other!, "PENDING", today, today); // pending: not on leave
    const hr = (await dashboard("hr")).hr;
    assert.equal(hr.onLeaveToday, 1);
    assert.equal(hr.activeEmployees, 6);
    assert.equal(hr.inactiveEmployees, 1);
    assert.equal(hr.totalEmployees, 7);
  });

  test("Employees ?onLeave=today: HR sees who is on approved leave; it narrows a Line Manager's own team, never widens it", async () => {
    await leave(id.emp!, "APPROVED", today, today);
    await leave(id.other!, "APPROVED", today, today); // not in the Line Manager's team
    const names = async (who: string) => (await api.call(token[who]!, "GET", "/employees?status=ALL&onLeave=today")).data.map((e: { fullName: string }) => e.fullName).sort();
    assert.deepEqual(await names("hr"), ["Ali Raza", "Sara Javed"]);
    assert.deepEqual(await names("lm"), ["Ali Raza"]);
    assert.deepEqual(await names("emp"), [], "an employee with no reports sees no one");
  });

  test("upcoming training: the user's own next approved training only", async () => {
    const soon = ymd(addDays(toDate(today), 5));
    await training(id.emp!, "PENDING", ymd(addDays(toDate(today), 2)), "Pending course");
    await training(id.emp!, "APPROVED", ymd(addDays(toDate(today), -3)), "Past course");
    const mine = await training(id.emp!, "APPROVED", soon, "HRMS refresher");
    await training(id.other!, "APPROVED", ymd(addDays(toDate(today), 1)), "Someone else's course");
    assert.deepEqual((await dashboard("emp")).upcomingTraining, { requestId: mine, title: "HRMS refresher", startDate: soon });
    assert.equal((await dashboard("lm")).upcomingTraining, null);
  });

  test("recent activity is the user's own notifications only", async () => {
    await prisma.notification.create({ data: { employeeId: id.emp!, title: "Approved: Casual Leave", body: "x", link: "/requests/1" } });
    await prisma.notification.create({ data: { employeeId: id.lm!, title: "Approval needed: Casual Leave", body: "x", link: "/requests/1" } });
    assert.deepEqual((await dashboard("emp")).activity.map((a: { title: string }) => a.title), ["Approved: Casual Leave"]);
    assert.deepEqual((await dashboard("lm")).activity.map((a: { title: string }) => a.title), ["Approval needed: Casual Leave"]);
  });

  test("My requests: submitted date, and in progress once a step is done", async () => {
    const r = await prisma.request.create({ data: { type: "LEAVE", employeeId: id.emp!, status: "PENDING", currentStep: 1, title: "Leave" } });
    const row = (await dashboard("emp")).recent.find((x: { id: number }) => x.id === r.id);
    assert.equal(row.inProgress, true);
    assert.equal(new Date(row.createdAt).getTime(), r.createdAt.getTime());
  });

  test("My calendar: ?mine=1 returns only the caller's own leave, approved and pending", async () => {
    await leave(id.emp!, "APPROVED", today, today);
    await leave(id.emp!, "PENDING", ymd(addDays(toDate(today), 1)), ymd(addDays(toDate(today), 1)));
    await leave(id.other!, "APPROVED", today, today);
    const month = today.slice(0, 7);
    const mine = (await api.call(token.emp!, "GET", `/leave/calendar?month=${month}&mine=1`)).data;
    assert.ok(mine.every((l: { employee: { id: number } }) => l.employee.id === id.emp));
    assert.ok(mine.some((l: { status: string }) => l.status === "PENDING"));
    const hrMine = (await api.call(token.hr!, "GET", `/leave/calendar?month=${month}&mine=1`)).data;
    assert.equal(hrMine.length, 0, "mine=1 is the caller's own leave even for HR");
  });

  test("attendance this year: the user's own months added up; a future year is refused", async () => {
    let d = addDays(toDate(today), -1);
    while (isWeekend(d)) d = addDays(d, -1);
    await prisma.attendanceRecord.create({ data: { employeeId: id.emp!, date: d, checkIn: 9 * 60, checkOut: 17 * 60, status: "ON_TIME" } });
    await prisma.attendanceRecord.create({ data: { employeeId: id.other!, date: d, checkIn: 10 * 60, checkOut: 17 * 60, status: "LATE" } });
    const year = Number(today.slice(0, 4));
    const res = await api.call(token.emp!, "GET", "/attendance/me/year");
    assert.equal(res.status, 200);
    const months = await Promise.all(
      Array.from({ length: Number(today.slice(5, 7)) }, (_, i) => api.call(token.emp!, "GET", `/attendance/me?month=${year}-${String(i + 1).padStart(2, "0")}`)),
    );
    const keys = ["onTime", "late", "halfDay", "absent", "leave", "travel", "workingDays"] as const;
    for (const k of keys) assert.equal(res.data.summary[k], months.reduce((s, m) => s + m.data.summary[k], 0), k);
    if (ymd(d).startsWith(String(year))) {
      assert.equal(res.data.summary.onTime, 1);
      assert.equal(res.data.summary.late, 0, "another employee's late day is not counted");
    }
    assert.equal((await api.call(token.emp!, "GET", `/attendance/me/year?year=${year + 1}`)).status, 400);
  });
});
