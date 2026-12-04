import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { addDays, todayYmd, toDate, ymd } from "../src/lib/dates.js";
import { monthsOfService } from "../src/services/career.js";
import { PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

const day = (n: number) => ymd(addDays(toDate(todayYmd()), n));

// Promotion & Increment Policy: INCREMENT and PROMOTION requests (Line Manager / HOD / HR raise, HR enters the
// amount and effective date, Management decides; the decision is recorded only).
describe("Promotion & Increment Policy: increment and promotion requests", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};

  const as = (who: string) => ({
    get: (path: string) => api.call(token[who]!, "GET", path),
    post: (path: string, body: Record<string, unknown> = {}) => api.call(token[who]!, "POST", path, body),
  });
  const ok = (res: { status: number; data: { message?: string } }, status = 200) => assert.equal(res.status, status, res.data.message ?? "");
  const notes = (who: string) => prisma.notification.findMany({ where: { employeeId: id[who]! }, orderBy: { id: "asc" } });

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const eng = await prisma.department.create({ data: { name: "Engineering" } });
    const ops = await prisma.department.create({ data: { name: "Operations" } });
    await prisma.designation.createMany({ data: [{ name: "Software Engineer" }, { name: "Senior Software Engineer" }] });
    let n = 0;
    const person = async (key: string, fullName: string, roles: string[], extra: Record<string, unknown> = {}) => {
      n++;
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(n).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
          joiningDate: toDate("2024-01-01"), departmentId: eng.id, roles: ["EMPLOYEE", ...roles] as never, ...extra,
        },
      });
      id[key] = e.id;
      return e;
    };
    await person("ceo", "Imran Qureshi", ["MANAGEMENT"]);
    await person("hr", "Ayesha Siddiqui", ["HR"]);
    await person("hr2", "Sana Javed", ["HR"]);
    await person("manager", "Hamza Malik", ["LINE_MANAGER"]);
    await person("hod", "Nadia Khan", ["HOD"]);
    await prisma.department.update({ where: { id: eng.id }, data: { hodId: id.hod! } });
    await person("finance", "Bilal Ahmed", ["FINANCE"]);
    await person("admin", "Usman Tariq", ["ADMIN"]);
    await person("dev", "Sara Ali", [], { managerId: id.manager, designation: "Software Engineer", grade: "G3", basicSalary: 150000 });
    await person("dev2", "Omar Farooq", [], { managerId: id.manager, designation: "Software Engineer" });
    await person("newbie", "Zara Hussain", [], { managerId: id.manager, joiningDate: toDate(day(-20)) });
    await person("other", "Kamran Butt", ["LINE_MANAGER"], { departmentId: ops.id });

    api = await startServer();
    for (const key of Object.keys(id)) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  const raiseIncrement = (who: string, employee: string, extra: Record<string, unknown> = {}) =>
    as(who).post("/requests/increment", { employeeId: id[employee], justification: "Consistently exceeded KPIs this cycle.", ...extra });

  test("months of service counts whole months from the joining date", () => {
    assert.equal(monthsOfService(toDate("2026-01-15"), "2026-03-14"), 1);
    assert.equal(monthsOfService(toDate("2026-01-15"), "2026-03-15"), 2);
    assert.equal(monthsOfService(toDate("2026-01-15"), "2026-01-01"), 0);
  });

  test("the Line Manager raises; HR enters the amount and effective date; Management approves; only the decision is recorded", async () => {
    const raised = await raiseIncrement("manager", "dev", { incrementAmount: 99999, effectiveDate: day(30) });
    ok(raised, 201);
    const requestId = raised.data.id as number;
    let r = await prisma.request.findUniqueOrThrow({ where: { id: requestId }, include: { steps: { orderBy: { order: "asc" } } } });
    assert.equal(r.employeeId, id.manager);
    assert.deepEqual(r.steps.map((s) => s.label), ["HR", "Management"]);
    // A non-HR raiser's amount and date are ignored: HR enters them.
    assert.equal((r.data as { incrementAmount: unknown }).incrementAmount, null);
    assert.equal((r.data as { belowMinimumService: boolean }).belowMinimumService, false);

    // HR must enter both before approving.
    const missing = await as("hr").post(`/requests/${requestId}/approve`, {});
    assert.equal(missing.status, 400);
    assert.match(missing.data.message, /increment amount/);
    ok(await as("hr").post(`/requests/${requestId}/approve`, { incrementAmount: 15000, effectiveDate: "2027-01-01" }));
    r = await prisma.request.findUniqueOrThrow({ where: { id: requestId }, include: { steps: true } });
    assert.equal((r.data as { incrementAmount: number }).incrementAmount, 15000);

    ok(await as("ceo").post(`/requests/${requestId}/approve`, {}));
    const decision = await prisma.careerDecision.findUniqueOrThrow({ where: { requestId } });
    assert.equal(decision.kind, "INCREMENT");
    assert.equal(Number(decision.incrementAmount), 15000);
    assert.equal(Number(decision.basicSalaryBefore), 150000);
    assert.equal(ymd(decision.effectiveDate), "2027-01-01");
    // Record only: the salary on file is unchanged.
    const dev = await prisma.employee.findUniqueOrThrow({ where: { id: id.dev! } });
    assert.equal(Number(dev.basicSalary), 150000);
    const audits = await prisma.auditLog.findMany({ where: { entity: "CareerDecision", action: "APPROVE_INCREMENT" } });
    assert.equal(audits.length, 1);

    // The employee is told the outcome only, never the amount.
    const devNotes = await notes("dev");
    const approved = devNotes.find((x) => x.title === "Increment approved");
    assert.ok(approved);
    assert.doesNotMatch(approved.body, /15,?000/);
  });

  test("the employee it is about cannot open the request or the history, and sees the outcome only", async () => {
    const request = await prisma.request.findFirstOrThrow({ where: { type: "INCREMENT", status: "APPROVED" } });
    assert.equal((await as("dev").get(`/requests/${request.id}`)).status, 403);
    assert.equal((await as("dev").get(`/career/employee/${id.dev}`)).status, 403);
    const mine = await as("dev").get("/career/mine");
    ok(mine);
    assert.deepEqual(Object.keys(mine.data[0]).sort(), ["decidedAt", "id", "status", "type"]);
    assert.equal(mine.data[0].status, "APPROVED");
  });

  test("HR, Management, the Line Manager and the HOD see the history with the amount; Finance, Admin and other managers do not", async () => {
    for (const who of ["hr", "ceo", "manager", "hod"]) {
      const res = await as(who).get(`/career/employee/${id.dev}`);
      ok(res);
      assert.equal(res.data.requests[0].incrementAmount, 15000);
    }
    for (const who of ["finance", "admin", "other"]) assert.equal((await as(who).get(`/career/employee/${id.dev}`)).status, 403);
    const request = await prisma.request.findFirstOrThrow({ where: { type: "INCREMENT", status: "APPROVED" } });
    ok(await as("hod").get(`/requests/${request.id}`));
    assert.equal((await as("finance").get(`/requests/${request.id}`)).status, 403);
  });

  test("only the Line Manager, the HOD or HR can raise, and never for themselves", async () => {
    assert.equal((await raiseIncrement("other", "dev2")).status, 403);
    assert.equal((await raiseIncrement("finance", "dev2")).status, 403);
    assert.equal((await raiseIncrement("dev", "dev2")).status, 403);
    assert.equal((await raiseIncrement("manager", "manager")).status, 403);
    const byHod = await raiseIncrement("hod", "dev2");
    ok(byHod, 201);
    // Only one open increment request per employee.
    const second = await raiseIncrement("manager", "dev2");
    assert.equal(second.status, 409);
    ok(await as("hod").post(`/requests/${byHod.data.id}/cancel`));
    ok(await raiseIncrement("manager", "dev2"), 201);
  });

  test("an HR raiser enters the amount and effective date straight away", async () => {
    const missing = await as("hr").post("/requests/increment", { employeeId: id.newbie, justification: "Exceptional start in the team." });
    assert.equal(missing.status, 400);
    ok(await as("hr").post("/requests/increment", { employeeId: id.newbie, justification: "Exceptional start in the team.", incrementAmount: 5000, effectiveDate: day(10) }), 201);
  });

  test("less than two months' service is a warning on the request, never a block", async () => {
    const r = await prisma.request.findFirstOrThrow({ where: { type: "INCREMENT", data: { path: ["employeeId"], equals: id.newbie! } } });
    const data = r.data as { belowMinimumService: boolean; monthsOfService: number; minMonthsService: number };
    assert.equal(data.belowMinimumService, true);
    assert.equal(data.minMonthsService, 2);
    assert.ok(data.monthsOfService < 2);
    const overview = await as("hr").get(`/career/employee/${id.newbie}`);
    assert.equal(overview.data.belowMinimumService, true);
  });

  test("a promotion proposes a designation from the list; a rejection tells the employee the outcome only", async () => {
    const unknown = await as("manager").post("/requests/promotion", { employeeId: id.dev, justification: "Leads the platform team now.", newDesignation: "Chief Wizard" });
    assert.equal(unknown.status, 400);
    const same = await as("manager").post("/requests/promotion", { employeeId: id.dev, justification: "Leads the platform team now.", newDesignation: "Software Engineer", newGrade: "G3" });
    assert.equal(same.status, 400);
    const raised = await as("manager").post("/requests/promotion", { employeeId: id.dev, justification: "Leads the platform team now.", newDesignation: "Senior Software Engineer", newGrade: "G4" });
    ok(raised, 201);
    const requestId = raised.data.id as number;
    const noDate = await as("hr").post(`/requests/${requestId}/approve`, {});
    assert.equal(noDate.status, 400);
    ok(await as("hr").post(`/requests/${requestId}/approve`, { effectiveDate: "2027-01-01" }));
    ok(await as("ceo").post(`/requests/${requestId}/reject`, { comment: "Revisit at the next cycle." }));
    assert.equal(await prisma.careerDecision.count({ where: { requestId } }), 0);
    const rejected = (await notes("dev")).find((x) => x.title === "Promotion not approved");
    assert.ok(rejected);
    assert.doesNotMatch(rejected.body, /Senior|Revisit/);
  });

  test("an approved promotion records the designation and grade change without changing the employee's record", async () => {
    const raised = await as("manager").post("/requests/promotion", { employeeId: id.dev, justification: "Leads the platform team now.", newDesignation: "Senior Software Engineer", newGrade: "G4" });
    ok(raised, 201);
    const requestId = raised.data.id as number;
    ok(await as("hr2").post(`/requests/${requestId}/approve`, { effectiveDate: "2027-02-01" }));
    ok(await as("ceo").post(`/requests/${requestId}/approve`, {}));
    const decision = await prisma.careerDecision.findUniqueOrThrow({ where: { requestId } });
    assert.equal(decision.designationBefore, "Software Engineer");
    assert.equal(decision.newDesignation, "Senior Software Engineer");
    assert.equal(decision.gradeBefore, "G3");
    assert.equal(decision.newGrade, "G4");
    const dev = await prisma.employee.findUniqueOrThrow({ where: { id: id.dev! } });
    assert.equal(dev.designation, "Software Engineer");
    assert.equal(dev.grade, "G3");
  });
});
