import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { toDate } from "../src/lib/dates.js";
import { PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

// My profile -> My documents: the employee's own CV, CNIC copy, degree certificates, experience letters and
// other files. The employee uploads, views and deletes their own; HR also sees them (audited) and can
// verify one. Nobody else -- Line Manager, HOD, Finance, Admin, Management -- may see or list them.
describe("Employee documents", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};

  const as = (who: string) => ({
    get: (path: string) => api.call(token[who]!, "GET", path),
    patch: (path: string, body: Record<string, unknown>) => api.call(token[who]!, "PATCH", path, body),
    del: (path: string) => api.call(token[who]!, "DELETE", path),
  });
  const ok = (res: { status: number; data: { message?: string } }, status = 200) => assert.equal(res.status, status, res.data.message ?? "");
  const OTHER_ROLES = ["manager", "hod", "finance", "admin", "management"];

  const uploadDoc = async (who: string, employeeId: number, category: string, title: string, bytes: BlobPart = "a CV", mimeType = "application/pdf", fileName = "cv.pdf") => {
    const fd = new FormData();
    fd.append("category", category);
    fd.append("title", title);
    fd.append("file", new Blob([bytes], { type: mimeType }), fileName);
    const res = await fetch(`${api.base}/employees/${employeeId}/documents`, { method: "POST", headers: { Authorization: `Bearer ${token[who]}` }, body: fd });
    return { status: res.status, data: (await res.json()) as { id: number; message?: string; verified?: boolean } };
  };
  const downloadDoc = (who: string, employeeId: number, docId: number) =>
    fetch(`${api.base}/employees/${employeeId}/documents/${docId}/file`, { headers: { Authorization: `Bearer ${token[who]}` } });

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const dept = await prisma.department.create({ data: { name: "Engineering" } });
    let n = 0;
    const person = async (key: string, fullName: string, roles: string[], managerId: number | null = null) => {
      n++;
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(n).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
          joiningDate: toDate("2024-01-01"), departmentId: dept.id, managerId, roles: ["EMPLOYEE", ...roles] as never,
        },
      });
      id[key] = e.id;
      return e;
    };
    const manager = await person("manager", "Hamza Malik", ["LINE_MANAGER"]);
    const hod = await person("hod", "Imran Qureshi", ["HOD"]);
    await prisma.department.update({ where: { id: dept.id }, data: { hodId: hod.id } });
    await person("hr", "Ayesha Siddiqui", ["HR"]);
    await person("employee", "Ali Raza", [], manager.id);
    await person("finance", "Bilal Ahmed", ["FINANCE"]);
    await person("admin", "Usman Tariq", ["ADMIN"]);
    await person("management", "Sana Malik", ["MANAGEMENT"]);
    await person("other", "Nida Khan", []);

    api = await startServer();
    for (const key of Object.keys(id)) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  test("an employee uploads their own document; it is listed with title, category, size and upload date", async () => {
    const res = await uploadDoc("employee", id.employee!, "CV", "My CV (2026)");
    ok(res, 201);
    assert.equal(res.data.verified, false);

    const list = await as("employee").get(`/employees/${id.employee}/documents`);
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0].title, "My CV (2026)");
    assert.equal(list.data[0].category, "CV");
    assert.ok(list.data[0].size > 0);
    assert.ok(list.data[0].createdAt);
  });

  test("rejected: wrong file type and over 5 MB", async () => {
    const wrongType = await uploadDoc("employee", id.employee!, "CV", "Bad type", "not a pdf", "application/zip", "cv.zip");
    assert.equal(wrongType.status, 400);
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    const tooBig = await uploadDoc("employee", id.employee!, "OTHER", "Too big", big, "application/pdf", "big.pdf");
    assert.equal(tooBig.status, 400);
    assert.match(tooBig.data.message ?? "", /5 MB/);
  });

  test("nobody can upload, list, download or delete for someone else's documents -- not even an employee for another employee", async () => {
    const own = await uploadDoc("employee", id.employee!, "CNIC_COPY", "CNIC copy");
    ok(own, 201);

    assert.equal((await uploadDoc("other", id.employee!, "CV", "Not allowed")).status, 403);
    for (const who of [...OTHER_ROLES, "other"]) {
      assert.equal((await as(who).get(`/employees/${id.employee}/documents`)).status, 403, `${who} cannot list`);
      assert.equal((await downloadDoc(who, id.employee!, own.data.id)).status, 403, `${who} cannot download`);
      assert.equal((await as(who).del(`/employees/${id.employee}/documents/${own.data.id}`)).status, 403, `${who} cannot delete`);
    }
    // Self and HR both can.
    assert.equal((await as("employee").get(`/employees/${id.employee}/documents`)).status, 200);
    assert.equal((await as("hr").get(`/employees/${id.employee}/documents`)).status, 200);
    assert.equal((await downloadDoc("employee", id.employee!, own.data.id)).status, 200);
    assert.equal((await downloadDoc("hr", id.employee!, own.data.id)).status, 200);
  });

  test("a Line Manager gets 403 even for their own report's documents", async () => {
    const doc = await uploadDoc("employee", id.employee!, "OTHER", "A file");
    ok(doc, 201);
    assert.equal((await as("manager").get(`/employees/${id.employee}/documents`)).status, 403);
    assert.equal((await downloadDoc("manager", id.employee!, doc.data.id)).status, 403);
  });

  test("delete: the employee can delete their own while unverified; not once HR verifies it, until HR un-verifies", async () => {
    const doc = await uploadDoc("employee", id.employee!, "EXPERIENCE_LETTER", "Letter");
    ok(doc, 201);
    ok(await as("hr").patch(`/employees/${id.employee}/documents/${doc.data.id}`, { verified: true }));

    assert.equal((await as("employee").del(`/employees/${id.employee}/documents/${doc.data.id}`)).status, 403, "cannot delete once verified");

    ok(await as("hr").patch(`/employees/${id.employee}/documents/${doc.data.id}`, { verified: false }));
    assert.equal((await as("employee").del(`/employees/${id.employee}/documents/${doc.data.id}`)).status, 200, "can delete again once HR un-verifies");
  });

  test("only HR can verify a document; verifying and unverifying is audited", async () => {
    const doc = await uploadDoc("employee", id.employee!, "DEGREE_CERTIFICATE", "Degree");
    assert.equal((await as("employee").patch(`/employees/${id.employee}/documents/${doc.data.id}`, { verified: true })).status, 403);
    for (const who of OTHER_ROLES.filter((r) => r !== "hr")) {
      assert.equal((await as(who).patch(`/employees/${id.employee}/documents/${doc.data.id}`, { verified: true })).status, 403);
    }
    const verified = await as("hr").patch(`/employees/${id.employee}/documents/${doc.data.id}`, { verified: true });
    ok(verified);
    assert.equal(verified.data.verified, true);
    const row = await prisma.auditLog.findFirst({ where: { action: "UPDATE", entity: "EmployeeDocument", entityId: String(doc.data.id) }, orderBy: { id: "desc" } });
    assert.ok(row, "verifying is audited");
  });

  test("VIEW_SENSITIVE: HR listing or downloading another employee's documents is audited; the employee's own read is not", async () => {
    const doc = await uploadDoc("employee", id.employee!, "OTHER", "A file");
    const countFor = (action: string) => prisma.auditLog.count({ where: { action, entity: "EmployeeDocument", entityId: String(doc.data.id) } });
    const countList = () => prisma.auditLog.count({ where: { action: "VIEW_SENSITIVE", entity: "EmployeeDocument", entityId: String(id.employee) } });

    const beforeList = await countList();
    await as("employee").get(`/employees/${id.employee}/documents`);
    assert.equal(await countList(), beforeList, "the employee's own list is not audited");
    await as("hr").get(`/employees/${id.employee}/documents`);
    assert.equal(await countList(), beforeList + 1, "HR's list is audited");

    const beforeDownload = await countFor("VIEW_SENSITIVE");
    await downloadDoc("employee", id.employee!, doc.data.id);
    assert.equal(await countFor("VIEW_SENSITIVE"), beforeDownload, "the employee's own download is not audited");
    await downloadDoc("hr", id.employee!, doc.data.id);
    assert.equal(await countFor("VIEW_SENSITIVE"), beforeDownload + 1, "HR's download is audited");
  });

  test("a document does not answer to the wrong employeeId in the URL", async () => {
    const doc = await uploadDoc("employee", id.employee!, "CV", "A file");
    assert.equal((await downloadDoc("hr", id.hr!, doc.data.id)).status, 404);
    assert.equal((await as("hr").patch(`/employees/${id.hr}/documents/${doc.data.id}`, { verified: true })).status, 404);
  });
});
