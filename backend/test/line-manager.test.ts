import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { toDate } from "../src/lib/dates.js";
import { PASSWORD, outbox, resetDatabase, startServer, useMemoryTransport, waitForEmails } from "./helpers.js";

/**
 * Changing an employee's Line Manager (HR only): the reporting-line rules on every path, and what happens to
 * the employee's pending approvals, an open exit clearance card, roles, notifications, audit and relatives.
 */
describe("Line Manager changes", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};
  const dept: Record<string, number> = {};
  const step: Record<string, number> = {};
  let clearanceId = 0;

  const call = (who: string, method: string, path: string, body?: Record<string, unknown>) => api.call(token[who]!, method, path, body);
  const employment = (who: string, employeeId: number, body: Record<string, unknown>) => call(who, "PUT", `/employees/${employeeId}/employment`, body);
  const current = async (employeeId: number) => prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { managerId: true, departmentId: true, grade: true } });
  /** Employment card body: the employee's current values, with `change` applied. */
  const body = async (employeeId: number, change: Record<string, unknown>) => {
    const e = await current(employeeId);
    return { departmentId: e.departmentId, managerId: e.managerId, grade: e.grade, designation: null, ...change };
  };
  const approverOf = async (stepId: number) => (await prisma.requestStep.findUniqueOrThrow({ where: { id: stepId } })).approverId;
  const notesFor = (employeeId: number) => prisma.notification.findMany({ where: { employeeId }, orderBy: { id: "asc" } });

  /** An open request of Ali's with the given steps (label, approver person or role, status). */
  const request = async (type: string, title: string, steps: { key: string; label: string; approverId?: number; approverRole?: string; status: string; actedById?: number }[]) => {
    const r = await prisma.request.create({ data: { type: type as never, employeeId: id.ali!, status: "PENDING", title } });
    for (const [i, s] of steps.entries()) {
      const row = await prisma.requestStep.create({
        data: {
          requestId: r.id, order: i + 1, label: s.label, approverId: s.approverId ?? null, approverRole: (s.approverRole ?? null) as never, status: s.status as never,
          actedById: s.actedById ?? null, actedAt: s.actedById ? new Date() : null,
        },
      });
      step[s.key] = row.id;
    }
  };

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    for (const name of ["Engineering", "Finance"]) dept[name] = (await prisma.department.create({ data: { name } })).id;
    const person = async (key: string, fullName: string, roles: string[], managerId: number | null, extra: Record<string, unknown> = {}) => {
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(Object.keys(id).length + 1).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
          joiningDate: toDate("2024-01-01"), departmentId: dept.Engineering, managerId, roles: ["EMPLOYEE", ...roles] as never, ...extra,
        },
      });
      id[key] = e.id;
    };
    await person("ceo", "Imran Qureshi", ["MANAGEMENT"], null);
    await person("hr", "Ayesha Siddiqui", ["HR"], id.ceo!);
    await person("admin", "Usman Tariq", ["ADMIN"], id.ceo!);
    await person("hod", "Bilal Ahmed", ["HOD"], id.ceo!);
    await person("hamza", "Hamza Malik", ["LINE_MANAGER"], id.ceo!); // Ali's Line Manager today
    await person("sara", "Sara Javed", [], id.ceo!); // the new Line Manager: no Line Manager role yet
    await person("ali", "Ali Raza", [], id.hamza!, { grade: "G5" });
    await person("zain", "Zain Ahmed", [], id.ali!); // in Ali's team
    await person("noor", "Noor Fatima", [], id.zain!); // two levels below Ali
    await person("omar", "Omar Farooq", [], id.ceo!, { status: "INACTIVE" });
    await prisma.department.update({ where: { id: dept.Engineering! }, data: { hodId: id.hod! } });

    // Ali's open requests, as the approval engine would have built them with Hamza as his Line Manager.
    await request("LEAVE", "Casual Leave", [
      { key: "leaveLm", label: "Line Manager", approverId: id.hamza!, status: "PENDING" },
      { key: "leaveHr", label: "HR", approverRole: "HR", status: "WAITING" },
    ]);
    await request("EXPENSE", "Expense claim EXP-0001", [
      { key: "expLm", label: "Line Manager", approverId: id.hamza!, status: "PENDING" },
      { key: "expHod", label: "HOD", approverId: id.hod!, status: "WAITING" },
      { key: "expFin", label: "Finance", approverRole: "FINANCE", status: "WAITING" },
    ]);
    await request("TRAVEL", "Trip to Lahore", [
      { key: "travelHod", label: "HOD", approverId: id.sara!, status: "APPROVED", actedById: id.sara! },
      { key: "travelLm", label: "Line Manager", approverId: id.hamza!, status: "PENDING" },
    ]);
    await request("TRAINING", "Training: Leadership", [
      { key: "trainLm", label: "Line Manager", approverId: id.hamza!, status: "PENDING" },
      { key: "trainSara", label: "HOD", approverId: id.sara!, status: "WAITING" },
    ]);
    await request("MANPOWER", "Requisition: QA Engineer", [
      { key: "reqLm", label: "Line Manager", approverId: id.hamza!, status: "PENDING" },
    ]);
    // An open exit with the Line Manager clearance card still with Hamza.
    const exit = await prisma.exitCase.create({
      data: { employeeId: id.ali!, type: "RESIGNATION", reason: "Relocating", noticeGivenOn: toDate("2026-11-20"), lastWorkingDay: toDate("2026-12-31"), startedById: id.hr! },
    });
    clearanceId = (await prisma.exitClearance.create({ data: { caseId: exit.id, area: "LINE_MANAGER", status: "PENDING", approverId: id.hamza!, pendingSince: new Date() } })).id;
    // Sara is Ali's declared relative: reporting to her opens a reporting-line conflict (Code of Conduct §19).
    await prisma.relativeDeclaration.create({ data: { employeeId: id.ali!, relativeName: "Sara Javed", relativeEmployeeId: id.sara!, relationship: "PARENT", declaredById: id.ali! } });

    api = await startServer();
    for (const key of ["hr", "admin", "hamza", "ali"]) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  test("only HR can change or preview a reporting line (not Admin, a Line Manager or the employee)", async () => {
    for (const who of ["admin", "hamza", "ali"]) {
      assert.equal((await employment(who, id.ali!, await body(id.ali!, { managerId: id.sara }))).status, 403);
      assert.equal((await call(who, "GET", `/employees/${id.ali}/employment-preview?managerId=${id.sara}`)).status, 403);
      assert.equal((await call(who, "GET", `/employees/${id.ali}/reporting-line`)).status, 403);
      assert.equal((await call(who, "GET", `/employees/${id.ali}/manager-options`)).status, 403);
      assert.equal((await call(who, "PATCH", `/employees/${id.ali}`, { managerId: id.sara })).status, 403);
    }
    assert.equal((await current(id.ali!)).managerId, id.hamza);
  });

  test("rules: not their own manager, an active manager, and no loops (direct or through others)", async () => {
    const own = await employment("hr", id.ali!, await body(id.ali!, { managerId: id.ali }));
    assert.equal(own.status, 400);
    assert.match(own.data.message, /cannot be their own Line Manager/);
    const inactive = await employment("hr", id.ali!, await body(id.ali!, { managerId: id.omar }));
    assert.equal(inactive.status, 400);
    assert.match(inactive.data.message, /Omar Farooq is inactive/);
    const direct = await employment("hr", id.ali!, await body(id.ali!, { managerId: id.zain }));
    assert.equal(direct.status, 400);
    assert.match(direct.data.message, /Zain Ahmed reports to Ali Raza, so Ali Raza cannot report to Zain Ahmed/);
    const indirect = await employment("hr", id.ali!, await body(id.ali!, { managerId: id.noor }));
    assert.equal(indirect.status, 400);
    assert.match(indirect.data.message, /Noor Fatima reports to Ali Raza \(through Zain Ahmed\)/);
    // The general employee edit applies the same rules.
    assert.equal((await call("hr", "PATCH", `/employees/${id.ali}`, { managerId: id.zain })).status, 400);
    // The picker marks Ali's own team as unavailable and leaves out Ali and inactive people.
    const options = (await call("hr", "GET", `/employees/${id.ali}/manager-options`)).data.options as { id: number; unavailable: string | null }[];
    assert.ok(options.find((o) => o.id === id.zain)!.unavailable);
    assert.ok(options.find((o) => o.id === id.noor)!.unavailable);
    assert.equal(options.find((o) => o.id === id.sara)!.unavailable, null);
    assert.ok(!options.some((o) => o.id === id.ali || o.id === id.omar));
    assert.equal((await current(id.ali!)).managerId, id.hamza, "nothing changed");
  });

  test("the CEO is chosen in Settings and then has no Line Manager", async () => {
    const withManager = await call("hr", "PUT", "/settings", { "org.ceoEmployeeId": String(id.hr) });
    assert.equal(withManager.status, 400, "someone who has a Line Manager cannot be chosen");
    assert.match(withManager.data.message, /Ayesha Siddiqui reports to Imran Qureshi/);
    assert.equal((await call("hr", "PUT", "/settings", { "org.ceoEmployeeId": String(id.omar) })).status, 400, "nor an inactive employee");
    assert.equal((await call("hr", "PUT", "/settings", { "org.ceoEmployeeId": String(id.ceo) })).status, 200);
    const refused = await employment("hr", id.ceo!, await body(id.ceo!, { managerId: id.hr }));
    assert.equal(refused.status, 400);
    assert.match(refused.data.message, /Imran Qureshi is the CEO \(set in Settings\), so they have no Line Manager/);
    const line = (await call("hr", "GET", `/employees/${id.noor}/reporting-line`)).data;
    assert.deepEqual(line.above.map((p: { fullName: string }) => p.fullName), ["Imran Qureshi", "Hamza Malik", "Ali Raza", "Zain Ahmed"]);
    assert.equal(line.ceoId, id.ceo);
  });

  test("the preview lists what moves and what stays (with reasons), and who is told", async () => {
    const res = await call("hr", "GET", `/employees/${id.ali}/employment-preview?managerId=${id.sara}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.move.map((s: { stepId: number }) => s.stepId).sort(), [step.leaveLm, step.expLm].sort());
    const reason = (key: string) => res.data.keep.find((s: { stepId: number }) => s.stepId === step[key])?.reason as string;
    assert.match(reason("expHod"), /HOD step/);
    assert.match(reason("leaveHr"), /everyone with that role/);
    assert.match(reason("expFin"), /everyone with that role/);
    assert.match(reason("travelLm"), /already approved an earlier step/);
    assert.match(reason("trainLm"), /already has another step/);
    assert.match(reason("reqLm"), /Manpower requisition/);
    assert.deepEqual(res.data.clearance, { clearanceId, exitCaseId: res.data.clearance.exitCaseId, move: true });
    assert.deepEqual(res.data.notified.sort(), ["Ali Raza", "Hamza Malik", "Sara Javed"]);
    assert.equal(await approverOf(step.leaveLm!), id.hamza, "a preview changes nothing");
  });

  test("saving moves the pending Line Manager approvals and the clearance card by default; the rest stay", async () => {
    outbox.length = 0;
    const res = await employment("hr", id.ali!, await body(id.ali!, { managerId: id.sara }));
    assert.equal(res.status, 200);
    assert.equal((await current(id.ali!)).managerId, id.sara);
    // Moved
    assert.equal(await approverOf(step.leaveLm!), id.sara);
    assert.equal(await approverOf(step.expLm!), id.sara);
    assert.equal((await prisma.exitClearance.findUniqueOrThrow({ where: { id: clearanceId } })).approverId, id.sara);
    // Kept
    for (const key of ["travelLm", "trainLm", "reqLm"]) assert.equal(await approverOf(step[key]!), id.hamza, `${key} stays with Hamza`);
    assert.equal(await approverOf(step.expHod!), id.hod);
    assert.equal(await approverOf(step.expFin!), null);
    assert.equal(res.data.managerChange.moved.length, 2);
    assert.equal(res.data.managerChange.kept.length, 7);
    // Role granted, never removed
    assert.ok((await prisma.employee.findUniqueOrThrow({ where: { id: id.sara! } })).roles.includes("LINE_MANAGER"));
    assert.ok((await prisma.employee.findUniqueOrThrow({ where: { id: id.hamza! } })).roles.includes("LINE_MANAGER"));
    // One "Line Manager changed" audit entry with the details
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "LINE_MANAGER_CHANGED", entityId: String(id.ali) }, orderBy: { id: "desc" } });
    const details = entry.details as { from: number; to: number; movedSteps: number[]; keptSteps: unknown[]; clearanceMoved: boolean; roleGranted: boolean };
    assert.equal(details.from, id.hamza);
    assert.equal(details.to, id.sara);
    assert.deepEqual(details.movedSteps.sort(), [step.leaveLm, step.expLm].sort());
    assert.equal(details.keptSteps.length, 7);
    assert.equal(details.clearanceMoved, true);
    assert.equal(details.roleGranted, true);
    // Employee, new and old manager told, in-app and by email, with no request details
    for (const who of ["ali", "sara", "hamza"]) {
      const last = (await notesFor(id[who]!)).at(-1)!;
      assert.match(last.title, /reporting line has changed|Reporting line changed: Ali Raza/);
      assert.match(last.body, /Line Manager: Hamza Malik → Sara Javed/);
      assert.doesNotMatch(last.body, /Casual Leave|EXP-0001|Lahore/);
    }
    await waitForEmails((sent) => ["ali@test.local", "sara@test.local", "hamza@test.local"].every((to) => sent.some((e) => e.to === to)));
    // Relatives: Ali now reports to his declared relative, so a reporting-line conflict opens
    const conflict = await prisma.relativeConflict.findFirst({ where: { kind: "REPORTING_LINE", status: "OPEN" } });
    assert.ok(conflict, "relatives rescan ran");
  });

  test("with the tickbox off, approvals and the clearance card stay with the old manager and are listed", async () => {
    const res = await employment("hr", id.ali!, await body(id.ali!, { managerId: id.hamza, moveApprovals: false }));
    assert.equal(res.status, 200);
    assert.equal((await current(id.ali!)).managerId, id.hamza);
    assert.equal(await approverOf(step.leaveLm!), id.sara, "left with Sara, the manager being replaced");
    assert.equal(await approverOf(step.expLm!), id.sara);
    assert.equal((await prisma.exitClearance.findUniqueOrThrow({ where: { id: clearanceId } })).approverId, id.sara);
    const kept = res.data.managerChange.kept as { stepId: number; reason: string }[];
    assert.match(kept.find((s) => s.stepId === step.leaveLm)!.reason, /HR chose to leave pending approvals/);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: "LINE_MANAGER_CHANGED", entityId: String(id.ali) }, orderBy: { id: "desc" } });
    assert.equal((entry.details as { moveApprovals: boolean }).moveApprovals, false);
  });

  test("a department change is notified (employee and their Line Manager); a grade change is audit-logged only", async () => {
    const aliBefore = (await notesFor(id.ali!)).length;
    const hamzaBefore = (await notesFor(id.hamza!)).length;
    const moved = await employment("hr", id.ali!, await body(id.ali!, { departmentId: dept.Finance }));
    assert.equal(moved.status, 200);
    assert.match((await notesFor(id.ali!)).at(-1)!.body, /department: Engineering → Finance/);
    assert.equal((await notesFor(id.hamza!)).length, hamzaBefore + 1);
    const lmChanges = await prisma.auditLog.count({ where: { action: "LINE_MANAGER_CHANGED", entityId: String(id.ali) } });

    const graded = await employment("hr", id.ali!, await body(id.ali!, { grade: "G6" }));
    assert.equal(graded.status, 200);
    assert.equal((await notesFor(id.ali!)).length, aliBefore + 1, "no notification for the grade change");
    const update = await prisma.auditLog.findFirstOrThrow({ where: { action: "UPDATE", entity: "Employee", entityId: String(id.ali) }, orderBy: { id: "desc" } });
    assert.match(JSON.stringify(update.details), /G6/);
    assert.equal(await prisma.auditLog.count({ where: { action: "LINE_MANAGER_CHANGED", entityId: String(id.ali) } }), lmChanges, "no Line Manager entry without a manager change");
  });

  test("Add employee: the manager must be active, and gets the Line Manager role", async () => {
    const refused = await call("hr", "POST", "/employees", { fullName: "Hina Akram", email: "hina@test.local", joiningDate: "2026-01-05", managerId: id.omar });
    assert.equal(refused.status, 400);
    assert.match(refused.data.message, /inactive/);
    const created = await call("hr", "POST", "/employees", { fullName: "Hina Akram", email: "hina@test.local", joiningDate: "2026-01-05", managerId: id.zain });
    assert.equal(created.status, 201);
    assert.ok((await prisma.employee.findUniqueOrThrow({ where: { id: id.zain! } })).roles.includes("LINE_MANAGER"));
  });

  test("the import links managers through the same rules: a loop or an inactive manager is reported, not linked", async () => {
    const csv = [
      "Full name,Work email,Line manager",
      "Kamran Aslam,kamran@test.local,rida@test.local",
      "Rida Zahid,rida@test.local,kamran@test.local",
      "Faisal Iqbal,faisal@test.local,omar@test.local",
    ].join("\n");
    const fd = new FormData();
    fd.append("file", new Blob([csv], { type: "text/csv" }), "employees.csv");
    const res = await fetch(`${api.base}/employees/import`, { method: "POST", headers: { Authorization: `Bearer ${token.hr}` }, body: fd });
    const data = (await res.json()) as { created: unknown[]; managersLinked: number; managerProblems: { row: number; reason: string }[] };
    assert.equal(data.created.length, 3, "everyone is created");
    assert.equal(data.managersLinked, 1, "Kamran → Rida is linked");
    assert.deepEqual(data.managerProblems.map((p) => p.row), [3, 4]);
    assert.match(data.managerProblems[0]!.reason, /Kamran Aslam reports to Rida Zahid/);
    assert.match(data.managerProblems[1]!.reason, /Omar Farooq is inactive/);
    const rida = await prisma.employee.findUniqueOrThrow({ where: { email: "rida@test.local" } });
    assert.equal(rida.managerId, null);
  });
});
