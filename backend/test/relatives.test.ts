import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { toDate, todayYmd } from "../src/lib/dates.js";
import { PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

describe("relatives (Code of Conduct §19)", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};
  const dept: Record<string, number> = {};

  const as = (who: string) => ({
    get: (path: string) => api.call(token[who]!, "GET", path),
    post: (path: string, body: Record<string, unknown> = {}) => api.call(token[who]!, "POST", path, body),
    patch: (path: string, body: Record<string, unknown> = {}) => api.call(token[who]!, "PATCH", path, body),
  });
  const ok = (res: { status: number; data: { message?: string } }, status = 200 as number) => assert.equal(res.status, status, res.data.message ?? "");
  const declare = (who: string, body: Record<string, unknown>) => as(who).post("/relatives", body);

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    for (const name of ["Management", "Human Resources", "Engineering", "Sales"]) dept[name] = (await prisma.department.create({ data: { name } })).id;
    const person = async (
      key: string, fullName: string, d: string, roles: string[], managerId: number | null, extra: Record<string, unknown> = {},
    ) => {
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(Object.keys(id).length + 1).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
          joiningDate: toDate("2024-01-01"), departmentId: dept[d], managerId, roles: ["EMPLOYEE", ...roles] as never, ...extra,
        },
      });
      id[key] = e.id;
    };
    await person("ceo", "Imran Qureshi", "Management", ["MANAGEMENT"], null);
    await person("ayesha", "Ayesha Siddiqui", "Human Resources", ["HR"], id.ceo!);
    await person("hamza", "Hamza Malik", "Engineering", ["LINE_MANAGER", "HOD"], id.ceo!);
    await person("fahad", "Fahad Khan", "Sales", ["LINE_MANAGER", "HOD"], id.ceo!);
    await person("teamlead", "Zara Sheikh", "Engineering", ["LINE_MANAGER"], id.hamza!);
    await person("bob", "Bob Iqbal", "Engineering", [], id.teamlead!);
    await person("ali", "Ali Raza", "Engineering", [], id.hamza!, { joiningDate: toDate("2022-01-01") });
    await person("newjoiner", "Nina Farooq", "Engineering", [], id.teamlead!, { joiningDate: toDate("2026-06-01") });
    await person("outsider", "Omar Sheikh", "Sales", [], id.fahad!);
    await prisma.department.update({ where: { id: dept.Management }, data: { hodId: id.ceo } });
    await prisma.department.update({ where: { id: dept["Human Resources"] }, data: { hodId: id.ayesha } });
    await prisma.department.update({ where: { id: dept.Engineering }, data: { hodId: id.hamza } });
    await prisma.department.update({ where: { id: dept.Sales }, data: { hodId: id.fahad } });
    api = await startServer();
    for (const key of Object.keys(id)) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  // Declarations (and the conflicts auto-detected from them) are cleared between tests; the employees and
  // their reporting lines stay fixed throughout the file.
  beforeEach(async () => {
    await prisma.relativeDeclaration.deleteMany({});
    await prisma.employee.updateMany({ data: { relativesConfirmedNoneAt: null, relativesDeclarationCollectedAt: null } });
  });

  describe("declaration", () => {
    test("an employee declares their own relative; only HR can declare for someone else", async () => {
      const res = await declare("bob", { relativeName: "Nina Farooq", relationship: "COUSIN", relativeEmployeeId: id.newjoiner });
      ok(res, 201);
      const denied = await declare("bob", { employeeId: id.ali, relativeName: "Someone", relationship: "SIBLING" });
      assert.equal(denied.status, 403);
      const onBehalf = await declare("ayesha", { employeeId: id.ali, relativeName: "Someone Else", relationship: "SIBLING" });
      ok(onBehalf, 201);
    });

    test("the profile prompt clears on declaring a relative or confirming none, and HR can mark it collected instead", async () => {
      assert.equal((await as("bob").get("/relatives/summary")).data.prompt, true);
      ok(await as("bob").post("/relatives/confirm-none"));
      assert.equal((await as("bob").get("/relatives/summary")).data.prompt, false);

      // Declaring a relative after confirming none is allowed, and clears the "confirmed none" record.
      ok(await declare("bob", { relativeName: "Nina Farooq", relationship: "COUSIN", relativeEmployeeId: id.newjoiner }), 201);
      assert.equal((await as("bob").get("/relatives/summary")).data.confirmedNoneAt, null);

      assert.equal((await as("outsider").post(`/relatives/collected/${id.outsider}`)).status, 403, "only HR can mark a declaration collected");
      ok(await as("ayesha").post(`/relatives/collected/${id.outsider}`));
      const summary = (await as("outsider").get("/relatives/summary")).data;
      assert.equal(summary.prompt, false);
      assert.ok(summary.declarationCollectedAt);
    });
  });

  describe("automatic conflict detection", () => {
    test("spouse of the Line Manager: a direct reporting-line conflict (clause 19a)", async () => {
      const res = await declare("bob", { relativeName: "Zara Sheikh", relationship: "SPOUSE_OR_PARTNER", relativeEmployeeId: id.teamlead });
      assert.equal(res.data.conflictsOpened, 1);
      const conflict = await prisma.relativeConflict.findFirstOrThrow({ where: { declarationId: res.data.id } });
      assert.equal(conflict.kind, "REPORTING_LINE");
      assert.equal(conflict.status, "OPEN");
    });

    test("an indirect reporting-line conflict, up the chain (clause 19a)", async () => {
      // Ali's manager is Hamza, who reports to the CEO: declaring the CEO as a relative is still a conflict.
      const res = await declare("ali", { relativeName: "Imran Qureshi", relationship: "UNCLE_OR_AUNT", relativeEmployeeId: id.ceo });
      assert.equal(res.data.conflictsOpened, 1);
      const conflict = await prisma.relativeConflict.findFirstOrThrow({ where: { declarationId: res.data.id } });
      assert.equal(conflict.kind, "REPORTING_LINE");
    });

    test("same department, new joiner vs existing employee (clause 19c)", async () => {
      const res = await declare("ali", { relativeName: "Nina Farooq", relationship: "COUSIN", relativeEmployeeId: id.newjoiner });
      assert.equal(res.data.conflictsOpened, 1);
      const conflict = await prisma.relativeConflict.findFirstOrThrow({ where: { declarationId: res.data.id } });
      assert.equal(conflict.kind, "SAME_DEPARTMENT");
      // The employee who joined later is the one flagged against the one already there.
      assert.equal(conflict.employeeAId, id.ali, "the existing employee (joined first)");
      assert.equal(conflict.employeeBId, id.newjoiner, "the new joiner");
    });

    test("two relatives in the same department who joined on the same day are not a conflict", async () => {
      await prisma.employee.update({ where: { id: id.newjoiner }, data: { joiningDate: toDate("2022-01-01") } }); // same day as Ali
      const res = await declare("ali", { relativeName: "Nina Farooq", relationship: "COUSIN", relativeEmployeeId: id.newjoiner });
      assert.equal(res.data.conflictsOpened, 0);
      await prisma.employee.update({ where: { id: id.newjoiner }, data: { joiningDate: toDate("2026-06-01") } }); // restore for later tests
    });
  });

  describe("resolving a conflict (two confirmations)", () => {
    test("resolved by transfer: the relevant HOD and Head HR must both confirm", async () => {
      const res = await declare("bob", { relativeName: "Zara Sheikh", relationship: "SPOUSE_OR_PARTNER", relativeEmployeeId: id.teamlead });
      const conflict = await prisma.relativeConflict.findFirstOrThrow({ where: { declarationId: res.data.id } });

      assert.equal((await as("fahad").post(`/relatives/conflicts/${conflict.id}/decide`, { outcome: "TRANSFER", transferredEmployeeId: id.teamlead })).status, 403, "Fahad is not the relevant Head of Department");
      ok(await as("hamza").post(`/relatives/conflicts/${conflict.id}/decide`, { outcome: "TRANSFER", transferredEmployeeId: id.teamlead }));
      assert.equal((await prisma.relativeConflict.findUniqueOrThrow({ where: { id: conflict.id } })).status, "OPEN", "still waiting on Head HR");

      assert.equal((await as("hamza").post(`/relatives/conflicts/${conflict.id}/confirm`)).status, 400, "Hamza already confirmed; waiting on the other Head");
      const confirmed = await as("ayesha").post(`/relatives/conflicts/${conflict.id}/confirm`);
      ok(confirmed);
      assert.equal(confirmed.data.status, "RESOLVED_TRANSFER");

      const final = await prisma.relativeConflict.findUniqueOrThrow({ where: { id: conflict.id } });
      assert.equal(final.transferredEmployeeId, id.teamlead);
      assert.match(final.discriminationFreeStatement ?? "", /without regard to gender, job level or designation/);
    });

    test("accepted exception, with a written reason", async () => {
      const res = await declare("ali", { relativeName: "Nina Farooq", relationship: "COUSIN", relativeEmployeeId: id.newjoiner });
      const conflict = await prisma.relativeConflict.findFirstOrThrow({ where: { declarationId: res.data.id } });

      const noReason = await as("hamza").post(`/relatives/conflicts/${conflict.id}/decide`, { outcome: "EXCEPTION" });
      assert.equal(noReason.status, 400);
      ok(await as("hamza").post(`/relatives/conflicts/${conflict.id}/decide`, { outcome: "EXCEPTION", exceptionReason: "Different teams within Engineering; no shared work or reporting line." }));
      const confirmed = await as("ayesha").post(`/relatives/conflicts/${conflict.id}/confirm`);
      ok(confirmed);
      assert.equal(confirmed.data.status, "ACCEPTED_EXCEPTION");
      assert.match((await prisma.relativeConflict.findUniqueOrThrow({ where: { id: conflict.id } })).exceptionReason ?? "", /no shared work/);
    });
  });

  describe("privacy by role", () => {
    test("full detail for the two people, HR and the relevant HOD; team only for a Line Manager; nothing for anyone else", async () => {
      const direct = await declare("bob", { relativeName: "Zara Sheikh", relationship: "SPOUSE_OR_PARTNER", relativeEmployeeId: id.teamlead });
      await declare("ali", { relativeName: "Nina Farooq", relationship: "COUSIN", relativeEmployeeId: id.newjoiner });

      const bySelf = (await as("bob").get("/relatives/summary")).data;
      assert.equal(bySelf.conflicts[0].employeeA.fullName, "Bob Iqbal");

      const auditBefore = await prisma.auditLog.count({ where: { action: "VIEW_SENSITIVE", entity: "RelativeDeclaration" } });
      const byHr = (await as("ayesha").get(`/relatives/summary/${id.bob}`)).data;
      assert.equal(byHr.conflicts[0].detailsHidden, false);
      assert.equal(await prisma.auditLog.count({ where: { action: "VIEW_SENSITIVE", entity: "RelativeDeclaration" } }), auditBefore + 1, "HR viewing someone else's declarations is audited");

      const byHod = (await as("hamza").get(`/relatives/summary/${id.bob}`)).data;
      assert.equal(byHod.conflicts[0].detailsHidden, false, "Hamza is the relevant Head of Department");

      // Zara (teamlead) manages Nina directly but is not Engineering's Head of Department (Hamza is).
      const byLineManager = (await as("teamlead").get(`/relatives/summary/${id.newjoiner}`)).data;
      assert.equal(byLineManager.conflicts[0].detailsHidden, true, "a conflict exists, but no relationship detail");
      assert.equal("employeeA" in byLineManager.conflicts[0], false);

      assert.equal((await as("fahad").get(`/relatives/summary/${id.bob}`)).status, 403, "Fahad heads a different department");
      assert.equal((await as("outsider").get(`/relatives/summary/${id.bob}`)).status, 403, "unrelated to either side");
      void direct;
    });
  });

  describe("hiring (clause 19b)", () => {
    test("a declared relative warns HR and the hiring manager; an exact match blocks them from giving feedback", async () => {
      // Hamza is the hiring manager; he has declared Ali (an internal applicant) as his brother, and
      // separately named an external candidate he has not linked to any employee record.
      await declare("hamza", { relativeName: "Ali Raza", relationship: "SIBLING", relativeEmployeeId: id.ali });
      await declare("hamza", { relativeName: "Rabia Noor", relationship: "COUSIN" });

      const req = await prisma.requisition.create({
        data: {
          status: "POSTED", requestedById: id.ayesha!, departmentId: dept.Engineering!, title: "Backend Developer",
          reportsToId: id.hamza, targetStartDate: toDate(todayYmd()), justification: "Team capacity", reason: "NEW",
        },
      });
      const aliApp = await prisma.jobApplication.create({ data: { requisitionId: req.id, employeeId: id.ali, stage: "SHORTLISTED" } });
      const rabiaApp = await prisma.jobApplication.create({ data: { requisitionId: req.id, candidateName: "Rabia Noor", stage: "SHORTLISTED" } });

      const view = (await as("hamza").get(`/hiring/requisitions/${req.id}`)).data;
      const aliView = view.applications.find((a: { id: number }) => a.id === aliApp.id);
      const rabiaView = view.applications.find((a: { id: number }) => a.id === rabiaApp.id);
      assert.equal(aliView.relativesDeclared[0].exact, true);
      assert.equal(rabiaView.relativesDeclared[0].exact, false);

      const blocked = await as("hamza").post(`/hiring/applications/${aliApp.id}/feedback`, { recommendation: "HIRE", comment: "Strong technically." });
      assert.equal(blocked.status, 403);
      assert.match(blocked.data.message ?? "", /declared this candidate as a relative/);

      const warnedOnly = await as("hamza").post(`/hiring/applications/${rabiaApp.id}/feedback`, { recommendation: "HIRE", comment: "Good interview." });
      ok(warnedOnly, 201);
    });
  });
});
