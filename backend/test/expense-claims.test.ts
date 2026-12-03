import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { addDays, toDate, todayYmd, ymd } from "../src/lib/dates.js";
import { moveExpenseClaimsOffHodStep } from "../src/modules/expenses.js";
import { PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

type Line = {
  date: string; categoryId: number; description: string; amount: number;
  noReceiptExplanation?: string; allowanceJustification?: string; lateJustification?: string; keepReceiptId?: number;
};

const daysAgo = (n: number) => ymd(addDays(toDate(todayYmd()), -n));

describe("expense claims", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};
  const cat: Record<string, number> = {};

  /** Submits (or resubmits) a claim; `receipts` lists the line indexes that get a receipt file. */
  async function submit(who: string, lines: Line[], receipts: number[] = lines.map((_, i) => i), resubmitId?: number) {
    const fd = new FormData();
    fd.append("purpose", "Client visits in Lahore");
    fd.append("lines", JSON.stringify(lines));
    for (const i of receipts) fd.append(`receipt_${i}`, new Blob(["%PDF-1.4 test receipt"], { type: "application/pdf" }), `receipt-${i}.pdf`);
    const res = await fetch(`${api.base}/requests/${resubmitId ? `${resubmitId}/resubmit` : "expense"}`, {
      method: resubmitId ? "PUT" : "POST",
      headers: { Authorization: `Bearer ${token[who]}` },
      body: fd,
    });
    return { status: res.status, data: (await res.json()) as { id: number; message: string } };
  }

  const line = (over: Partial<Line> = {}): Line => ({ date: daysAgo(2), categoryId: cat.travel!, description: "Taxi to client office", amount: 1200, ...over });
  const detail = async (requestId: number, who = "ali") => (await api.call(token[who]!, "GET", `/requests/${requestId}`)).data;
  const chainOf = async (requestId: number) =>
    (await prisma.requestStep.findMany({ where: { requestId }, orderBy: { order: "asc" }, include: { approver: true } })).map((s) =>
      s.approver ? `${s.label}: ${s.approver.fullName}` : s.label,
    );
  const setSetting = (key: string, value: string) => prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  const approve = (who: string, requestId: number) => api.call(token[who]!, "POST", `/requests/${requestId}/approve`, {});

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const dept = async (name: string) => prisma.department.create({ data: { name } });
    const [mgmt, finance, eng, admin] = [await dept("Management"), await dept("Finance"), await dept("Engineering"), await dept("Administration")];
    const person = async (key: string, fullName: string, departmentId: number, roles: string[], managerId: number | null) => {
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(Object.keys(id).length + 1).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash,
          mustChangePassword: false, joiningDate: toDate("2024-01-01"), departmentId, managerId, roles: ["EMPLOYEE", ...roles] as never,
        },
      });
      id[key] = e.id;
    };
    await person("ceo", "Imran Qureshi", mgmt.id, ["MANAGEMENT"], null);
    await person("fin", "Bilal Ahmed", finance.id, ["FINANCE"], id.ceo!);
    await person("hr", "Ayesha Siddiqui", mgmt.id, ["HR"], id.ceo!);
    await person("hamza", "Hamza Malik", eng.id, ["LINE_MANAGER", "HOD"], id.ceo!);
    await person("zara", "Zara Khan", eng.id, ["LINE_MANAGER"], id.hamza!);
    await person("omar", "Omar Farooq", eng.id, [], id.zara!);
    await person("ali", "Ali Raza", eng.id, [], id.hamza!);
    await person("usman", "Usman Tariq", admin.id, [], id.ceo!);
    await prisma.department.update({ where: { id: eng.id }, data: { hodId: id.hamza } });
    await prisma.department.update({ where: { id: mgmt.id }, data: { hodId: id.ceo } });
    await prisma.department.update({ where: { id: finance.id }, data: { hodId: id.fin } });

    cat.travel = (await prisma.expenseCategory.create({ data: { name: "Local travel", sortOrder: 1 } })).id;
    cat.fuel = (await prisma.expenseCategory.create({ data: { name: "Fuel", allowanceWarning: true, sortOrder: 2 } })).id;
    cat.meals = (await prisma.expenseCategory.create({ data: { name: "Meals & entertainment", sortOrder: 3 } })).id;

    api = await startServer();
    for (const key of Object.keys(id)) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  beforeEach(async () => {
    await prisma.request.deleteMany({ where: { type: "EXPENSE" } });
    await prisma.setting.deleteMany({ where: { key: { startsWith: "expense." } } });
    await prisma.expenseCategory.update({ where: { id: cat.meals! }, data: { monthlyLimit: null, active: true } });
  });

  describe("approval chain", () => {
    test("Line Manager → HR → Finance; the Head of Department is not a step", async () => {
      const { status, data } = await submit("omar", [line()]);
      assert.equal(status, 201, data.message);
      assert.deepEqual(await chainOf(data.id), ["Line Manager: Zara Khan", "HR", "Finance"]);
    });

    test("a line manager who is also the HOD is asked once, as Line Manager", async () => {
      const { data } = await submit("ali", [line()]);
      assert.deepEqual(await chainOf(data.id), ["Line Manager: Hamza Malik", "HR", "Finance"]);
    });

    test("a HOD's own claim goes Management → HR → Finance", async () => {
      const { data } = await submit("hamza", [line()]);
      assert.deepEqual(await chainOf(data.id), ["Management", "HR", "Finance"]);
    });

    test("someone with no manager goes to Management (skipped when they are the only Management user), then HR and Finance", async () => {
      const { data } = await submit("ceo", [line()]);
      assert.deepEqual(await chainOf(data.id), ["HR", "Finance"]);
    });

    test("HR's own claim: with no other HR user the HR step is dropped and it goes on to Finance", async () => {
      const { data } = await submit("hr", [line()]);
      assert.deepEqual(await chainOf(data.id), ["Line Manager: Imran Qureshi", "Finance"]);
      await approve("ceo", data.id);
      assert.equal((await approve("hr", data.id)).status, 403, "never their own claim");
    });

    test("the HR step excludes a line manager who also holds HR; HR acts in order, and the employee sees each step", async () => {
      await prisma.employee.update({ where: { id: id.zara! }, data: { roles: ["EMPLOYEE", "LINE_MANAGER", "HR"] } });
      try {
        const { data } = await submit("omar", [line()]);
        assert.equal((await approve("hr", data.id)).status, 403, "HR cannot skip the Line Manager");
        assert.equal((await approve("zara", data.id)).status, 200);
        assert.equal((await approve("zara", data.id)).status, 403, "the line manager cannot also approve as HR");
        assert.equal((await approve("fin", data.id)).status, 403, "Finance cannot skip HR");
        const waiting = await prisma.notification.findFirst({ where: { employeeId: id.omar, title: { startsWith: "Approved by Line Manager" } } });
        assert.match(waiting!.body, /now waiting for HR/);
        assert.equal((await approve("hr", data.id)).status, 200);
        assert.equal((await detail(data.id, "omar")).currentStepLabel, "Finance");
      } finally {
        await prisma.employee.update({ where: { id: id.zara! }, data: { roles: ["EMPLOYEE", "LINE_MANAGER"] } });
      }
    });

    test("HR rejecting ends the claim with a reason the employee is told", async () => {
      const { data } = await submit("ali", [line()]);
      await approve("hamza", data.id);
      assert.equal((await api.call(token.hr!, "POST", `/requests/${data.id}/reject`, { comment: "Not a business expense" })).status, 200);
      assert.equal((await detail(data.id)).status, "REJECTED");
      const note = await prisma.notification.findFirst({ where: { employeeId: id.ali, title: { startsWith: "Rejected:" } }, orderBy: { id: "desc" } });
      assert.match(note!.body, /rejected by HR\. Reason: Not a business expense/);
      assert.equal((await approve("fin", data.id)).status, 400);
    });

    test("once fully approved, Finance (not the claimant) is told it is ready to pay", async () => {
      await prisma.notification.deleteMany({ where: { title: { startsWith: "Ready to pay" } } });
      const { data } = await submit("ali", [line()]);
      await approve("hamza", data.id);
      await approve("hr", data.id);
      assert.equal(await prisma.notification.count({ where: { title: { startsWith: "Ready to pay" } } }), 0, "not before Finance approves");
      await approve("fin", data.id);
      const notes = await prisma.notification.findMany({ where: { title: { startsWith: "Ready to pay" } } });
      assert.deepEqual(notes.map((n) => n.employeeId), [id.fin]);
      assert.match(notes[0]!.title, new RegExp(`EHB/FIN/CLM/\\d{4}/${String(data.id).padStart(4, "0")}`));
    });

    test("the Management threshold is off by default", async () => {
      const { data } = await submit("omar", [line({ amount: 250_000 })]);
      assert.equal((await chainOf(data.id)).includes("Management"), false);
    });

    test("claims above the threshold get an extra Management step before Finance", async () => {
      await setSetting("expense.managementApprovalAbove", "10000");
      const above = await submit("omar", [line({ amount: 12_000 })]);
      assert.deepEqual(await chainOf(above.data.id), ["Line Manager: Zara Khan", "HR", "Management", "Finance"]);
      const below = await submit("omar", [line({ amount: 9_000, date: daysAgo(3) })]);
      assert.deepEqual(await chainOf(below.data.id), ["Line Manager: Zara Khan", "HR", "Finance"]);
    });

    test("no double Management step when the line manager is already Management", async () => {
      await setSetting("expense.managementApprovalAbove", "10000");
      const { data } = await submit("usman", [line({ amount: 12_000 })]);
      assert.deepEqual(await chainOf(data.id), ["Line Manager: Imran Qureshi", "HR", "Finance"]);
    });

    test("the live check shows who will approve", async () => {
      const res = await api.call(token.omar!, "POST", "/expenses/check", { lines: [{ ...line(), hasReceipt: true }] } as never);
      assert.deepEqual(res.data.approvers, ["Line Manager (Zara Khan)", "HR", "Finance"]);
      assert.equal(res.data.total, 1200);
    });
  });

  describe("claims submitted while the chain still had a Head of Department step", () => {
    type OldStep = { label: string; approverId?: number; finance?: boolean; status: "APPROVED" | "PENDING" | "WAITING"; actedById?: number };
    /** Rewrites a claim's steps to the old Line Manager → HOD → Finance shape, as a claim from before the change. */
    async function oldChain(requestId: number, steps: OldStep[]) {
      await prisma.requestStep.deleteMany({ where: { requestId } });
      await prisma.requestStep.createMany({
        data: steps.map((s, order) => ({
          requestId, order, label: s.label, approverId: s.approverId ?? null, status: s.status,
          actedById: s.actedById ?? null, actedAt: s.actedById ? new Date() : null, pendingSince: s.status === "PENDING" ? new Date() : null,
          ...(s.finance ? { approverRole: "FINANCE" as const, excludePriorApprovers: true, fallbackRole: "MANAGEMENT" as const, fallbackLabel: "Management (in place of Finance)" } : {}),
        })),
      });
      await prisma.request.update({ where: { id: requestId }, data: { currentStep: steps.findIndex((s) => s.status === "PENDING") } });
    }

    test("one waiting at the HOD step moves to HR in place; HR is asked, the HOD can no longer act; running it again changes nothing", async () => {
      const { data } = await submit("omar", [line()]);
      await oldChain(data.id, [
        { label: "Line Manager", approverId: id.zara!, status: "APPROVED", actedById: id.zara! },
        { label: "Head of Department", approverId: id.hamza!, status: "PENDING" },
        { label: "Finance", finance: true, status: "WAITING" },
      ]);
      await prisma.notification.deleteMany({ where: { employeeId: id.hr, title: { startsWith: "Approval needed" } } });

      assert.equal(await moveExpenseClaimsOffHodStep(), 1);
      assert.deepEqual(await chainOf(data.id), ["Line Manager: Zara Khan", "HR", "Finance"]);
      assert.equal((await detail(data.id, "omar")).currentStepLabel, "HR");
      assert.equal(await prisma.notification.count({ where: { employeeId: id.hr, title: { startsWith: "Approval needed" } } }), 1);
      assert.equal((await approve("hamza", data.id)).status, 403);
      assert.equal((await approve("hr", data.id)).status, 200);
      assert.equal((await detail(data.id, "omar")).currentStepLabel, "Finance");
      assert.equal(await moveExpenseClaimsOffHodStep(), 0);
    });

    test("one still at its Line Manager gets HR in place of the HOD for later", async () => {
      const { data } = await submit("omar", [line()]);
      await oldChain(data.id, [
        { label: "Line Manager", approverId: id.zara!, status: "PENDING" },
        { label: "Head of Department", approverId: id.hamza!, status: "WAITING" },
        { label: "Finance", finance: true, status: "WAITING" },
      ]);
      await moveExpenseClaimsOffHodStep();
      assert.deepEqual(await chainOf(data.id), ["Line Manager: Zara Khan", "HR", "Finance"]);
      assert.equal((await approve("zara", data.id)).status, 200);
      assert.equal((await approve("hamza", data.id)).status, 403);
      assert.equal((await approve("hr", data.id)).status, 200);
    });

    test("with no HR user who can take it (HR's own claim), the HOD step is removed and the claim moves on to Finance", async () => {
      const { data } = await submit("hr", [line()]);
      await oldChain(data.id, [
        { label: "Line Manager", approverId: id.ceo!, status: "APPROVED", actedById: id.ceo! },
        { label: "Head of Department", approverId: id.hamza!, status: "PENDING" },
        { label: "Finance", finance: true, status: "WAITING" },
      ]);
      await moveExpenseClaimsOffHodStep();
      assert.deepEqual(await chainOf(data.id), ["Line Manager: Imran Qureshi", "Finance"]);
      assert.equal((await detail(data.id, "hr")).currentStepLabel, "Finance");
      assert.equal((await approve("fin", data.id)).status, 200);
      assert.equal((await detail(data.id, "hr")).status, "APPROVED");
    });
  });

  describe("claim number and list fields", () => {
    test("claim number EHB/FIN/CLM/{year}/{id}, date, description and expense types in the Finance list and the claim", async () => {
      const { data } = await submit("ali", [line(), line({ categoryId: cat.meals!, description: "Client lunch", amount: 900 }), line({ amount: 300, noReceiptExplanation: "Rickshaw" })], [0, 1]);
      const request = await prisma.request.findUniqueOrThrow({ where: { id: data.id } });
      const expected = `EHB/FIN/CLM/${request.createdAt.getUTCFullYear()}/${String(data.id).padStart(4, "0")}`;
      const row = (await api.call(token.fin!, "GET", "/expenses/claims?view=all")).data.find((c: { requestId: number }) => c.requestId === data.id);
      assert.equal(row.claimNumber, expected);
      assert.equal(row.purpose, "Client visits in Lahore");
      assert.deepEqual(row.expenseTypes, ["Local travel", "Meals & entertainment"], "distinct, in line order");
      assert.equal(new Date(row.submittedAt).getTime(), request.createdAt.getTime());
      assert.equal((await detail(data.id)).expense.claimNumber, expected);
    });
  });

  describe("receipts", () => {
    test("required at or above PKR 500", async () => {
      const res = await submit("ali", [line({ amount: 500 })], []);
      assert.equal(res.status, 400);
      assert.match(res.data.message, /Line 1: attach a receipt \(required for PKR 500 and above\)/);
    });

    test("below PKR 500 a written explanation replaces the receipt", async () => {
      const missing = await submit("ali", [line({ amount: 300 })], []);
      assert.match(missing.data.message, /attach a receipt or explain why there is none/);
      const explained = await submit("ali", [line({ amount: 300, noReceiptExplanation: "Rickshaw, no receipt given" })], []);
      assert.equal(explained.status, 201, explained.data.message);
    });

    test("the threshold is a setting", async () => {
      await setSetting("expense.receiptOptionalBelow", "1000");
      const res = await submit("ali", [line({ amount: 800, noReceiptExplanation: "Parking meter" })], []);
      assert.equal(res.status, 201, res.data.message);
    });

    test("receipts are visible to the employee, approvers, Finance and HR, not to other employees", async () => {
      const { data } = await submit("ali", [line()]);
      const receiptId = (await detail(data.id)).expense.lines[0].receipt.id;
      for (const who of ["ali", "hamza", "fin", "hr"]) {
        const res = await fetch(`${api.base}/requests/${data.id}/attachments/${receiptId}`, { headers: { Authorization: `Bearer ${token[who]}` } });
        assert.equal(res.status, 200, who);
      }
      const other = await fetch(`${api.base}/requests/${data.id}/attachments/${receiptId}`, { headers: { Authorization: `Bearer ${token.omar}` } });
      assert.equal(other.status, 403);
    });
  });

  describe("dates and amounts", () => {
    test("an expense more than 10 days old is refused without a late-claim justification; future dates are always refused", async () => {
      assert.match((await submit("ali", [line({ date: daysAgo(11) })])).data.message, /more than 10 days old; explain why it is being claimed late/);
      assert.match((await submit("ali", [line({ date: daysAgo(-1) })])).data.message, /in the future/);
      assert.equal((await submit("ali", [line({ date: daysAgo(10) })])).status, 201, "within the window needs no justification");
    });

    test("a late expense is accepted with a justification, flagged to the Line Manager and to Finance", async () => {
      const res = await submit("ali", [line({ date: daysAgo(20), lateJustification: "Receipt was mailed to me late by the vendor" })]);
      assert.equal(res.status, 201, res.data.message);
      for (const who of ["hamza", "fin"]) {
        const d = await detail(res.data.id, who);
        assert.match(d.expense.lines[0].lateJustification, /Receipt was mailed to me late/);
      }
    });

    test("the 10-day window is a setting", async () => {
      await setSetting("expense.maxAgeDays", "60");
      assert.equal((await submit("ali", [line({ date: daysAgo(45) })])).status, 201);
    });

    test("a claim submitted under a looser window is unaffected when the window is later tightened", async () => {
      await setSetting("expense.maxAgeDays", "30"); // the window at submission time
      const res = await submit("ali", [line({ date: daysAgo(20) })]); // valid then; would need justification under 10
      assert.equal(res.status, 201, res.data.message);
      assert.equal((await detail(res.data.id)).expense.lines[0].lateJustification, null, "no justification was asked for or stored");

      await setSetting("expense.maxAgeDays", "10"); // tightened afterwards, as if this were the policy change
      const unchanged = await detail(res.data.id);
      assert.equal(unchanged.expense.lines[0].lateJustification, null, "the stored line itself is untouched");
      // Approving the already-submitted claim does not re-run the age check against the new, tighter window.
      assert.equal((await approve("hamza", res.data.id)).status, 200);
    });

    test("amounts must be positive with at most 2 decimals", async () => {
      assert.equal((await submit("ali", [line({ amount: 0 })])).status, 400);
      assert.equal((await submit("ali", [line({ amount: 10.555 })])).status, 400);
      assert.equal((await submit("ali", [line({ amount: 10.55 })])).status, 201);
    });
  });

  describe("fuel and mobile allowance", () => {
    test("not blocked, but a justification is required and a warning is shown", async () => {
      const fuel = line({ categoryId: cat.fuel!, description: "Fuel for site visit" });
      assert.match((await submit("ali", [fuel])).data.message, /explain why this Fuel cost is not covered by your salary allowance/);
      const check = await api.call(token.ali!, "POST", "/expenses/check", { lines: [{ ...fuel, hasReceipt: true }] } as never);
      assert.ok(check.data.warnings.some((w: string) => w.includes("you already receive a Fuel allowance")));
      const ok = await submit("ali", [{ ...fuel, allowanceJustification: "Trip to Sheikhupura plant, 120 km" }]);
      assert.equal(ok.status, 201, ok.data.message);
    });
  });

  describe("limits (all off until Finance sets them)", () => {
    test("no limits by default", async () => {
      assert.equal((await submit("ali", [line({ amount: 900_000 })])).status, 201);
    });

    test("per-claim limit", async () => {
      await setSetting("expense.maxPerClaim", "5000");
      const res = await submit("ali", [line({ amount: 3000 }), line({ amount: 2500, date: daysAgo(3) })]);
      assert.match(res.data.message, /PKR 5,500 is above the limit of PKR 5,000 per claim/);
    });

    test("monthly limit counts the employee's other open claims in the same month", async () => {
      await setSetting("expense.maxPerMonth", "8000");
      await setSetting("expense.maxAgeDays", "60");
      const thisMonth = todayYmd();
      assert.equal((await submit("ali", [line({ amount: 5000, date: thisMonth })])).status, 201);
      const over = await submit("ali", [line({ amount: 4000, date: thisMonth, description: "Second taxi" })]);
      assert.match(over.data.message, /PKR 9,000 in total is above the monthly limit of PKR 8,000 \(PKR 5,000 already claimed\)/);
      const lastMonth = ymd(addDays(toDate(`${thisMonth.slice(0, 8)}01`), -1));
      assert.equal((await submit("ali", [line({ amount: 4000, date: lastMonth })])).status, 201, "a different month has its own limit");
    });

    test("per-category monthly limit", async () => {
      await prisma.expenseCategory.update({ where: { id: cat.meals! }, data: { monthlyLimit: 2000 } });
      const meal = (amount: number) => line({ categoryId: cat.meals!, description: "Lunch with client", amount, date: todayYmd() });
      assert.equal((await submit("ali", [meal(1500)])).status, 201);
      assert.match((await submit("ali", [meal(800)])).data.message, /Meals & entertainment totals PKR 2,300, above its monthly limit of PKR 2,000/);
      assert.equal((await submit("ali", [line({ amount: 800, date: todayYmd() })])).status, 201, "other categories are not affected");
    });

    test("rejected and cancelled claims do not count", async () => {
      await setSetting("expense.maxPerMonth", "8000");
      const first = await submit("ali", [line({ amount: 6000, date: todayYmd() })]);
      await api.call(token.ali!, "POST", `/requests/${first.data.id}/cancel`, {});
      assert.equal((await submit("ali", [line({ amount: 6000, date: todayYmd() })])).status, 201);
    });

    test("possible duplicates are a warning, not a block", async () => {
      const first = line({ amount: 1750 });
      await submit("ali", [first]);
      const check = await api.call(token.ali!, "POST", "/expenses/check", { lines: [{ ...first, hasReceipt: true }] } as never);
      assert.ok(check.data.warnings.some((w: string) => /looks like a duplicate of an expense in claim #\d+/.test(w)));
      assert.equal(check.data.errors.length, 0);
      assert.equal((await submit("ali", [first])).status, 201);
    });
  });

  describe("Finance adjusts single lines", () => {
    let claimId: number;
    let lineIds: number[];
    const adjust = (who: string, lineId: number, body: Record<string, unknown>) =>
      api.call(token[who]!, "POST", `/expenses/claims/${claimId}/lines/${lineId}/adjust`, body);

    beforeEach(async () => {
      const res = await submit("ali", [line({ amount: 3000 }), line({ amount: 1000, categoryId: cat.meals!, description: "Team lunch" })]);
      claimId = res.data.id;
      lineIds = (await detail(claimId)).expense.lines.map((l: { id: number }) => l.id);
    });

    test("not before the claim reaches Finance, and never by the line manager or HR", async () => {
      assert.equal((await adjust("fin", lineIds[0]!, { action: "REDUCE", amount: 2000, reason: "Too high" })).status, 403);
      assert.equal((await adjust("hamza", lineIds[0]!, { action: "REDUCE", amount: 2000, reason: "Too high" })).status, 403);
      await approve("hamza", claimId);
      assert.equal((await adjust("fin", lineIds[0]!, { action: "REDUCE", amount: 2000, reason: "Too high" })).status, 403, "still with HR");
      assert.equal((await adjust("hr", lineIds[0]!, { action: "REDUCE", amount: 2000, reason: "Too high" })).status, 403);
      await approve("hr", claimId);
      assert.equal((await adjust("hamza", lineIds[0]!, { action: "REJECT", reason: "Not allowed" })).status, 403);
      assert.equal((await adjust("ali", lineIds[0]!, { action: "REJECT", reason: "Not allowed" })).status, 403);
    });

    test("reduce and reject need a reason; the employee is notified; the approved total follows", async () => {
      await approve("hamza", claimId);
      await approve("hr", claimId);
      assert.equal((await adjust("fin", lineIds[0]!, { action: "REDUCE", amount: 2500 })).status, 400, "reason required");
      assert.equal((await adjust("fin", lineIds[0]!, { action: "REDUCE", amount: 3000, reason: "x" })).status, 400);
      assert.equal((await adjust("fin", lineIds[0]!, { action: "REDUCE", amount: 3500, reason: "More than claimed" })).status, 400);

      const reduced = await adjust("fin", lineIds[0]!, { action: "REDUCE", amount: 2500, reason: "Uber rate is PKR 2,500 for this route" });
      assert.equal(reduced.data.totalApproved, 3500);
      const rejected = await adjust("fin", lineIds[1]!, { action: "REJECT", reason: "Team lunches are not reimbursed" });
      assert.equal(rejected.data.totalApproved, 2500);

      const notes = await prisma.notification.findMany({ where: { employeeId: id.ali, title: { startsWith: "Finance changed your claim" } } });
      assert.equal(notes.length, 2);
      assert.match(notes.map((n) => n.body).join("\n"), /PKR 3,000 reduced to PKR 2,500\. Reason: Uber rate/);
      assert.match(notes.map((n) => n.body).join("\n"), /PKR 1,000 rejected\. Reason: Team lunches/);

      assert.equal((await approve("fin", claimId)).status, 200);
      const d = await detail(claimId);
      assert.equal(d.status, "APPROVED");
      assert.equal(d.expense.totalClaimed, 4000);
      assert.equal(d.expense.totalApproved, 2500);
      assert.deepEqual(d.expense.lines.map((l: { status: string }) => l.status), ["REDUCED", "REJECTED"]);
      assert.ok(d.history.some((h: { action: string }) => h.action === "LINE_REDUCE"));
    });

    test("a change can be undone before approving", async () => {
      await approve("hamza", claimId);
      await approve("hr", claimId);
      await adjust("fin", lineIds[1]!, { action: "REJECT", reason: "Not allowed" });
      const reset = await adjust("fin", lineIds[1]!, { action: "RESET" });
      assert.equal(reset.data.totalApproved, 4000);
    });

    test("a claim with every line rejected cannot be approved, only rejected", async () => {
      await approve("hamza", claimId);
      await approve("hr", claimId);
      for (const l of lineIds) await adjust("fin", l, { action: "REJECT", reason: "Outside policy" });
      const res = await approve("fin", claimId);
      assert.equal(res.status, 400);
      assert.match(res.data.message, /Reject the claim instead/);
      assert.equal((await api.call(token.fin!, "POST", `/requests/${claimId}/reject`, { comment: "Outside policy" })).status, 200);
    });

    test("the line manager can return the whole claim; resubmitting can keep the receipts", async () => {
      assert.equal((await api.call(token.hamza!, "POST", `/requests/${claimId}/return`, { comment: "Add the client name" })).status, 200);
      const before = (await detail(claimId)).expense.lines;
      const res = await submit(
        "ali",
        before.map((l: { date: string; description: string; amount: number; receipt: { id: number } }, i: number) => ({
          date: l.date, categoryId: i === 0 ? cat.travel! : cat.meals!, description: `${l.description} (Acme Ltd)`, amount: l.amount, keepReceiptId: l.receipt.id,
        })),
        [],
        claimId,
      );
      assert.equal(res.status, 200, res.data.message);
      const after = (await detail(claimId)).expense.lines;
      assert.deepEqual(after.map((l: { receipt: { id: number } }) => l.receipt.id), before.map((l: { receipt: { id: number } }) => l.receipt.id));
      assert.equal((await detail(claimId)).status, "PENDING");
    });

    test("a receipt from another claim cannot be reused", async () => {
      const other = await submit("ali", [line({ amount: 700, date: daysAgo(4) })]);
      const foreign = (await detail(other.data.id)).expense.lines[0].receipt.id;
      await api.call(token.hamza!, "POST", `/requests/${claimId}/return`, { comment: "Fix" });
      const res = await submit("ali", [line({ keepReceiptId: foreign })], [], claimId);
      assert.equal(res.status, 400);
    });
  });

  describe("paid step", () => {
    let claimId: number;
    const pay = (who: string, body: Record<string, unknown>) => api.call(token[who]!, "POST", `/expenses/claims/${claimId}/paid`, body);
    const valid = () => ({ paidOn: todayYmd(), method: "BANK_TRANSFER", reference: "IBFT-20261104-7781" });

    beforeEach(async () => {
      claimId = (await submit("ali", [line({ amount: 2200 })])).data.id;
      // Off by default here so these tests can pay on today's date regardless of which day that is;
      // the payout-dates restriction itself is covered by its own tests below.
      await setSetting("expense.payoutDates", "");
    });

    test("only after approval, only by Finance, with date, method and reference", async () => {
      assert.equal((await pay("fin", valid())).status, 400, "not approved yet");
      await approve("hamza", claimId);
      await approve("hr", claimId);
      await approve("fin", claimId);
      assert.equal((await pay("ali", valid())).status, 403);
      assert.equal((await pay("hamza", valid())).status, 403);
      assert.equal((await pay("fin", { ...valid(), method: "CASH" })).status, 400);
      assert.equal((await pay("fin", { ...valid(), reference: "" })).status, 400);
      assert.equal((await pay("fin", { ...valid(), paidOn: daysAgo(-2) })).status, 400, "future date");

      assert.equal((await pay("fin", { ...valid(), method: "WITH_SALARY", reference: "Payroll Nov 2026" })).status, 200);
      const d = await detail(claimId);
      assert.deepEqual({ ...d.expense.paid, paidAt: undefined }, { paidOn: todayYmd(), method: "WITH_SALARY", reference: "Payroll Nov 2026", paidBy: "Bilal Ahmed", paidAt: undefined });
      assert.equal(d.canMarkPaid, false);
      assert.ok(d.history.some((h: { action: string }) => h.action === "PAID"));
      const note = await prisma.notification.findFirst({ where: { employeeId: id.ali, title: { startsWith: "Paid:" } } });
      assert.match(note!.body, /PKR 2,200 paid by with salary on/);

      assert.equal((await pay("fin", valid())).status, 400, "already paid");
    });

    test("Finance sees approved claims waiting for payment, then under paid; the employee's own list says Paid", async () => {
      await approve("hamza", claimId);
      await approve("hr", claimId);
      await approve("fin", claimId);
      const toPay = await api.call(token.fin!, "GET", "/expenses/claims?view=to-pay");
      assert.deepEqual(toPay.data.map((c: { requestId: number }) => c.requestId), [claimId]);
      const mine = async () => (await api.call(token.ali!, "GET", "/requests/mine")).data.find((r: { id: number }) => r.id === claimId);
      assert.equal((await mine()).paid, false, "approved, not yet paid");
      await pay("fin", valid());
      assert.equal((await mine()).paid, true);
      assert.equal((await mine()).status, "APPROVED");
      assert.equal((await api.call(token.fin!, "GET", "/expenses/claims?view=to-pay")).data.length, 0);
      assert.equal((await api.call(token.fin!, "GET", "/expenses/claims?view=paid")).data[0].paid.reference, "IBFT-20261104-7781");
      assert.equal((await api.call(token.ali!, "GET", "/expenses/claims")).status, 403);
    });

    test("reimbursement is only paid on a configured payout date (Expense Claim and Reimbursement Policy §8)", async () => {
      await approve("hamza", claimId);
      await approve("hr", claimId);
      await approve("fin", claimId);
      await setSetting("expense.payoutDates", "15,30");

      let d = toDate(todayYmd());
      while (![15, 30].includes(d.getUTCDate())) d = addDays(d, -1);
      const onPayoutDate = ymd(d);
      let e = toDate(todayYmd());
      while ([15, 30].includes(e.getUTCDate())) e = addDays(e, -1);
      const notPayoutDate = ymd(e);

      const bad = await pay("fin", { ...valid(), paidOn: notPayoutDate });
      assert.equal(bad.status, 400);
      assert.match(bad.data.message, /only.*15, 30/);
      assert.equal((await pay("fin", { ...valid(), paidOn: onPayoutDate })).status, 200);
    });

    test("an empty payout-dates setting allows any date", async () => {
      await approve("hamza", claimId);
      await approve("hr", claimId);
      await approve("fin", claimId);
      await setSetting("expense.payoutDates", "");
      assert.equal((await pay("fin", valid())).status, 200, "today's date, whatever day it is");
    });
  });

  describe("settings and categories (HR / Finance)", () => {
    test("Finance can set the expense limits, including empty = off, but not other settings", async () => {
      assert.equal((await api.call(token.fin!, "PUT", "/settings", { "expense.maxPerClaim": "25000" })).status, 200);
      assert.equal((await api.call(token.fin!, "PUT", "/settings", { "expense.maxPerClaim": "" })).status, 200);
      assert.equal((await api.call(token.fin!, "PUT", "/settings", { "expense.maxAgeDays": "" })).status, 400, "not optional");
      assert.equal((await api.call(token.fin!, "PUT", "/settings", { "expense.payoutDates": "" })).status, 200, "optional, empty = no restriction");
      assert.equal((await api.call(token.fin!, "PUT", "/settings", { "expense.payoutDates": "5,20" })).status, 200);
      assert.equal((await api.call(token.fin!, "PUT", "/settings", { "expense.payoutDates": "15,45" })).status, 400, "45 is not a day of the month");
      assert.equal((await api.call(token.fin!, "PUT", "/settings", { "expense.payoutDates": "fifteenth" })).status, 400);
      await setSetting("expense.payoutDates", "");
      assert.equal((await api.call(token.fin!, "PUT", "/settings", { "attendance.lateAfter": "09:30" })).status, 403);
      assert.equal((await api.call(token.ali!, "PUT", "/settings", { "expense.maxPerClaim": "1" })).status, 403);
      const visible = (await api.call(token.fin!, "GET", "/settings")).data.map((s: { key: string }) => s.key);
      assert.ok(visible.every((k: string) => k.startsWith("expense.") || k.startsWith("travel.") || k.startsWith("training.")), "Finance sees expense, travel and training settings only");
      assert.ok(visible.includes("travel.perDiemRate"));
    });

    test("HR and Finance edit categories with an optional accounting code; employees cannot", async () => {
      const created = await api.call(token.fin!, "POST", "/expenses/categories", { name: "Parking", accountingCode: "6105" });
      assert.equal(created.status, 201);
      assert.equal(created.data.accountingCode, "6105");
      assert.equal((await api.call(token.hr!, "PUT", `/expenses/categories/${created.data.id}`, { monthlyLimit: 3000 })).data.monthlyLimit, 3000);
      assert.equal((await api.call(token.fin!, "POST", "/expenses/categories", { name: "Parking" })).status, 409);
      assert.equal((await api.call(token.ali!, "POST", "/expenses/categories", { name: "Snacks" })).status, 403);
      await prisma.expenseCategory.delete({ where: { id: created.data.id } });
    });

    test("an inactive category is hidden from employees and cannot be used", async () => {
      await api.call(token.fin!, "PUT", `/expenses/categories/${cat.meals}`, { active: false });
      const list = (await api.call(token.ali!, "GET", "/expenses/categories")).data.map((c: { id: number }) => c.id);
      assert.equal(list.includes(cat.meals), false);
      assert.match((await submit("ali", [line({ categoryId: cat.meals! })])).data.message, /choose a category/);
    });
  });
});
