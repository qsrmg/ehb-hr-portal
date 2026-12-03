import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { toDate } from "../src/lib/dates.js";
import { ensureDesignation } from "../src/modules/designations.js";
import { PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

describe("Designations: HR's managed list", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};
  const as = (who: string) => ({
    get: (path: string) => api.call(token[who]!, "GET", path),
    post: (path: string, body: Record<string, unknown>) => api.call(token[who]!, "POST", path, body),
    patch: (path: string, body: Record<string, unknown>) => api.call(token[who]!, "PATCH", path, body),
    del: (path: string) => api.call(token[who]!, "DELETE", path),
  });
  const audits = (entityId: number) => prisma.auditLog.findMany({ where: { entity: "Designation", entityId: String(entityId) }, orderBy: { id: "asc" } });
  const designationOf = async (employeeId: number) => (await prisma.employee.findUniqueOrThrow({ where: { id: employeeId } })).designation;

  /** Uploads a CSV through HR's Excel import, the same multipart route the Employees page uses. */
  const importCsv = async (csv: string) => {
    const fd = new FormData();
    fd.append("file", new Blob([csv], { type: "text/csv" }), "employees.csv");
    const res = await fetch(`${api.base}/employees/import`, { method: "POST", headers: { Authorization: `Bearer ${token.hr}` }, body: fd });
    return { status: res.status, data: await res.json() };
  };

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const dept = await prisma.department.create({ data: { name: "Engineering" } });
    const person = async (key: string, fullName: string, roles: string[], designation: string | null) => {
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(Object.keys(id).length + 1).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
          joiningDate: toDate("2024-01-01"), departmentId: dept.id, roles: ["EMPLOYEE", ...roles] as never, designation,
        },
      });
      id[key] = e.id;
    };
    // Spellings as they might exist before the list: differing case and stray spaces, plus one nobody else holds.
    await person("hr", "Ayesha Siddiqui", ["HR"], "HR Manager");
    await person("admin", "Usman Tariq", ["ADMIN"], "Admin Officer");
    await person("emp", "Ali Raza", [], "Software Engineer");
    await person("emp2", "Sara Javed", [], " software engineer ");
    await person("legacy", "Omar Farooq", [], "Senior Software Engineer (Contract)");
    api = await startServer();
    for (const key of ["hr", "admin", "emp"]) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  test("the migration's backfill adds one entry per designation in use, merging case and space variants", async () => {
    const sql = fs.readFileSync(new URL("../prisma/migrations/20261203100000_designation_list/migration.sql", import.meta.url), "utf8");
    const insert = sql.slice(sql.indexOf("INSERT INTO"));
    await prisma.$executeRawUnsafe(insert);
    const names = (await prisma.designation.findMany({ orderBy: { name: "asc" } })).map((d) => d.name);
    assert.deepEqual(names, ["Admin Officer", "HR Manager", "Senior Software Engineer (Contract)", "Software Engineer"]);
  });

  test("only HR can read or change the list (not Admin, not an employee)", async () => {
    for (const who of ["admin", "emp"]) {
      assert.equal((await as(who).get("/designations")).status, 403);
      assert.equal((await as(who).post("/designations", { name: "Team Lead" })).status, 403);
    }
    const list = await as("hr").get("/designations");
    assert.equal(list.status, 200);
    const se = list.data.find((d: { name: string }) => d.name === "Software Engineer");
    assert.equal(se.employeeCount, 2, "both spellings are counted");
  });

  test("HR adds a designation; a duplicate in any case is refused; the addition is audited", async () => {
    const created = await as("hr").post("/designations", { name: "  Team Lead " });
    assert.equal(created.status, 201);
    assert.equal(created.data.name, "Team Lead");
    const dup = await as("hr").post("/designations", { name: "team lead" });
    assert.equal(dup.status, 409);
    assert.match(dup.data.message, /already on the list/);
    assert.equal((await as("hr").post("/designations", { name: "X" })).status, 400);
    const [entry] = await audits(created.data.id);
    assert.equal(entry!.action, "CREATE");
  });

  test("renaming updates every employee who holds it (any spelling) in one step, and is audited", async () => {
    const se = await prisma.designation.findUniqueOrThrow({ where: { name: "Software Engineer" } });
    const res = await as("hr").patch(`/designations/${se.id}`, { name: "Software Developer" });
    assert.equal(res.status, 200);
    assert.equal(res.data.employeesUpdated, 2);
    assert.equal(await designationOf(id.emp!), "Software Developer");
    assert.equal(await designationOf(id.emp2!), "Software Developer");
    const last = (await audits(se.id)).at(-1)!;
    assert.deepEqual(last.details, { from: "Software Engineer", to: "Software Developer", employeesUpdated: 2 });
    const clash = await as("hr").patch(`/designations/${se.id}`, { name: "hr manager" });
    assert.equal(clash.status, 409);
  });

  test("Add employee and the employee record accept only active designations, stored in the list's spelling", async () => {
    const unknown = await as("hr").post("/employees", { fullName: "Hina Akram", email: "hina@test.local", joiningDate: "2026-01-05", designation: "Chief Happiness Officer" });
    assert.equal(unknown.status, 400);
    assert.match(unknown.data.message, /"Chief Happiness Officer" is not on the designation list/);
    const created = await as("hr").post("/employees", { fullName: "Hina Akram", email: "hina@test.local", joiningDate: "2026-01-05", designation: "team lead" });
    assert.equal(created.status, 201);
    assert.equal(await designationOf(created.data.id), "Team Lead");
    const cleared = await as("hr").patch(`/employees/${created.data.id}`, { designation: "" });
    assert.equal(cleared.status, 200);
    assert.equal(await designationOf(created.data.id), null, "designation stays optional");
    const bad = await as("hr").patch(`/employees/${id.emp}`, { designation: "Wizard" });
    assert.equal(bad.status, 400);
    assert.equal(await designationOf(id.emp!), "Software Developer", "unchanged after a refused edit");
  });

  test("a deactivated designation is no longer offered, but its holders' records can still be saved unchanged", async () => {
    const legacy = await prisma.designation.findUniqueOrThrow({ where: { name: "Senior Software Engineer (Contract)" } });
    assert.equal((await as("hr").patch(`/designations/${legacy.id}`, { active: false })).status, 200);
    assert.equal((await audits(legacy.id)).at(-1)!.action, "UPDATE");
    const refused = await as("hr").patch(`/employees/${id.emp}`, { designation: "Senior Software Engineer (Contract)" });
    assert.equal(refused.status, 400);
    assert.match(refused.data.message, /no longer in use/);
    // The holder's own record: same designation plus an unrelated change.
    const kept = await as("hr").patch(`/employees/${id.legacy}`, { designation: "Senior Software Engineer (Contract)", phone: "0300-1234567" });
    assert.equal(kept.status, 200);
    assert.equal(await designationOf(id.legacy!), "Senior Software Engineer (Contract)");
  });

  test("a designation someone holds cannot be deleted; an unused one can, and the deletion is audited", async () => {
    const held = await prisma.designation.findUniqueOrThrow({ where: { name: "HR Manager" } });
    const refused = await as("hr").del(`/designations/${held.id}`);
    assert.equal(refused.status, 409);
    assert.match(refused.data.message, /Deactivate it instead/);
    const unused = (await as("hr").post("/designations", { name: "Office Assistant" })).data;
    assert.equal((await as("hr").del(`/designations/${unused.id}`)).status, 200);
    assert.equal(await prisma.designation.findUnique({ where: { id: unused.id } }), null);
    assert.equal((await audits(unused.id)).at(-1)!.action, "DELETE");
  });

  test("the import reports an unknown or inactive designation as an error and never adds it", async () => {
    const before = await prisma.designation.count();
    const res = await importCsv([
      "Full name,Work email,Designation",
      "Kamran Aslam,kamran@test.local,Team Lead",
      "Nadia Khan,nadia@test.local,Growth Hacker",
      "Faisal Iqbal,faisal@test.local,Senior Software Engineer (Contract)",
      "Rida Zahid,rida@test.local,",
    ].join("\n"));
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.created.map((c: { email: string }) => c.email), ["kamran@test.local", "rida@test.local"]);
    assert.deepEqual(res.data.skipped.map((s: { row: number }) => s.row), [3, 4]);
    assert.match(res.data.skipped[0].reason, /Designation "Growth Hacker" is not on the designation list/);
    assert.equal(await prisma.designation.count(), before, "nothing added to the list");
    assert.equal(await prisma.employee.count({ where: { email: { in: ["nadia@test.local", "faisal@test.local"] } } }), 0);
  });

  test("hiring adds a new position title to the list automatically (audited); an existing entry is reused as it is", async () => {
    const name = await ensureDesignation(prisma, " Data Analyst ", id.hr!, { requisitionId: 7, applicationId: 9 });
    assert.equal(name, "Data Analyst");
    const added = await prisma.designation.findUniqueOrThrow({ where: { name: "Data Analyst" } });
    assert.deepEqual((await audits(added.id))[0]!.details, { name: "Data Analyst", addedAutomatically: true, requisitionId: 7, applicationId: 9 });
    // An inactive entry is used with its own spelling and stays inactive (HR's decision stands).
    assert.equal(await ensureDesignation(prisma, "senior software engineer (contract)", id.hr!, { requisitionId: 8 }), "Senior Software Engineer (Contract)");
    assert.equal((await prisma.designation.findUniqueOrThrow({ where: { name: "Senior Software Engineer (Contract)" } })).active, false);
    assert.equal(await prisma.designation.count({ where: { name: { equals: "data analyst", mode: "insensitive" } } }), 1);
  });
});
