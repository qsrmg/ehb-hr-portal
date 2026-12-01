import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { toDate, todayYmd } from "../src/lib/dates.js";
import { createExitCase, settlementDraft } from "../src/services/exits.js";
import { PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

describe("loans", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};

  const act = (who: string, requestId: number, action = "approve", body: Record<string, unknown> = {}) =>
    api.call(token[who]!, "POST", `/requests/${requestId}/${action}`, body);
  const detail = async (who: string, requestId: number) => (await api.call(token[who]!, "GET", `/requests/${requestId}`)).data;
  const chain = async (requestId: number) =>
    (await prisma.requestStep.findMany({ where: { requestId }, orderBy: { order: "asc" }, include: { approver: true } })).map((s) => (s.approver ? `${s.label}: ${s.approver.fullName}` : s.label));
  const setSetting = (key: string, value: string) => prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  const request = (who: string, over: Record<string, unknown> = {}) =>
    api.call(token[who]!, "POST", "/requests/loan", { amount: 50000, months: 3, reason: "Medical expense", ...over });

  /** Approves every pending step in order, picking the approver from a {stepLabel: who} map; returns the final status. */
  async function approveAll(requestId: number, approverFor: Record<string, string>, body: Record<string, unknown> = {}) {
    for (let i = 0; i < 4; i++) {
      const d = await detail("hr", requestId);
      if (d.status !== "PENDING") return d.status;
      const pending = d.steps.find((s: { status: string; label: string }) => s.status === "PENDING");
      const label: string = pending.label;
      const who = approverFor[label] ?? approverFor[label.split(" ")[0]!];
      if (!who) throw new Error(`No approver mapped for step "${label}"`);
      const res = await act(who, requestId, "approve", body);
      assert.equal(res.status, 200, JSON.stringify(res.data));
    }
    return (await detail("hr", requestId)).status;
  }

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const dept = async (name: string) => prisma.department.create({ data: { name } });
    const [mgmt, finance, eng] = [await dept("Management"), await dept("Finance"), await dept("Engineering")];
    const person = async (
      key: string, fullName: string, departmentId: number, roles: string[], managerId: number | null,
      extra: { grossSalary?: number; probationEndDate?: Date } = {},
    ) => {
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(Object.keys(id).length + 1).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
          joiningDate: toDate("2024-01-01"), departmentId, managerId, roles: ["EMPLOYEE", ...roles] as never,
          grossSalary: extra.grossSalary, probationEndDate: extra.probationEndDate,
        },
      });
      id[key] = e.id;
    };
    await person("ceo", "Imran Qureshi", mgmt.id, ["MANAGEMENT"], null);
    await person("hr", "Ayesha Siddiqui", mgmt.id, ["HR"], id.ceo!);
    // Sole Finance user: lets one test exercise the self-decision fallback to Management without extra setup.
    await person("bilal", "Bilal Ahmed", finance.id, ["FINANCE", "HOD"], id.ceo!);
    await person("hamza", "Hamza Malik", eng.id, ["LINE_MANAGER", "HOD"], id.ceo!);
    await person("ali", "Ali Raza", eng.id, [], id.hamza!, { grossSalary: 100000 });
    await person("sara", "Sara Javed", eng.id, [], id.hamza!, { probationEndDate: toDate("2099-01-01") }); // still on probation
    await person("nosalary", "No Salary", eng.id, [], id.hamza!); // grossSalary left null
    await prisma.department.update({ where: { id: eng.id }, data: { hodId: id.hamza } });
    await prisma.department.update({ where: { id: finance.id }, data: { hodId: id.bilal } });
    await prisma.department.update({ where: { id: mgmt.id }, data: { hodId: id.ceo } });

    api = await startServer();
    for (const key of Object.keys(id)) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  // Every test below shares the same employees (created once in before()), but each gets a clean slate of
  // loan requests — otherwise an earlier test's approved, still-outstanding loan for "ali" would wrongly
  // block a later test's new request for "ali" (clause 7). Exit cases too: the settlement-draft test opens
  // one directly (bypassing the resignation request flow), which would otherwise block a later resignation.
  beforeEach(async () => {
    await prisma.request.deleteMany({ where: { type: { in: ["LOAN", "RESIGNATION"] } } });
    await prisma.exitCase.deleteMany({});
  });

  describe("eligibility at submit", () => {
    test("an amount above the setting's percentage of monthly salary is refused", async () => {
      const res = await request("ali", { amount: 50001 }); // ali's salary is 100,000; 50% = 50,000
      assert.equal(res.status, 400);
      assert.match(res.data.message, /50%/);
    });

    test("a repayment period outside loan.minMonths-loan.maxMonths is refused", async () => {
      const tooShort = await request("ali", { months: 1 });
      assert.equal(tooShort.status, 400);
      assert.match(tooShort.data.message, /between 2 and 4/);
      const tooLong = await request("ali", { months: 5 });
      assert.equal(tooLong.status, 400);
      assert.match(tooLong.data.message, /between 2 and 4/);
    });

    test("an employee still on probation cannot request a loan", async () => {
      const res = await request("sara");
      assert.equal(res.status, 400);
      assert.match(res.data.message, /confirmed employee/);
    });

    test("a new request is refused while an earlier approved loan has an outstanding balance (clause 7)", async () => {
      const first = await request("ali");
      assert.equal(first.status, 201);
      const status = await approveAll(first.data.id, { "Line Manager": "hamza", Finance: "bilal" });
      assert.equal(status, "APPROVED");

      const second = await request("ali");
      assert.equal(second.status, 400);
      assert.match(second.data.message, /outstanding balance/);
    });
  });

  describe("approval chain", () => {
    test("default chain: Line Manager, then Finance as the final approver", async () => {
      const res = await request("ali", { amount: 20000 });
      assert.equal(res.status, 201);
      // Role-pool steps (Finance, HR, Management) show no name until someone actually acts; only personal
      // steps (Line Manager, HOD) are addressed to a specific person from the start.
      assert.deepEqual(await chain(res.data.id), ["Line Manager: Hamza Malik", "Finance"]);
    });

    test("loan.hrStepEnabled adds an HR step before Finance", async () => {
      await setSetting("loan.hrStepEnabled", "1");
      try {
        const res = await request("ali", { amount: 20000 });
        assert.deepEqual(await chain(res.data.id), ["Line Manager: Hamza Malik", "HR", "Finance"]);
      } finally {
        await setSetting("loan.hrStepEnabled", "0");
      }
    });

    test("loan.lineManagerOnFirstRequestOnly: the Line Manager step is skipped on a later request", async () => {
      await setSetting("loan.lineManagerOnFirstRequestOnly", "1");
      try {
        const first = await request("nosalary", { amount: 10000 });
        assert.deepEqual(await chain(first.data.id), ["Line Manager: Hamza Malik", "Finance"]);
        // Reject it so a second request is allowed, and confirm the chain now skips the Line Manager.
        assert.equal((await act("hamza", first.data.id, "reject", { comment: "Not this time" })).status, 200);
        const second = await request("nosalary", { amount: 10000 });
        assert.deepEqual(await chain(second.data.id), ["Finance"]);
      } finally {
        await setSetting("loan.lineManagerOnFirstRequestOnly", "0");
      }
    });

    test("self-decision guard: Finance cannot approve their own loan; falls back to Management", async () => {
      const res = await request("bilal", { amount: 10000 }); // bilal is the sole Finance user
      assert.equal(res.status, 201);
      assert.deepEqual(await chain(res.data.id), ["Line Manager: Imran Qureshi", "Management (in place of Finance)"]);
      assert.equal((await act("bilal", res.data.id)).status, 403, "bilal cannot act on his own loan's Line Manager step");
      assert.equal((await act("ceo", res.data.id)).status, 200);
      assert.equal((await act("ceo", res.data.id)).status, 200);
      assert.equal((await detail("hr", res.data.id)).status, "APPROVED");
    });
  });

  describe("repayment schedule", () => {
    test("equal monthly instalments, the last takes the remainder (policy example: 50,000 over 3 months)", async () => {
      const res = await request("ali", { amount: 50000, months: 3 });
      await approveAll(res.data.id, { "Line Manager": "hamza", Finance: "bilal" });
      const d = await detail("ali", res.data.id);
      assert.deepEqual(d.loan.instalments.map((i: { amount: number }) => i.amount), [16667, 16667, 16666]);
      assert.equal(d.loan.instalments.reduce((s: number, i: { amount: number }) => s + i.amount, 0), 50000);
    });

    test("Finance may approve a lower amount or a different repayment period (partial approval, clause 8)", async () => {
      const res = await request("ali", { amount: 40000, months: 4 });
      assert.equal((await act("hamza", res.data.id)).status, 200);
      assert.equal((await act("bilal", res.data.id, "approve", { loanAmount: 30000, loanMonths: 2 })).status, 200);
      const d = await detail("ali", res.data.id);
      assert.equal(d.loan.amountApproved, 30000);
      assert.equal(d.loan.monthsApproved, 2);
      assert.deepEqual(d.loan.instalments.map((i: { amount: number }) => i.amount), [15000, 15000]);
    });
  });

  describe("salary basis", () => {
    test("Finance must enter the salary basis when none is on file, and it is checked against the limit", async () => {
      const res = await request("nosalary", { amount: 20000, months: 2 });
      assert.equal((await act("hamza", res.data.id)).status, 200);
      const withoutBasis = await act("bilal", res.data.id);
      assert.equal(withoutBasis.status, 400);
      assert.match(withoutBasis.data.message, /no salary on file/i);

      const tooMuch = await act("bilal", res.data.id, "approve", { salaryBasis: 30000 }); // 20,000 > 50% of 30,000
      assert.equal(tooMuch.status, 400);
      assert.match(tooMuch.data.message, /50%/);

      const ok = await act("bilal", res.data.id, "approve", { salaryBasis: 100000 });
      assert.equal(ok.status, 200);
      const d = await detail("hr", res.data.id);
      assert.equal(d.loan.salaryBasis, 100000);
      assert.equal(d.loan.amountApproved, 20000);
    });
  });

  describe("repayment and recovery", () => {
    test("Finance marks each instalment recovered", async () => {
      const res = await request("ali", { amount: 20000, months: 2 });
      await approveAll(res.data.id, { "Line Manager": "hamza", Finance: "bilal" });
      const before = await detail("ali", res.data.id);
      assert.equal(before.loan.outstandingBalance, 20000);

      assert.equal((await api.call(token.hamza!, "POST", `/loans/${res.data.id}/instalments/1/recover`, {})).status, 403, "the Line Manager is not Finance");
      assert.equal((await api.call(token.ali!, "POST", `/loans/${res.data.id}/instalments/1/recover`, {})).status, 403, "Finance cannot act on their own loan's instalments");
      assert.equal((await api.call(token.bilal!, "POST", `/loans/${res.data.id}/instalments/1/recover`, {})).status, 200);

      const after1 = await detail("ali", res.data.id);
      assert.equal(after1.loan.outstandingBalance, 10000);
      assert.equal(after1.loan.instalments[0].recoveredBy, "Bilal Ahmed");

      await api.call(token.bilal!, "POST", `/loans/${res.data.id}/instalments/2/recover`, {});
      const after2 = await detail("ali", res.data.id);
      assert.equal(after2.loan.outstandingBalance, 0);
    });

    test("early settlement closes the loan", async () => {
      const res = await request("ali", { amount: 30000, months: 3 });
      await approveAll(res.data.id, { "Line Manager": "hamza", Finance: "bilal" });
      assert.equal((await detail("ali", res.data.id)).loan.outstandingBalance, 30000);

      const settled = await api.call(token.bilal!, "POST", `/loans/${res.data.id}/settle-early`, { amount: 29500 });
      assert.equal(settled.status, 200);
      const d = await detail("ali", res.data.id);
      assert.equal(d.loan.outstandingBalance, 0);
      assert.equal(d.loan.settledEarly.amount, 29500);
    });
  });

  describe("misrepresentation (clause 9)", () => {
    test("Finance or HR can withdraw the facility; the outstanding balance remains recoverable", async () => {
      const res = await request("ali", { amount: 20000, months: 2 });
      await approveAll(res.data.id, { "Line Manager": "hamza", Finance: "bilal" });

      const withdrawn = await api.call(token.hr!, "POST", `/loans/${res.data.id}/withdraw-facility`, { note: "Inaccurate information given on the application" });
      assert.equal(withdrawn.status, 200);
      const d = await detail("ali", res.data.id);
      assert.equal(d.loan.facilityWithdrawn.by, "Ayesha Siddiqui");
      assert.equal(d.loan.outstandingBalance, 20000, "withdrawing the facility does not clear what is still owed");
    });
  });

  describe("exit settlement pre-fill (clause 6.2)", () => {
    test("an outstanding loan appears in the final settlement draft, same pattern as an unsettled travel advance", async () => {
      const res = await request("ali", { amount: 20000, months: 2 });
      await approveAll(res.data.id, { "Line Manager": "hamza", Finance: "bilal" });

      const exitCase = await prisma.$transaction((tx) =>
        createExitCase(tx, {
          employeeId: id.ali!, type: "RESIGNATION", reason: "Relocating", startedById: id.hr!,
          noticeGivenOn: toDate(todayYmd()), noticeDays: 60, noticeEndDate: null, lastWorkingDay: toDate(todayYmd()), shortfallDays: 0, shortfallWaived: false,
        }),
      );
      const draft = await settlementDraft(exitCase.id);
      const loanItem = draft.items.find((i) => i.kind === "LOAN_OUTSTANDING");
      assert.ok(loanItem, "expected a LOAN_OUTSTANDING settlement item");
      assert.equal(loanItem!.amount, 20000);
      assert.equal(loanItem!.direction, "DEDUCT");
    });
  });

  describe("privacy", () => {
    test("the Line Manager sees status only; the employee, HR, Finance and Management see amounts", async () => {
      const res = await request("ali", { amount: 15000, months: 2 });

      const asManager = await detail("hamza", res.data.id);
      assert.equal("amountRequested" in asManager.loan, false, "the Line Manager must not see amounts");
      assert.equal(asManager.loan.monthsRequested, 2);

      for (const who of ["ali", "hr", "bilal", "ceo"]) {
        const d = await detail(who, res.data.id);
        assert.equal(d.loan.amountRequested, 15000, `${who} should see the amount`);
      }
    });

    test("HR viewing another employee's loan amounts is audited", async () => {
      const res = await request("ali", { amount: 15000, months: 2 });
      const before = await prisma.auditLog.count({ where: { action: "VIEW_SENSITIVE", entity: "LoanRequest" } });
      await detail("hr", res.data.id);
      const after = await prisma.auditLog.count({ where: { action: "VIEW_SENSITIVE", entity: "LoanRequest" } });
      assert.equal(after, before + 1);
      await detail("ali", res.data.id); // the employee viewing their own loan is not audited
      assert.equal(await prisma.auditLog.count({ where: { action: "VIEW_SENSITIVE", entity: "LoanRequest" } }), before + 1);
    });
  });

  describe("resignation warning", () => {
    test("HR approving a resignation sees a warning about an outstanding loan", async () => {
      const loan = await request("ali", { amount: 15000, months: 2 });
      await approveAll(loan.data.id, { "Line Manager": "hamza", Finance: "bilal" });

      const resignation = await api.call(token.ali!, "POST", "/requests/resignation", { reason: "Relocating", proposedLastDay: "2099-01-01" });
      assert.equal(resignation.status, 201);
      const d = await detail("hr", resignation.data.id);
      assert.match(d.resignation.loanWarning, /outstanding loan/i);
      assert.match(d.resignation.loanWarning, /15,000|15000/);
    });
  });
});
