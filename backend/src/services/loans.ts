// Loan / Salary Advance Policy (effective 5 October 2026). See DECISIONS.md.
import { prisma } from "../lib/prisma.js";
import { getSettings, settingNumber } from "../lib/settings.js";
import { probationStatus } from "./probation.js";
import { FINANCE_STEP, pkr } from "./expenses.js";
import type { StepSpec } from "./approvals.js";
import type { LoanRequest, LoanInstalment } from "../generated/prisma/client.js";

export async function loanRules() {
  const s = await getSettings();
  return {
    maxPercentOfSalary: settingNumber(s, "loan.maxPercentOfSalary") ?? 50,
    minMonths: settingNumber(s, "loan.minMonths") ?? 2,
    maxMonths: settingNumber(s, "loan.maxMonths") ?? 4,
    hrStepEnabled: s["loan.hrStepEnabled"] === "1",
    lineManagerOnFirstRequestOnly: s["loan.lineManagerOnFirstRequestOnly"] === "1",
  };
}

/**
 * Equal monthly instalments, rounded to the nearest whole PKR; the last one takes the remainder so the
 * total always matches the approved amount exactly (Loan / Salary Advance Policy §3 example: 50,000 over
 * 3 months = 16,667, 16,667, 16,666).
 */
export function instalmentSchedule(amount: number, months: number): number[] {
  const base = Math.round(amount / months);
  const schedule = Array(months - 1).fill(base);
  schedule.push(Math.round(amount) - base * (months - 1));
  return schedule;
}

/** 0 once every instalment is recovered, or once Finance records an early settlement (clause 3.4). */
export function outstandingBalance(loan: Pick<LoanRequest, "settledEarlyAt">, instalments: Pick<LoanInstalment, "amount" | "recoveredAt">[]) {
  if (loan.settledEarlyAt) return 0;
  return instalments.reduce((sum, i) => (i.recoveredAt ? sum : sum + Number(i.amount)), 0);
}

/**
 * Clause 7: a new request is blocked while an earlier, approved loan still has an outstanding balance.
 * Mirrors the travel advance pattern (services/travel.ts's outstandingAdvance / evaluateTravel): only an
 * APPROVED request counts — a merely pending one does not yet have a balance to be outstanding.
 */
export async function outstandingLoan(employeeId: number, excludeRequestId?: number) {
  const loans = await prisma.loanRequest.findMany({
    where: { request: { employeeId, status: "APPROVED", ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}) } },
    include: { instalments: true, request: { select: { id: true } } },
  });
  return loans.find((l) => outstandingBalance(l, l.instalments) > 0) ?? null;
}

type LoanInput = { amount: number; months: number; reason: string };

/** Checks against the policy; returns problems instead of throwing so the form can show them live. */
export async function evaluateLoan(employeeId: number, input: LoanInput, excludeRequestId?: number) {
  const rules = await loanRules();
  const errors: string[] = [];
  const employee = await prisma.employee.findUniqueOrThrow({
    where: { id: employeeId },
    select: { probationEndDate: true, confirmedAt: true, grossSalary: true },
  });

  if (probationStatus(employee) !== "CONFIRMED") {
    errors.push("You must be a confirmed employee (probation completed) to request a loan or salary advance");
  }
  const existing = await outstandingLoan(employeeId, excludeRequestId);
  if (existing) errors.push(`Request #${existing.request.id} has an outstanding balance; settle it before requesting a new one`);

  if (input.months < rules.minMonths || input.months > rules.maxMonths) {
    errors.push(`The repayment period must be between ${rules.minMonths} and ${rules.maxMonths} months`);
  }
  if (input.amount <= 0) errors.push("Enter an amount greater than 0");

  const monthlySalary = employee.grossSalary == null ? null : Number(employee.grossSalary);
  let maxAllowed: number | null = null;
  if (monthlySalary != null) {
    maxAllowed = Math.round((monthlySalary * rules.maxPercentOfSalary) / 100);
    if (input.amount > maxAllowed) errors.push(`The amount cannot be more than ${rules.maxPercentOfSalary}% of your monthly salary (${pkr(maxAllowed)})`);
    if (input.months > 0 && input.amount / input.months > monthlySalary) {
      errors.push("The monthly instalment cannot be more than your monthly salary");
    }
  }

  return { errors, monthlySalary, maxAllowed };
}

/**
 * Line Manager, then Finance as the final approver; HR is inserted before Finance when
 * loan.hrStepEnabled is on. The Line Manager step is skipped on a later request when
 * loan.lineManagerOnFirstRequestOnly is on (Loan / Salary Advance Policy §5.2: "First request").
 * Self-decision guard: FINANCE_STEP already excludes earlier approvers and the requester themselves,
 * falling back to Management (same rule travel advances and expense claims use).
 */
export async function loanChain(employeeId: number, excludeRequestId?: number): Promise<StepSpec[]> {
  const rules = await loanRules();
  const priorRequests = await prisma.loanRequest.count({
    where: { request: { employeeId, ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}) } },
  });
  const includeLineManager = !rules.lineManagerOnFirstRequestOnly || priorRequests === 0;
  return [
    ...(includeLineManager ? [{ label: "Line Manager", approver: "LINE_MANAGER" } as StepSpec] : []),
    ...(rules.hrStepEnabled ? [{ label: "HR", approver: "HR" } as StepSpec] : []),
    FINANCE_STEP,
  ];
}

/** Resignation approval (HR): warns about a loan balance still owed, recoverable from the final settlement. */
export async function outstandingLoanWarning(employeeId: number) {
  const loan = await outstandingLoan(employeeId);
  if (!loan) return null;
  const balance = outstandingBalance(loan, loan.instalments);
  return `This employee has an outstanding loan/salary advance (request #${loan.request.id}) of ${pkr(balance)}. It will be recovered from the final settlement.`;
}
