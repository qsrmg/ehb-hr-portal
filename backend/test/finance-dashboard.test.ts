import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { MONTHS, toDate, todayYmd } from "../src/lib/dates.js";
import { PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

describe("Finance dashboard", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const token: Record<string, string> = {};
  const id: Record<string, number> = {};
  const dept: Record<string, number> = {};

  const get = (who: string) => api.call(token[who]!, "GET", "/finance/dashboard");

  /** A bare request sitting at Finance's role-pool step — enough to exercise the pending-count grouping; no
   * child model (LoanRequest/ExpenseClaim/...) is needed since the dashboard counts these from RequestStep alone. */
  const financeStepRequest = async (type: "LOAN" | "EXPENSE" | "TRAVEL" | "MANPOWER" | "TRAINING", employeeId: number, pendingSince: Date) => {
    const r = await prisma.request.create({ data: { type, employeeId, status: "PENDING", currentStep: 0, title: `${type} request` } });
    await prisma.requestStep.create({ data: { requestId: r.id, order: 0, label: "Finance", approverRole: "FINANCE", status: "PENDING", pendingSince } });
    return r;
  };

  before(async () => {
    await resetDatabase();
    useMemoryTransport();
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    for (const name of ["Management", "Finance", "Engineering"]) dept[name] = (await prisma.department.create({ data: { name } })).id;
    const person = async (key: string, fullName: string, d: string, roles: string[], managerId: number | null, extra: Record<string, unknown> = {}) => {
      const e = await prisma.employee.create({
        data: {
          code: `EHB-2024-${String(Object.keys(id).length + 1).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
          joiningDate: toDate("2024-01-01"), departmentId: dept[d], managerId, roles: ["EMPLOYEE", ...roles] as never, ...extra,
        },
      });
      id[key] = e.id;
    };
    await person("ceo", "Imran Qureshi", "Management", ["MANAGEMENT"], null);
    await person("hr", "Ayesha Siddiqui", "Management", ["HR"], id.ceo!);
    await person("fin", "Bilal Ahmed", "Finance", ["FINANCE", "HOD"], id.ceo!);
    await person("hamza", "Hamza Malik", "Engineering", ["LINE_MANAGER", "HOD"], id.ceo!);
    await person("ali", "Ali Raza", "Engineering", [], id.hamza!);
    await person("bob", "Bob Iqbal", "Engineering", [], id.hamza!);
    await person("outsider", "Omar Sheikh", "Engineering", [], id.hamza!);
    await prisma.department.update({ where: { id: dept.Finance }, data: { hodId: id.fin } });
    api = await startServer();
    for (const key of Object.keys(id)) token[key] = await api.login(`${key}@test.local`);
  });

  after(async () => {
    await api.close();
  });

  beforeEach(async () => {
    await prisma.request.deleteMany({});
    await prisma.exitCase.deleteMany({});
    // Payslip must go first: PayrollUpload's FK from Payslip is ON DELETE RESTRICT (PayslipRevision then
    // cascades from Payslip).
    await prisma.payslip.deleteMany({});
    await prisma.payrollUpload.deleteMany({});
  });

  test("only Finance, HR and Management can open it", async () => {
    assert.equal((await get("fin")).status, 200);
    assert.equal((await get("hr")).status, 200);
    assert.equal((await get("ceo")).status, 200);
    assert.equal((await get("hamza")).status, 403);
    assert.equal((await get("outsider")).status, 403);
  });

  test("outstanding loans, to-pay expense claims and unsettled travel advances are summed from the approved, unpaid ones", async () => {
    const loanRequest = await prisma.request.create({ data: { type: "LOAN", employeeId: id.ali!, status: "APPROVED", currentStep: 1, title: "Loan request" } });
    await prisma.loanRequest.create({
      data: {
        requestId: loanRequest.id, amountRequested: 30000, monthsRequested: 3, reason: "Medical expense", amountApproved: 30000, monthsApproved: 3,
        instalments: { create: [{ order: 1, amount: 10000 }, { order: 2, amount: 10000 }, { order: 3, amount: 10000, recoveredAt: new Date() }] },
      },
    });

    const expenseRequest = await prisma.request.create({ data: { type: "EXPENSE", employeeId: id.ali!, status: "APPROVED", currentStep: 1, title: "Expense claim" } });
    await prisma.expenseClaim.create({
      data: { requestId: expenseRequest.id, purpose: "Client visit", totalClaimed: 5000, lines: { create: [{ order: 1, date: toDate(todayYmd()), description: "Fuel", amount: 5000 }] } },
    });

    const travelRequest = await prisma.request.create({ data: { type: "TRAVEL", employeeId: id.ali!, status: "APPROVED", currentStep: 1, title: "Travel request" } });
    await prisma.travelRequest.create({
      data: {
        requestId: travelRequest.id, purpose: "Site visit", origin: "Lahore", destination: "Karachi", departDate: toDate(todayYmd()), returnDate: toDate(todayYmd()),
        mode: "AIR", estimatedTotal: 8000, advanceRequested: 8000,
      },
    });

    const d = (await get("fin")).data;
    assert.equal(d.loans.outstandingTotal, 20000, "only the two un-recovered instalments");
    assert.equal(d.loans.outstandingCount, 1);
    assert.equal(d.expenses.toPayTotal, 5000);
    assert.equal(d.expenses.toPayCount, 1);
    assert.equal(d.travel.unsettledAdvanceTotal, 8000);
    assert.equal(d.travel.unsettledAdvanceCount, 1);
  });

  test("requests pending at Finance's role-pool step are counted per type, and listed as needing action", async () => {
    await financeStepRequest("LOAN", id.ali!, new Date("2026-01-01"));
    await financeStepRequest("EXPENSE", id.bob!, new Date("2026-01-02"));
    await financeStepRequest("TRAVEL", id.ali!, new Date("2026-01-03"));
    await financeStepRequest("MANPOWER", id.hamza!, new Date("2026-01-04"));
    await financeStepRequest("TRAINING", id.bob!, new Date("2026-01-05"));

    const d = (await get("hr")).data;
    assert.equal(d.loans.pendingApprovalCount, 1);
    assert.equal(d.expenses.pendingApprovalCount, 1);
    assert.equal(d.travel.pendingApprovalCount, 1);
    assert.equal(d.hiring.pendingBudgetConfirmationCount, 1);
    assert.equal(d.training.pendingApprovalCount, 1);
    assert.equal(d.needsAction.length, 5);
    assert.deepEqual(d.needsAction.map((a: { type: string }) => a.type), ["LOAN", "EXPENSE", "TRAVEL", "MANPOWER", "TRAINING"], "oldest pending first");
    assert.equal(d.needsAction[0].employee, "Ali Raza");
    assert.equal(d.needsAction[0].typeLabel, "Loan / Salary Advance");
  });

  test("a step that fell back to Management no longer counts as pending at Finance", async () => {
    const r = await prisma.request.create({ data: { type: "LOAN", employeeId: id.ali!, status: "PENDING", currentStep: 0, title: "Loan request" } });
    await prisma.requestStep.create({ data: { requestId: r.id, order: 0, label: "Management (in place of Finance)", approverRole: "MANAGEMENT", status: "PENDING", pendingSince: new Date() } });
    assert.equal((await get("hr")).data.loans.pendingApprovalCount, 0);
  });

  test("exit cases waiting on Finance's clearance card are counted", async () => {
    await prisma.exitCase.create({
      data: {
        employeeId: id.bob!, type: "RESIGNATION", reason: "Leaving", noticeGivenOn: toDate(todayYmd()), lastWorkingDay: toDate(todayYmd()), startedById: id.hr!,
        clearances: { create: [{ area: "IT_ADMIN", status: "PENDING" }, { area: "LINE_MANAGER", status: "PENDING" }, { area: "HR", status: "PENDING" }, { area: "FINANCE", status: "WAITING" }] },
      },
    });
    assert.equal((await get("fin")).data.exits.pendingClearanceCount, 1);
  });

  describe("payroll section", () => {
    const [curYear, curMonth] = todayYmd().split("-").map(Number) as [number, number];
    const ALL_EMPLOYEES = ["ceo", "hr", "fin", "hamza", "ali", "bob", "outsider"];

    const upload = (year: number, month: number, uploadedById: number, rowsImported: number, unmatched: string[] = []) =>
      prisma.payrollUpload.create({ data: { year, month, fileName: `payroll-${year}-${String(month).padStart(2, "0")}.xlsx`, uploadedById, rowsImported, unmatched } });

    const payslip = (uploadId: number, employeeId: number, year: number, month: number, gross = 50000, netPay = 45000) =>
      prisma.payslip.create({ data: { uploadId, employeeId, year, month, gross, netPay } });

    /** Every before/after figure is 0: these tests only check what the dashboard surfaces (never an amount). */
    const revision = (payslipId: number, correctedById: number, createdAt: Date) =>
      prisma.payslipRevision.create({
        data: {
          payslipId, correctedById, createdAt, reason: "Corrected basic pay",
          basicBefore: 0, basicAfter: 0, houseRentBefore: 0, houseRentAfter: 0, medicalBefore: 0, medicalAfter: 0,
          conveyanceBefore: 0, conveyanceAfter: 0, fuelBefore: 0, fuelAfter: 0, mobileBefore: 0, mobileAfter: 0,
          grossBefore: 0, grossAfter: 0, incomeTaxBefore: 0, incomeTaxAfter: 0, eobiBefore: 0, eobiAfter: 0,
          providentFundBefore: 0, providentFundAfter: 0, totalDeductionsBefore: 0, totalDeductionsAfter: 0, netPayBefore: 0, netPayAfter: 0,
        },
      });

    test("no payroll uploaded for this month: the empty state", async () => {
      const d = (await get("fin")).data;
      assert.equal(d.payroll.thisMonth.uploaded, false);
      assert.equal(d.payroll.thisMonth.year, curYear);
      assert.equal(d.payroll.thisMonth.month, curMonth);
      assert.equal(d.payroll.thisMonth.uploadedBy, null);
      assert.equal(d.payroll.thisMonth.employeesCount, 0);
      assert.equal(d.payroll.payslips.published, 0);
      assert.equal(d.payroll.payslips.pending, ALL_EMPLOYEES.length);
      assert.equal(d.payroll.totals, null, "nothing uploaded to sum");
      assert.deepEqual(d.payroll.history.find((h: { year: number; month: number }) => h.year === curYear && h.month === curMonth), {
        year: curYear, month: curMonth, monthName: MONTHS[curMonth - 1], uploaded: false, employeesCount: 0,
      });
    });

    test("this month's upload: who, when, how many, how many skipped, and who still has no pay slip", async () => {
      const u = await upload(curYear, curMonth, id.fin!, 2, ["EHB-9999", "nobody@test.local"]);
      await payslip(u.id, id.ali!, curYear, curMonth);
      await payslip(u.id, id.bob!, curYear, curMonth);

      const d = (await get("hr")).data;
      assert.equal(d.payroll.thisMonth.uploaded, true);
      assert.equal(d.payroll.thisMonth.uploadedBy, "Bilal Ahmed");
      assert.ok(d.payroll.thisMonth.uploadedAt);
      assert.equal(d.payroll.thisMonth.employeesCount, 2);
      assert.equal(d.payroll.thisMonth.skippedCount, 2);

      assert.equal(d.payroll.payslips.published, 2);
      assert.equal(d.payroll.payslips.pending, ALL_EMPLOYEES.length - 2);
      assert.ok(!d.payroll.payslips.missing.some((e: { fullName: string }) => e.fullName === "Ali Raza"));
      assert.ok(d.payroll.payslips.missing.some((e: { fullName: string }) => e.fullName === "Bilal Ahmed"), "has a pay slip's employee, but Finance itself has none yet");
      assert.deepEqual(Object.keys(d.payroll.payslips.missing[0]).sort(), ["fullName", "id"], "names (and id for linking) only, never an amount");
    });

    test("recent corrections: who, when and by whom, never the reason or an amount", async () => {
      const u = await upload(curYear, curMonth, id.fin!, 1);
      const slip = await payslip(u.id, id.ali!, curYear, curMonth);
      await revision(slip.id, id.hr!, new Date());
      await revision(slip.id, id.hr!, new Date(Date.now() - 31 * 86_400_000)); // outside the 30-day window

      const d = (await get("fin")).data;
      assert.equal(d.payroll.corrections.length, 1);
      const c = d.payroll.corrections[0];
      assert.equal(c.employee, "Ali Raza");
      assert.equal(c.correctedBy, "Ayesha Siddiqui");
      assert.equal(c.year, curYear);
      assert.equal(c.month, curMonth);
      assert.ok(c.date);
      assert.deepEqual(Object.keys(c).sort(), ["correctedBy", "date", "employee", "id", "month", "monthName", "year"], "no reason, no before/after amount");
    });

    test("upload history for the last 6 months", async () => {
      await upload(curYear, curMonth, id.fin!, 5);
      const d = (await get("fin")).data;
      assert.equal(d.payroll.history.length, 6);
      const thisOne = d.payroll.history.find((h: { year: number; month: number }) => h.year === curYear && h.month === curMonth);
      assert.deepEqual(thisOne, { year: curYear, month: curMonth, monthName: MONTHS[curMonth - 1], uploaded: true, employeesCount: 5 });
      assert.ok(d.payroll.history.some((h: { uploaded: boolean }) => !h.uploaded), "an earlier, never-uploaded month is in the same list");
    });

    test("the monthly total is summed from the stored gross/net columns, shown to Finance and Management only", async () => {
      const u = await upload(curYear, curMonth, id.fin!, 2);
      await payslip(u.id, id.ali!, curYear, curMonth, 50000, 45000);
      await payslip(u.id, id.bob!, curYear, curMonth, 30000, 27000);

      assert.deepEqual((await get("fin")).data.payroll.totals, { grossTotal: 80000, netTotal: 72000 });
      assert.deepEqual((await get("ceo")).data.payroll.totals, { grossTotal: 80000, netTotal: 72000 });
      assert.equal("totals" in (await get("hr")).data.payroll, false, "HR does not get this figure at all, not even null");
    });

    describe("payroll by month", () => {
      const [py, pm] = curMonth === 1 ? [curYear - 1, 12] : [curYear, curMonth - 1];
      const month = (who: string, query = `?year=${py}&month=${pm}`) => api.call(token[who]!, "GET", `/finance/payroll${query}`);
      const slip = (uploadId: number, employeeId: number, year: number, month: number, gross: number, totalDeductions: number) =>
        prisma.payslip.create({ data: { uploadId, employeeId, year, month, gross, totalDeductions, netPay: gross - totalDeductions } });

      beforeEach(async () => {
        const prev = await upload(py, pm, id.fin!, 3);
        await slip(prev.id, id.ali!, py, pm, 50000, 5000);
        await slip(prev.id, id.bob!, py, pm, 30000, 3000);
        await slip(prev.id, id.hr!, py, pm, 40000, 4000);
        const cur = await upload(curYear, curMonth, id.fin!, 1);
        await slip(cur.id, id.ali!, curYear, curMonth, 99000, 9000);
        await prisma.auditLog.deleteMany({ where: { entity: "PayrollSummary" } });
      });

      test("Finance, HR and Management only; a Line Manager or an employee gets 403; a bad month is refused", async () => {
        for (const who of ["fin", "hr", "ceo"]) assert.equal((await month(who)).status, 200, who);
        assert.equal((await month("hamza")).status, 403);
        assert.equal((await month("ali")).status, 403);
        assert.equal((await month("fin", "?year=2026&month=13")).status, 400);
      });

      test("Finance and Management: the chosen month's gross, deductions and net, issued vs missing, and per department; the view is audited", async () => {
        const d = (await month("fin")).data;
        assert.equal(d.month, pm);
        assert.deepEqual(d.totals, { gross: 120000, deductions: 12000, net: 108000 }, "the chosen month only, not this month's upload");
        assert.deepEqual(d.payslips, { issued: 3, missing: ALL_EMPLOYEES.length - 3 });
        assert.deepEqual(d.departments, [
          { department: "Engineering", issued: 2, missing: 2, gross: 80000, deductions: 8000, net: 72000 },
          { department: "Finance", issued: 0, missing: 1, gross: 0, deductions: 0, net: 0 },
          { department: "Management", issued: 1, missing: 1, gross: 40000, deductions: 4000, net: 36000 },
        ]);
        assert.deepEqual(d.months.map((m: { year: number; month: number }) => [m.year, m.month]), [[curYear, curMonth], [py, pm]], "uploaded months, newest first");
        assert.deepEqual((await month("ceo")).data.totals, d.totals);
        const audits = await prisma.auditLog.findMany({ where: { entity: "PayrollSummary", action: "VIEW_SENSITIVE" } });
        assert.deepEqual(audits.map((a) => a.actorId).sort(), [id.fin, id.ceo].sort());
        assert.equal(audits[0]!.entityId, `${py}-${String(pm).padStart(2, "0")}`);
      });

      test("HR: counts and department headcount only, never a money figure", async () => {
        const d = (await month("hr")).data;
        assert.equal("totals" in d, false);
        assert.deepEqual(d.payslips, { issued: 3, missing: ALL_EMPLOYEES.length - 3 });
        for (const row of d.departments) assert.deepEqual(Object.keys(row).sort(), ["department", "issued", "missing"]);
        assert.ok(!JSON.stringify(d).includes("40000") && !JSON.stringify(d).includes("108000"), "no amount anywhere in the response");
        assert.equal(await prisma.auditLog.count({ where: { entity: "PayrollSummary" } }), 0, "nothing sensitive was shown");
      });

      test("defaults to this month", async () => {
        const d = (await month("fin", "")).data;
        assert.deepEqual([d.year, d.month], [curYear, curMonth]);
        assert.deepEqual(d.totals, { gross: 99000, deductions: 9000, net: 90000 });
      });

      test("salary figures still never reach a Line Manager or another employee", async () => {
        const slips = (who: string, employeeId: number) => api.call(token[who]!, "GET", `/payroll/payslips?employeeId=${employeeId}`);
        assert.equal((await slips("hamza", id.ali!)).status, 403, "the Line Manager");
        assert.equal((await slips("bob", id.ali!)).status, 403, "a colleague");
        assert.equal((await slips("ali", id.ali!)).status, 200, "their own");
      });
    });
  });
});
