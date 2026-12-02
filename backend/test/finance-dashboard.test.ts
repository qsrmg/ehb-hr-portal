import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { toDate, todayYmd } from "../src/lib/dates.js";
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

  test("the latest payroll upload, if any", async () => {
    assert.equal((await get("fin")).data.payroll.latest, null);
    await prisma.payrollUpload.create({ data: { year: 2026, month: 1, fileName: "payroll-2026-01.xlsx", uploadedById: id.fin!, rowsImported: 10, unmatched: [] } });
    await prisma.payrollUpload.create({ data: { year: 2026, month: 2, fileName: "payroll-2026-02.xlsx", uploadedById: id.fin!, rowsImported: 12, unmatched: [] } });
    const latest = (await get("fin")).data.payroll.latest;
    assert.equal(latest.month, 2);
    assert.equal(latest.monthName, "February");
    assert.equal(latest.rowsImported, 12);
  });
});
