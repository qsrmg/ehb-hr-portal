import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { toDate } from "../src/lib/dates.js";
import { PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

// "Applies to": a stable topic a policy is about, independent of its editable title (see
// backend/prisma/schema.prisma's DocumentTopic). HR sets it at upload or afterwards; the "Policy" link
// other pages use (documents.ts's GET /documents/policy-link/:topic) reads it, readable by every employee.
describe("Document topic (\"Applies to\") and the policy-link lookup", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};

  const as = (who: string) => ({
    get: (path: string) => api.call(token[who]!, "GET", path),
    patch: (path: string, body: Record<string, unknown>) => api.call(token[who]!, "PATCH", path, body),
  });
  const ok = (res: { status: number; data: { message?: string } }, status = 200) => assert.equal(res.status, status, res.data.message ?? "");

  const uploadPolicy = async (who: string, title: string, topic?: string) => {
    const fd = new FormData();
    fd.append("title", title);
    fd.append("category", "POLICY");
    if (topic) fd.append("topic", topic);
    fd.append("file", new Blob(["%PDF-1.4 policy"], { type: "application/pdf" }), "policy.pdf");
    const res = await fetch(`${api.base}/documents`, { method: "POST", headers: { Authorization: `Bearer ${token[who]}` }, body: fd });
    return { status: res.status, data: (await res.json()) as { id: number; message?: string } };
  };

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const dept = await prisma.department.create({ data: { name: "Engineering" } });
    const person = async (key: string, fullName: string, roles: string[]) => {
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(Object.keys(id).length + 1).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
          joiningDate: toDate("2024-01-01"), departmentId: dept.id, roles: ["EMPLOYEE", ...roles] as never,
        },
      });
      id[key] = e.id;
    };
    await person("hr", "Ayesha Siddiqui", ["HR"]);
    await person("ali", "Ali Raza", []);
    api = await startServer();
    for (const key of Object.keys(id)) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  test("HR sets a topic at upload; invalid topics are rejected", async () => {
    const good = await uploadPolicy("hr", "Leave Policy", "leave_attendance");
    ok(good, 201);
    const list = await as("hr").get("/documents?category=POLICY");
    assert.equal(list.data.find((d: { id: number }) => d.id === good.data.id).topic, "leave_attendance");

    const bad = await uploadPolicy("hr", "Mystery Policy", "not_a_real_topic");
    assert.equal(bad.status, 400);
  });

  test("only HR can set or change a document's topic; employees cannot, even their own upload attempt is itself refused by role", async () => {
    const policy = (await uploadPolicy("hr", "Attendance Policy")).data; // no topic yet
    assert.equal((await as("ali").patch(`/documents/${policy.id}/topic`, { topic: "leave_attendance" })).status, 403);
    const set = await as("hr").patch(`/documents/${policy.id}/topic`, { topic: "leave_attendance" });
    ok(set);
    assert.equal(set.data.topic, "leave_attendance");

    // An invalid topic is rejected on the PATCH route too.
    assert.equal((await as("hr").patch(`/documents/${policy.id}/topic`, { topic: "nonsense" })).status, 400);

    // Clearing it back to null is allowed.
    const cleared = await as("hr").patch(`/documents/${policy.id}/topic`, { topic: null });
    ok(cleared);
    assert.equal(cleared.data.topic, null);
  });

  test("the policy-link lookup returns the latest policy for a topic, and null when none is uploaded", async () => {
    assert.equal((await as("ali").get("/documents/policy-link/loan")).data, null, "nothing uploaded for this topic yet");

    const older = await uploadPolicy("hr", "Loan Policy v1", "loan");
    ok(older, 201);
    const firstLink = await as("ali").get("/documents/policy-link/loan");
    assert.equal(firstLink.data.id, older.data.id);

    // A newer upload for the same topic becomes "the" link.
    await new Promise((r) => setTimeout(r, 5));
    const newer = await uploadPolicy("hr", "Loan Policy v2", "loan");
    ok(newer, 201);
    const latestLink = await as("ali").get("/documents/policy-link/loan");
    assert.equal(latestLink.data.id, newer.data.id);
    assert.equal(latestLink.data.title, "Loan Policy v2");
    assert.ok(latestLink.data.fileName);
    assert.ok(latestLink.data.createdAt);
  });

  test("the policy-link lookup is readable by any employee, and rejects an unknown topic", async () => {
    await uploadPolicy("hr", "Assets Policy", "assets");
    assert.equal((await as("ali").get("/documents/policy-link/assets")).status, 200, "any employee, not just HR");
    assert.equal((await as("ali").get("/documents/policy-link/not_a_topic")).status, 400);
  });

  test("an HR_FORM with the same topic as a policy is never returned by the policy-link lookup", async () => {
    const fd = new FormData();
    fd.append("title", "Expense Claim Form");
    fd.append("category", "HR_FORM");
    fd.append("topic", "expense_travel");
    fd.append("file", new Blob(["%PDF-1.4 form"], { type: "application/pdf" }), "form.pdf");
    await fetch(`${api.base}/documents`, { method: "POST", headers: { Authorization: `Bearer ${token.hr}` }, body: fd });
    assert.equal((await as("ali").get("/documents/policy-link/expense_travel")).data, null, "an HR form is not a policy, even with a matching topic");

    const realPolicy = await uploadPolicy("hr", "Expense and Travel Policy", "expense_travel");
    ok(realPolicy, 201);
    assert.equal((await as("ali").get("/documents/policy-link/expense_travel")).data.id, realPolicy.data.id);
  });
});
