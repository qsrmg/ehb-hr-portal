import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { addDays, todayYmd, toDate, ymd } from "../src/lib/dates.js";
import { outbox, PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

const day = (n: number) => ymd(addDays(toDate(todayYmd()), n));

// Employment Eligibility Policy §7-9, slice 3: internship record, extension and conversion to permanent.
describe("Employment Eligibility Policy: internship extension and conversion", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};
  let engId: number;

  const as = (who: string) => ({
    get: (path: string) => api.call(token[who]!, "GET", path),
    post: (path: string, body: Record<string, unknown> = {}) => api.call(token[who]!, "POST", path, body),
    patch: (path: string, body: Record<string, unknown>) => api.call(token[who]!, "PATCH", path, body),
  });
  const ok = (res: { status: number; data: { message?: string } }, status = 200) => assert.equal(res.status, status, res.data.message ?? "");
  const forbidden = (res: { status: number }) => assert.equal(res.status, 403);
  const OTHER_ROLES = ["manager", "hod", "finance", "admin"];

  let nextFreshId = 900;

  /** Hires a brand-new external candidate as an intern against a fresh posted Requisition; returns the
   *  employee id and the requisition's id (the "position" the gate checks on conversion). */
  const hireIntern = async (key: string, fullName: string, minimumQualification: string) => {
    nextFreshId++;
    const email = `${key}@test.local`;
    const requisition = await prisma.requisition.create({
      data: {
        requestedById: id.hr!, departmentId: engId, title: "Intern Developer", reportsToId: id.manager!,
        targetStartDate: toDate(day(-5)), justification: "Internship programme", reason: "NEW",
        employmentType: "INTERN", minimumQualification: minimumQualification as never,
        status: "POSTED", scope: "EXTERNAL", description: "Intern role.", requirements: "Enrolled or recent graduate.",
        postedAt: new Date(), postedById: id.hr!, closingDate: toDate(day(20)), externalFrom: toDate(day(-1)),
      },
    });
    const application = await prisma.jobApplication.create({
      data: { requisitionId: requisition.id, candidateName: fullName, candidateEmail: email, stage: "APPLIED" },
    });
    const created = await as("hr").post("/employees", {
      email, fullName, joiningDate: day(-1), departmentId: engId, managerId: id.manager, applicationId: application.id,
    });
    ok(created, 201);
    id[key] = created.data.id as number;
    // Add employee sets the app's DEFAULT_PASSWORD, not this test harness's fixed PASSWORD; reset it so
    // api.login (which always logs in with PASSWORD) can sign this hired-in-test employee in.
    await prisma.employee.update({ where: { id: id[key]! }, data: { passwordHash: await bcrypt.hash(PASSWORD, 4), mustChangePassword: false } });
    token[key] = await api.login(email);
    return { employeeId: id[key]!, requisitionId: requisition.id };
  };

  /** HR adds a verified qualification record for `who`. */
  const giveVerifiedQualification = async (who: string, type: string) => {
    const fd = new FormData();
    fd.append("type", type);
    fd.append("evidenceType", type === "PROFESSIONAL_CERTIFICATION" ? "PROFESSIONAL_CERTIFICATION" : "DEGREE_CERTIFICATE");
    fd.append("completed", "true");
    const created = await fetch(`${api.base}/employees/${id[who]}/qualifications`, { method: "POST", headers: { Authorization: `Bearer ${token.hr}` }, body: fd });
    const row = (await created.json()) as { id: number };
    ok(await as("hr").patch(`/employees/${id[who]}/qualifications/${row.id}`, { verified: true }));
  };

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const eng = await prisma.department.create({ data: { name: "Engineering" } });
    engId = eng.id;
    let n = 0;
    const person = async (key: string, fullName: string, roles: string[], managerId: number | null = null, extra: Record<string, unknown> = {}) => {
      n++;
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(n).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
          joiningDate: toDate("2024-01-01"), departmentId: eng.id, managerId, roles: ["EMPLOYEE", ...roles] as never, ...extra,
        },
      });
      id[key] = e.id;
      return e;
    };
    await person("ceo", "Imran Qureshi", ["MANAGEMENT"]);
    await person("hr", "Ayesha Siddiqui", ["HR"]);
    const manager = await person("manager", "Hamza Malik", ["LINE_MANAGER"]);
    const hod = await person("hod", "Nadia Khan", ["HOD"]);
    await prisma.department.update({ where: { id: eng.id }, data: { hodId: hod.id } });
    await person("finance", "Bilal Ahmed", ["FINANCE"]);
    await person("admin", "Usman Tariq", ["ADMIN"]);

    api = await startServer();
    for (const key of Object.keys(id)) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  test("hiring as an intern (Add employee against an INTERN requisition) carries the employment type to the new record", async () => {
    const { employeeId } = await hireIntern("neo", "Neo Khan", "NONE");
    const seen = await as("hr").get(`/employees/${employeeId}`);
    ok(seen);
    assert.equal(seen.data.employmentType, "INTERN");
    assert.equal(seen.data.internshipEndDate, null);
  });

  test("employment type and internship end date are visible to self, Line Manager, HR and Management, but not Finance or Admin", async () => {
    const { employeeId } = await hireIntern("vis", "Vikram Shah", "NONE");
    assert.equal((await as("vis").get(`/employees/${employeeId}`)).data.employmentType, "INTERN");
    assert.equal((await as("manager").get(`/employees/${employeeId}`)).data.employmentType, "INTERN");
    assert.equal((await as("hr").get(`/employees/${employeeId}`)).data.employmentType, "INTERN");
    assert.equal((await as("ceo").get(`/employees/${employeeId}`)).data.employmentType, "INTERN");
    assert.equal((await as("finance").get(`/employees/${employeeId}`)).data.employmentType, undefined);
    assert.equal((await as("admin").get(`/employees/${employeeId}`)).data.employmentType, undefined);
  });

  test("HR can mark an existing employee an intern with an end date directly; it is audited", async () => {
    const legacy = await prisma.employee.create({
      data: {
        code: "EHB-2024-801", email: "legacy@test.local", fullName: "Legacy Employee", passwordHash: await bcrypt.hash(PASSWORD, 4),
        mustChangePassword: false, joiningDate: toDate("2023-01-01"), departmentId: engId, managerId: id.manager,
      },
    });
    const patched = await as("hr").patch(`/employees/${legacy.id}`, { employmentType: "INTERN", internshipEndDate: day(60) });
    ok(patched);
    assert.equal(patched.data.employmentType, "INTERN");
    assert.equal(patched.data.internshipEndDate, day(60));
    const audited = await prisma.auditLog.findFirst({ where: { actorId: id.hr, action: "UPDATE", entity: "Employee", entityId: String(legacy.id) }, orderBy: { id: "desc" } });
    assert.ok(audited, "the direct change is audited");
    assert.equal((audited!.details as { changes?: { employmentType?: unknown } }).changes?.employmentType != null, true);
  });

  test("only HR may raise an extension or a conversion", async () => {
    const { employeeId } = await hireIntern("gate", "Gatekeep Test", "NONE");
    for (const who of [...OTHER_ROLES, "ceo"]) {
      forbidden(await as(who).post(`/hiring/internship/${employeeId}/extend`, { newEndDate: day(60), reason: "Needs more time" }));
      forbidden(await as(who).post(`/hiring/internship/${employeeId}/convert`, { note: "Ready" }));
    }
  });

  test("a second pending extension for the same intern is refused with 409; an earlier approved or rejected one does not block a new one", async () => {
    const { employeeId } = await hireIntern("dupext", "Duplicate Extension Test", "NONE");
    const first = await as("hr").post(`/hiring/internship/${employeeId}/extend`, { newEndDate: day(60), reason: "First request" });
    ok(first, 201);
    const second = await as("hr").post(`/hiring/internship/${employeeId}/extend`, { newEndDate: day(90), reason: "Second request while the first is still pending" });
    assert.equal(second.status, 409);

    ok(await as("ceo").post(`/requests/${first.data.id}/approve`));
    const third = await as("hr").post(`/hiring/internship/${employeeId}/extend`, { newEndDate: day(120), reason: "A later extension, after the first was approved" });
    ok(third, 201); // an approved earlier request does not block a new one

    ok(await as("ceo").post(`/requests/${third.data.id}/reject`, { comment: "Not needed after all" }));
    const fourth = await as("hr").post(`/hiring/internship/${employeeId}/extend`, { newEndDate: day(150), reason: "Another extension, after the third was rejected" });
    ok(fourth, 201); // a rejected earlier request does not block a new one
  });

  test("a second pending conversion for the same intern is refused with 409; an earlier rejected one does not block a new one", async () => {
    const { employeeId } = await hireIntern("dupconv", "Duplicate Conversion Test", "NONE");
    const first = await as("hr").post(`/hiring/internship/${employeeId}/convert`, { note: "First request" });
    ok(first, 201);
    const second = await as("hr").post(`/hiring/internship/${employeeId}/convert`, { note: "Second request while the first is still pending" });
    assert.equal(second.status, 409);

    ok(await as("ceo").post(`/requests/${first.data.id}/reject`, { comment: "Not yet" }));
    const third = await as("hr").post(`/hiring/internship/${employeeId}/convert`, { note: "A later conversion, after the first was rejected" });
    ok(third, 201); // a rejected earlier request does not block a new one
  });

  test("extension needs Management; it updates the end date, is recorded as history, audited and notified (no reason in the notification)", async () => {
    const { employeeId } = await hireIntern("ext", "Extend Test", "NONE");
    const raised = await as("hr").post(`/hiring/internship/${employeeId}/extend`, { newEndDate: day(90), reason: "Needs another quarter to finish their degree" });
    ok(raised, 201);
    const requestId = raised.data.id as number;

    for (const who of OTHER_ROLES) forbidden(await as(who).post(`/requests/${requestId}/approve`));
    ok(await as("ceo").post(`/requests/${requestId}/approve`));

    const emp = await as("hr").get(`/employees/${employeeId}`);
    assert.equal(emp.data.internshipEndDate, day(90));

    const decision = await prisma.internshipDecision.findFirst({ where: { employeeId, kind: "EXTENDED" } });
    assert.ok(decision, "an InternshipDecision row is written");
    assert.equal(decision!.reason, "Needs another quarter to finish their degree");

    assert.ok(await prisma.auditLog.findFirst({ where: { action: "EXTEND_INTERNSHIP", entity: "Employee", entityId: String(employeeId) } }));

    const told = await prisma.notification.findMany({ where: { employeeId, title: { startsWith: "Internship extended" } } });
    assert.ok(told.length > 0, "the employee is told");
    assert.doesNotMatch(told.map((n) => n.body).join(" "), /quarter|degree/i, "no reason in the notification");
    const managerTold = await prisma.notification.findFirst({ where: { employeeId: id.manager, title: { startsWith: "Internship extended" } } });
    assert.ok(managerTold, "the Line Manager is told");
  });

  test("conversion is blocked server-side when the position needs a qualification the intern does not hold, echoing §8", async () => {
    const { employeeId } = await hireIntern("blocked", "Blocked Test", "BACHELORS");
    const refused = await as("hr").post(`/hiring/internship/${employeeId}/convert`, { note: "Strong performance" });
    assert.equal(refused.status, 400);
    assert.match(refused.data.message!, /successfully completed the required degree/i);
    const requests = await prisma.request.findMany({ where: { type: "INTERNSHIP_CONVERSION" } });
    assert.ok(!requests.some((r) => (r.data as { employeeId?: number }).employeeId === employeeId), "no request is created for this employee when the gate refuses it");
  });

  test("conversion is allowed once the intern holds a verified matching qualification; Management approves it", async () => {
    const { employeeId } = await hireIntern("qualified", "Qualified Test", "BACHELORS");
    await giveVerifiedQualification("qualified", "BACHELORS");
    const raised = await as("hr").post(`/hiring/internship/${employeeId}/convert`, { note: "Completed the degree, strong performance throughout" });
    ok(raised, 201);
    const requestId = raised.data.id as number;
    ok(await as("ceo").post(`/requests/${requestId}/approve`));

    const emp = await as("hr").get(`/employees/${employeeId}`);
    assert.equal(emp.data.employmentType, "PERMANENT");
    assert.equal(emp.data.internshipEndDate, null);

    assert.ok(await prisma.internshipDecision.findFirst({ where: { employeeId, kind: "CONVERTED" } }));
    assert.ok(await prisma.auditLog.findFirst({ where: { action: "CONVERT_TO_PERMANENT", entity: "Employee", entityId: String(employeeId) } }));

    const told = await prisma.notification.findFirst({ where: { employeeId, title: { startsWith: "Converted to permanent" } } });
    assert.ok(told, "the employee is told");
    assert.doesNotMatch(told!.body, /strong performance/i, "no note in the notification");
    assert.ok(await prisma.notification.findFirst({ where: { employeeId: id.manager, title: { startsWith: "Converted to permanent" } } }), "the Line Manager is told");
  });

  test("conversion is allowed once a Management exception covers the same position, with no qualification on record", async () => {
    const { employeeId, requisitionId } = await hireIntern("excepted", "Excepted Test", "BACHELORS");
    const exception = await as("hr").post("/hiring/qualification-exceptions", { employeeId, requisitionId, note: "12 years of equivalent professional experience" });
    ok(exception, 201);
    ok(await as("ceo").post(`/requests/${exception.data.id}/approve`));

    const raised = await as("hr").post(`/hiring/internship/${employeeId}/convert`, { note: "Exception on file" });
    ok(raised, 201);
    ok(await as("ceo").post(`/requests/${raised.data.id}/approve`));
    assert.equal((await as("hr").get(`/employees/${employeeId}`)).data.employmentType, "PERMANENT");
  });

  /** A fresh Management-holding intern, for the four separate self-decision tests below (one request each, so
   *  the new "no two pending requests of the same kind" rule never collides between them). */
  const makeManagementIntern = async (key: string, code: string) => {
    const subject = await prisma.employee.create({
      data: {
        code, email: `${key}@test.local`, fullName: `Subject ${key}`, passwordHash: await bcrypt.hash(PASSWORD, 4),
        mustChangePassword: false, joiningDate: toDate("2024-01-01"), departmentId: engId, managerId: id.manager,
        roles: ["EMPLOYEE", "MANAGEMENT"], employmentType: "INTERN",
      },
    });
    id[key] = subject.id;
    token[key] = await api.login(`${key}@test.local`);
    return subject;
  };

  test("the subject employee cannot approve their own extension, even holding MANAGEMENT; another Management user still can", async () => {
    const subject = await makeManagementIntern("subj1", "EHB-2024-910");
    const raised = await as("hr").post(`/hiring/internship/${subject.id}/extend`, { newEndDate: day(60), reason: "Needs more time" });
    ok(raised, 201);
    const requestId = raised.data.id as number;
    forbidden(await as("subj1").post(`/requests/${requestId}/approve`));
    ok(await as("ceo").post(`/requests/${requestId}/approve`));
    assert.equal((await as("hr").get(`/employees/${subject.id}`)).data.internshipEndDate, day(60));
  });

  test("the subject employee cannot reject their own extension, even holding MANAGEMENT; another Management user still can", async () => {
    const subject = await makeManagementIntern("subj2", "EHB-2024-911");
    const raised = await as("hr").post(`/hiring/internship/${subject.id}/extend`, { newEndDate: day(60), reason: "Needs more time" });
    ok(raised, 201);
    const requestId = raised.data.id as number;
    forbidden(await as("subj2").post(`/requests/${requestId}/reject`, { comment: "No" }));
    ok(await as("ceo").post(`/requests/${requestId}/reject`, { comment: "Not this time" }));
    assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: requestId } })).status, "REJECTED");
    assert.equal((await as("hr").get(`/employees/${subject.id}`)).data.internshipEndDate, null, "a rejected extension never changes the end date");
  });

  test("the subject employee cannot approve their own conversion, even holding MANAGEMENT; another Management user still can", async () => {
    const subject = await makeManagementIntern("subj3", "EHB-2024-912");
    const raised = await as("hr").post(`/hiring/internship/${subject.id}/convert`, { note: "No qualification required for this role" });
    ok(raised, 201);
    const requestId = raised.data.id as number;
    forbidden(await as("subj3").post(`/requests/${requestId}/approve`));
    ok(await as("ceo").post(`/requests/${requestId}/approve`));
    assert.equal((await as("hr").get(`/employees/${subject.id}`)).data.employmentType, "PERMANENT");
  });

  test("the subject employee cannot reject their own conversion, even holding MANAGEMENT; another Management user still can", async () => {
    const subject = await makeManagementIntern("subj4", "EHB-2024-913");
    const raised = await as("hr").post(`/hiring/internship/${subject.id}/convert`, { note: "No qualification required for this role" });
    ok(raised, 201);
    const requestId = raised.data.id as number;
    forbidden(await as("subj4").post(`/requests/${requestId}/reject`, { comment: "No" }));
    ok(await as("ceo").post(`/requests/${requestId}/reject`, { comment: "Not this time" }));
    assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: requestId } })).status, "REJECTED");
    assert.equal((await as("hr").get(`/employees/${subject.id}`)).data.employmentType, "INTERN", "a rejected conversion never changes the employment type");
  });

  test("the extension and conversion requests are visible to HR, Management, the employee and their Line Manager only", async () => {
    const { employeeId } = await hireIntern("seen", "Seen Test", "NONE");
    const raised = await as("hr").post(`/hiring/internship/${employeeId}/extend`, { newEndDate: day(45), reason: "A bit more time" });
    const requestId = raised.data.id as number;
    for (const who of ["hod", "finance", "admin"]) forbidden(await as(who).get(`/requests/${requestId}`));
    ok(await as("hr").get(`/requests/${requestId}`));
    ok(await as("ceo").get(`/requests/${requestId}`));
    ok(await as("manager").get(`/requests/${requestId}`));
    ok(await as("seen").get(`/requests/${requestId}`));
  });
});
