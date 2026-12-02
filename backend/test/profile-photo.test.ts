import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { toDate } from "../src/lib/dates.js";
import { PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

// Profile photo: the employee's own (My profile) or set by HR (the employee's admin page). JPG/PNG/WebP,
// max 2 MB, validated by content type and size; served only to authenticated users.
describe("Profile photo", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};

  const upload = async (who: string, employeeId: number, self: boolean, bytes: BlobPart, mimeType: string, fileName = "photo.jpg") => {
    const fd = new FormData();
    fd.append("photo", new Blob([bytes], { type: mimeType }), fileName);
    const path = self ? "/employees/me/photo" : `/employees/${employeeId}/photo`;
    const res = await fetch(`${api.base}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token[who]}` }, body: fd });
    return { status: res.status, data: (await res.json()) as { message?: string; ok?: boolean } };
  };
  const getPhoto = (who: string | null, employeeId: number) =>
    fetch(`${api.base}/employees/${employeeId}/photo`, { headers: who ? { Authorization: `Bearer ${token[who]}` } : {} });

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
    await person("hr", "Ayesha Siddiqui", ["HR"]);
    await person("employee", "Ali Raza", [], manager.id);
    await person("outsider", "Bilal Ahmed", []);

    api = await startServer();
    for (const key of Object.keys(id)) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  test("an employee uploads their own photo; it is then served, with the right content type", async () => {
    const res = await upload("employee", id.employee!, true, "a real-looking jpeg", "image/jpeg");
    assert.equal(res.status, 200, res.data.message ?? "");

    const me = await api.call(token.employee!, "GET", "/employees/me");
    assert.equal(me.data.hasPhoto, true);

    const served = await getPhoto("employee", id.employee!);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get("Content-Type"), "image/jpeg");
  });

  test("rejected: wrong content type, even with a .jpg filename; wrong extension too", async () => {
    const wrongType = await upload("employee", id.employee!, true, "not actually an image", "text/plain", "photo.jpg");
    assert.equal(wrongType.status, 400);
    const wrongExt = await upload("employee", id.employee!, true, "gif bytes", "image/gif", "photo.gif");
    assert.equal(wrongExt.status, 400);
  });

  test("rejected: over 2 MB, with the real limit in the message", async () => {
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    const res = await upload("employee", id.employee!, true, big, "image/jpeg");
    assert.equal(res.status, 400);
    assert.match(res.data.message ?? "", /2 MB/);
  });

  test("HR sets or replaces another employee's photo; the employee cannot set someone else's, nor can a Line Manager", async () => {
    const res = await upload("hr", id.outsider!, false, "hr-set photo", "image/png", "photo.png");
    assert.equal(res.status, 200, res.data.message ?? "");
    const outsiderProfile = await api.call(token.hr!, "GET", `/employees/${id.outsider}`);
    assert.equal(outsiderProfile.data.hasPhoto, true);

    assert.equal((await upload("employee", id.outsider!, false, "x", "image/jpeg")).status, 403, "an employee cannot set someone else's photo");
    assert.equal((await upload("manager", id.employee!, false, "x", "image/jpeg")).status, 403, "a Line Manager cannot set their report's photo either");
  });

  test("served to any authenticated user, but refused without a token", async () => {
    await upload("employee", id.employee!, true, "photo bytes", "image/webp", "photo.webp");
    assert.equal((await getPhoto("outsider", id.employee!)).status, 200, "any signed-in colleague, not just HR or self");
    assert.equal((await getPhoto(null, id.employee!)).status, 401);
  });

  test("an upload is audited", async () => {
    const before = await prisma.auditLog.count({ where: { action: "UPDATE", entity: "Employee", entityId: String(id.employee) } });
    await upload("employee", id.employee!, true, "another photo", "image/jpeg");
    const after = await prisma.auditLog.count({ where: { action: "UPDATE", entity: "Employee", entityId: String(id.employee) } });
    assert.ok(after > before);
  });
});
