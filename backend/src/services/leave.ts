import { prisma } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { getSettings } from "../lib/settings.js";
import { employeeIdsWithRole, notify } from "../lib/notify.js";
import { nowParts, toDate, todayYmd, ymd } from "../lib/dates.js";
import { HttpError } from "../middleware/error.js";
import { countWorkingDays } from "./attendance.js";
import { openExitCase } from "./exits.js";
import { probationStatus } from "./probation.js";
import type { EmploymentType, LeaveType, Prisma } from "../generated/prisma/client.js";

type Db = typeof prisma | Prisma.TransactionClient;

const roundHalf = (n: number) => Math.round(n * 2) / 2;

/**
 * Leave & Attendance Policy: Permanent employees use `annualQuota`; Contractual employees use `contractQuota`
 * where it is set (today only Casual Leave differs — 3 vs 5), otherwise the same `annualQuota`. "Intern" isn't
 * named by the policy, so which table it follows is the `leave.internFollowsContractual` setting (default on).
 */
function quotaFor(type: Pick<LeaveType, "annualQuota" | "contractQuota">, employmentType: EmploymentType, internFollowsContractual: boolean) {
  const usesContract = employmentType === "CONTRACT" || (employmentType === "INTERN" && internFollowsContractual);
  if (usesContract && type.contractQuota != null) return Number(type.contractQuota);
  return type.annualQuota == null ? null : Number(type.annualQuota);
}

/** Yearly entitlement; pro-rated by remaining months for employees who join during the year. */
export function entitlementFor(type: LeaveType, joiningDate: Date, year: number, employmentType: EmploymentType, internFollowsContractual: boolean) {
  const quota = quotaFor(type, employmentType, internFollowsContractual);
  if (quota == null) return 0;
  const joinYear = joiningDate.getUTCFullYear();
  if (joinYear > year) return 0;
  if (!type.proRata || joinYear < year) return quota;
  const monthsRemaining = 12 - joiningDate.getUTCMonth();
  return roundHalf((quota * monthsRemaining) / 12);
}

/** Whether Casual Leave or Hajj Leave above its per-request max is drawn from Annual Leave instead of being
 * refused (clauses 15, 24) — every other type is refused outright. */
function overflowSplit(type: Pick<LeaveType, "code" | "maxPerRequest">, days: number) {
  if (!["CL", "HAJJ"].includes(type.code) || type.maxPerRequest == null) return { primary: days, overflow: 0 };
  const cap = Number(type.maxPerRequest);
  return days > cap ? { primary: cap, overflow: roundHalf(days - cap) } : { primary: days, overflow: 0 };
}

/**
 * Leave & Attendance Policy §1, §9: Annual Leave is allocated, and lapses, twice a year (Jan-Jun, Jul-Dec) —
 * not carried between phases. Only `LeaveType.phased` types (Annual Leave) are affected, and only from the
 * `leave.phaseLogicEffectiveFrom` setting onward; nothing before that date, and no other leave type, changes.
 */
const phaseOf = (d: Date): 1 | 2 => (d.getUTCMonth() < 6 ? 1 : 2);
const phaseRange = (year: number, phase: 1 | 2) =>
  phase === 1 ? { start: toDate(`${year}-01-01`), end: toDate(`${year}-06-30`) } : { start: toDate(`${year}-07-01`), end: toDate(`${year}-12-31`) };

/** Half the type's quota, pro-rated by whole months remaining in the phase for a joiner partway through it. */
function phaseQuotaFor(
  type: Pick<LeaveType, "annualQuota" | "contractQuota" | "proRata">,
  employmentType: EmploymentType,
  internFollowsContractual: boolean,
  joiningDate: Date,
  year: number,
  phase: 1 | 2,
) {
  const quota = quotaFor(type, employmentType, internFollowsContractual);
  if (quota == null) return 0;
  const half = roundHalf(quota / 2);
  const { start: phaseStart, end: phaseEnd } = phaseRange(year, phase);
  if (!type.proRata || joiningDate <= phaseStart) return half;
  if (joiningDate > phaseEnd) return 0;
  const monthsRemaining = (phaseEnd.getUTCFullYear() * 12 + phaseEnd.getUTCMonth()) - (joiningDate.getUTCFullYear() * 12 + joiningDate.getUTCMonth()) + 1;
  return roundHalf((half * Math.min(monthsRemaining, 6)) / 6);
}

/** Days already requested (pending, approved or returned) within one phase — nothing from the other phase or
 * an earlier year counts, so whatever was unused when a phase ended is simply unreachable, not carried. */
async function phaseUsedDays(employeeId: number, leaveTypeId: number, range: { start: Date; end: Date }, excludeRequestId?: number) {
  const rows = await prisma.leaveRequest.findMany({
    where: {
      leaveTypeId,
      startDate: { gte: range.start, lte: range.end },
      request: { employeeId, status: { in: ["PENDING", "APPROVED", "RETURNED"] }, ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}) },
    },
    select: { days: true },
  });
  return rows.reduce((sum, r) => sum + Number(r.days), 0);
}

/** Leave & Attendance Policy §4, §7, §16: notifies HR and Finance that days have been adjusted against Annual
 * Leave and should be deducted from salary. No amount is calculated here — Finance enters it in payroll. */
export async function flagForSalaryDeduction(employeeId: number, days: number, reason: string) {
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { fullName: true, code: true } });
  const recipients = [...new Set([...(await employeeIdsWithRole("HR")), ...(await employeeIdsWithRole("FINANCE"))])];
  await notify(recipients, `Salary deduction to review: ${emp.fullName}`, `${emp.fullName} (${emp.code}): ${days} day(s) — ${reason}. No amount has been calculated; Finance enters it in payroll.`);
  await audit(null, "FLAG", "SalaryDeduction", employeeId, { days, reason });
}

/** Leave types that apply to an employee (maternity / paternity are gender-specific). */
export async function applicableTypes(employeeId: number) {
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { gender: true } });
  const types = await prisma.leaveType.findMany({ where: { active: true }, orderBy: { id: "asc" } });
  return types.filter((t) => !t.gender || t.gender === emp.gender);
}

export async function ensureBalance(db: Db, employeeId: number, type: LeaveType, year: number) {
  const existing = await db.leaveBalance.findUnique({
    where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId: type.id, year } },
  });
  if (existing) return existing;
  const emp = await db.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { joiningDate: true, employmentType: true } });
  const internFollowsContractual = (await getSettings())["leave.internFollowsContractual"] === "1";
  return db.leaveBalance.create({
    data: { employeeId, leaveTypeId: type.id, year, entitled: entitlementFor(type, emp.joiningDate, year, emp.employmentType, internFollowsContractual) },
  });
}

/** Days in pending (or returned) leave requests, which are held against the balance. */
async function pendingDays(employeeId: number, leaveTypeId: number, year: number, excludeRequestId?: number) {
  const rows = await prisma.leaveRequest.findMany({
    where: {
      leaveTypeId,
      startDate: { gte: toDate(`${year}-01-01`), lte: toDate(`${year}-12-31`) },
      request: { employeeId, status: { in: ["PENDING", "RETURNED"] }, ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}) },
    },
    select: { days: true },
  });
  return rows.reduce((sum, r) => sum + Number(r.days), 0);
}

/** One balance row. For an active type the balance is created on first use; for a deactivated type an
 * existing row is read as-is and never created, so a type with no history simply has none. */
async function balanceRow(type: LeaveType, employeeId: number, year: number, employmentType: EmploymentType, internFollowsContractual: boolean) {
  const pending = await pendingDays(employeeId, type.id, year);
  const b = type.active
    ? await ensureBalance(prisma, employeeId, type, year)
    : await prisma.leaveBalance.findUnique({ where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId: type.id, year } } });
  const entitled = Number(b?.entitled ?? 0);
  const carriedForward = Number(b?.carriedForward ?? 0);
  const used = Number(b?.used ?? 0);
  const quota = quotaFor(type, employmentType, internFollowsContractual);
  return {
    balanceId: b?.id ?? null,
    leaveTypeId: type.id,
    code: type.code,
    name: type.name,
    hasQuota: quota != null,
    entitled,
    entitledManual: b?.entitledManual ?? false,
    carriedForward,
    used,
    pending,
    available: quota == null ? null : entitled + carriedForward - used - pending,
  };
}

/**
 * Balances for the types the employee can currently apply for, plus any deactivated type they already have
 * real history with this year (used days, or a pending/returned request) — so a type HR has since switched
 * off still shows correctly for someone who already holds it, without ever creating a fresh row for one
 * that was always inactive for them.
 */
export async function balancesFor(employeeId: number, year: number) {
  const [applicable, emp, settings] = await Promise.all([
    applicableTypes(employeeId),
    prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { employmentType: true } }),
    getSettings(),
  ]);
  const internFollowsContractual = settings["leave.internFollowsContractual"] === "1";
  const applicableIds = applicable.map((t) => t.id);
  const yearStart = toDate(`${year}-01-01`);
  const yearEnd = toDate(`${year}-12-31`);
  const [usedBalances, inFlight] = await Promise.all([
    prisma.leaveBalance.findMany({
      where: { employeeId, year, used: { gt: 0 }, leaveTypeId: { notIn: applicableIds } },
      include: { leaveType: true },
    }),
    prisma.leaveRequest.findMany({
      where: {
        startDate: { gte: yearStart, lte: yearEnd },
        leaveTypeId: { notIn: applicableIds },
        request: { employeeId, status: { in: ["PENDING", "RETURNED"] } },
      },
      include: { leaveType: true },
    }),
  ]);
  const extra = new Map<number, LeaveType>();
  for (const b of usedBalances) extra.set(b.leaveType.id, b.leaveType);
  for (const r of inFlight) extra.set(r.leaveType.id, r.leaveType);

  const types = [...applicable, ...extra.values()].sort((a, b) => a.id - b.id);
  return Promise.all(types.map((type) => balanceRow(type, employeeId, year, emp.employmentType, internFollowsContractual)));
}

export type LeaveInput = {
  leaveTypeId: number; startDate: string; endDate: string; reason?: string;
  // Maternity Leave only (Leave & Attendance Policy §19-23) — see services/leave.ts's evaluateLeave for how
  // each reason is validated and whether it draws from the ordinary 90-day balance.
  maternityReason?: "MISCARRIAGE" | "STILLBIRTH" | "COMPLICATION";
  expectedDeliveryDate?: string;
  // Paternity Leave only: must be taken within `leave.paternityWindowDays` of this date.
  childBirthDate?: string;
  // Leave & Attendance Policy §2-3: emergency leave during probation or an open notice period. Has no effect
  // unless the employee is actually on probation or serving notice — it is never a general bypass.
  isEmergency?: boolean;
};

/**
 * Checks a leave application against the rules: dates, working days, notice period, overlap, probation,
 * notice-period-at-exit, per-request maximum, phase allocation, balance, Maternity/Paternity specifics, and
 * whether a supporting document is needed. Returns problems instead of throwing so the form can preview them.
 */
export async function evaluateLeave(employeeId: number, input: LeaveInput, excludeRequestId?: number) {
  const errors: string[] = [];
  const type = await prisma.leaveType.findUnique({ where: { id: input.leaveTypeId } });
  if (!type || !type.active) throw new HttpError(400, "Unknown leave type");
  const applicable = await applicableTypes(employeeId);
  if (!applicable.some((t) => t.id === type.id)) errors.push(`${type.name} does not apply to you`);
  const isMaternityCase = type.code === "ML" && input.maternityReason != null;

  const start = toDate(input.startDate);
  const end = toDate(input.endDate);
  if (end < start) errors.push("End date is before start date");
  if (start.getUTCFullYear() !== end.getUTCFullYear()) errors.push("Leave cannot cross into the next year; apply separately for each year");

  const days = end >= start ? await countWorkingDays(start, end) : 0;
  if (end >= start && days === 0) errors.push("The selected dates contain no working days");

  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { probationEndDate: true, confirmedAt: true, employmentType: true, joiningDate: true } });
  const exitCase = await openExitCase(employeeId);
  const onProbation = probationStatus(emp) !== "CONFIRMED";
  const duringNotice = !!exitCase && start <= exitCase.lastWorkingDay && end >= exitCase.noticeGivenOn;
  // Leave & Attendance Policy §2-3: an emergency during probation or notice goes to the HOD instead of being
  // blocked, and may run the balance negative ("Advance Leave", adjusted later) — never for any other reason.
  const emergencyApplies = !!input.isEmergency && !isMaternityCase && (onProbation || duringNotice);

  const today = todayYmd();
  // Miscarriage/stillbirth/a medical complication are emergent — the type's ordinary notice period doesn't apply.
  if (!isMaternityCase && !emergencyApplies) {
    const noticeGiven = Math.round((start.getTime() - toDate(today).getTime()) / 86_400_000);
    if (type.noticeDays > 0 && noticeGiven < type.noticeDays) {
      errors.push(`${type.name} needs ${type.noticeDays} days' notice (apply by ${ymd(new Date(start.getTime() - type.noticeDays * 86_400_000))})`);
    }
  }

  const overlap = await prisma.leaveRequest.findFirst({
    where: {
      startDate: { lte: end },
      endDate: { gte: start },
      request: { employeeId, status: { in: ["PENDING", "APPROVED", "RETURNED"] }, ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}) },
    },
    include: { request: { select: { id: true } } },
  });
  if (overlap) errors.push(`These dates overlap with leave request #${overlap.request.id}`);

  // Leave & Attendance Policy §3: not allowed at all during an open notice period (not just capped at the end),
  // unless it is an approved emergency.
  if (duringNotice && !emergencyApplies) {
    errors.push(`You are serving notice (${ymd(exitCase!.noticeGivenOn)} to ${ymd(exitCase!.lastWorkingDay)}); leave is not allowed during the notice period`);
  }
  // Leave & Attendance Policy §2: a probationer may only use allocated leave after confirmation, unless it is
  // an approved emergency.
  if (onProbation && !emergencyApplies) errors.push("Leave can only be applied for after your probation is confirmed");

  const settings = await getSettings();
  const internFollowsContractual = settings["leave.internFollowsContractual"] === "1";

  // Leave & Attendance Policy §19-23: Maternity sub-cases, each a separate fixed-duration paid allowance
  // outside the ordinary 90-day balance.
  let documentRequired = type.documentAfterDays != null && days > type.documentAfterDays;
  if (isMaternityCase) {
    const caps: Record<string, number> = {
      MISCARRIAGE: Number(settings["leave.miscarriageDays"]),
      STILLBIRTH: Number(settings["leave.stillbirthDays"]),
      COMPLICATION: Number(settings["leave.complicationDays"]),
    };
    const cap = caps[input.maternityReason!]!;
    if (days > cap) errors.push(`${input.maternityReason!.charAt(0) + input.maternityReason!.slice(1).toLowerCase()} leave cannot exceed ${cap} working day(s)`);
    if (input.maternityReason === "COMPLICATION") documentRequired = true;
  } else if (type.code === "ML") {
    // Ordinary case: 30 days before the expected delivery date, 60 after.
    if (!input.expectedDeliveryDate) errors.push("Give the expected delivery date");
    else {
      const delivery = toDate(input.expectedDeliveryDate);
      const earliest = new Date(delivery.getTime() - 30 * 86_400_000);
      const latest = new Date(delivery.getTime() + 60 * 86_400_000);
      if (start < earliest) errors.push(`Maternity Leave cannot start more than 30 days before the expected delivery date (${ymd(earliest)})`);
      if (end > latest) errors.push(`Maternity Leave cannot run more than 60 days after the expected delivery date (by ${ymd(latest)})`);
    }
  } else if (type.code === "PL") {
    if (!input.childBirthDate) errors.push("Give the baby's date of birth");
    else {
      const windowDays = Number(settings["leave.paternityWindowDays"]);
      const latest = new Date(toDate(input.childBirthDate).getTime() + windowDays * 86_400_000);
      if (start > latest) errors.push(`Paternity Leave must be taken within ${windowDays} days of the birth (by ${ymd(latest)})`);
    }
  }

  // Leave & Attendance Policy §19: Maternity and Paternity Leave may each be used up to this many times
  // during service — counted from approved requests of that type, across every year.
  if (type.code === "ML" || type.code === "PL") {
    const maxUses = Number(settings["leave.maternityPaternityMaxUses"]);
    const used = await prisma.leaveRequest.count({ where: { leaveTypeId: type.id, request: { employeeId, status: "APPROVED" } } });
    if (used >= maxUses) errors.push(`${type.name} has already been used ${used} time(s), the maximum allowed during service`);
  }

  // Leave & Attendance Policy: a per-request maximum (e.g. AL 5, CL 3, SL 3, PL 5, Hajj 20). Casual Leave and
  // Hajj Leave above their maximum draw from Annual Leave instead of being refused (clauses 15, 24) — every
  // other type is refused.
  const { primary, overflow } = overflowSplit(type, days);
  if (type.maxPerRequest != null && overflow === 0 && days > Number(type.maxPerRequest)) {
    errors.push(`${type.name} cannot exceed ${Number(type.maxPerRequest)} day(s) in one request`);
  }

  const year = start.getUTCFullYear();

  // Leave & Attendance Policy §1, §9: Annual Leave is allocated, and lapses, twice a year — enforced only for
  // requests from the phase-logic effective date onward (see `leave.phaseLogicEffectiveFrom`).
  let phaseAvailable: number | null = null;
  if (type.phased && start >= toDate(settings["leave.phaseLogicEffectiveFrom"])) {
    if (phaseOf(start) !== phaseOf(end)) {
      errors.push(`${type.name} cannot cross from one phase into the next (1 January or 1 July); apply separately for each half`);
    } else {
      const phase = phaseOf(start);
      const range = phaseRange(year, phase);
      const phaseQuota = phaseQuotaFor(type, emp.employmentType, internFollowsContractual, emp.joiningDate, year, phase);
      const usedInPhase = await phaseUsedDays(employeeId, type.id, range, excludeRequestId);
      phaseAvailable = roundHalf(phaseQuota - usedInPhase);
      if (days > phaseAvailable && !emergencyApplies) {
        errors.push(`Only ${phaseAvailable} day(s) of ${type.name} remain in this phase (${phase === 1 ? "January-June" : "July-December"}); unused days lapse at the end of the phase and are not carried into the next one`);
      }
    }
  }

  let available: number | null = null;
  // Miscarriage/stillbirth/complication are a separate paid allowance, never checked against the ordinary balance.
  if (type.annualQuota != null && !isMaternityCase) {
    const b = await ensureBalance(prisma, employeeId, type, year);
    const pending = await pendingDays(employeeId, type.id, year, excludeRequestId);
    available = Number(b.entitled) + Number(b.carriedForward) - Number(b.used) - pending;
    if (primary > available && !emergencyApplies) errors.push(`Not enough ${type.name} balance: ${available} day(s) available, ${primary} requested`);
  }
  if (overflow > 0 && !isMaternityCase) {
    const al = await prisma.leaveType.findUniqueOrThrow({ where: { code: "AL" } });
    const alBalance = await ensureBalance(prisma, employeeId, al, year);
    const alPending = await pendingDays(employeeId, al.id, year, excludeRequestId);
    const alAvailable = Number(alBalance.entitled) + Number(alBalance.carriedForward) - Number(alBalance.used) - alPending;
    if (overflow > alAvailable) errors.push(`The ${overflow} day(s) above ${type.name}'s maximum draw from Annual Leave: only ${alAvailable} day(s) available there`);
  }

  return { type, days, overflow, available, phaseAvailable, documentRequired, errors, emergencyApplies };
}

/** On approval the days are deducted from the balance — Casual Leave and Hajj Leave above their per-request
 * maximum are split, drawing the excess from Annual Leave instead (clauses 15, 24); a Maternity sub-case
 * (miscarriage/stillbirth/complication) deducts nothing, since it's a separate paid allowance outside the
 * ordinary 90-day balance; Sick Leave adjusted for a missing certificate (clause 16) deducts from Annual Leave
 * in full instead of Sick Leave. An emergency request (clauses 2-3) is deducted exactly as normal — the
 * "Advance Leave" effect is simply that `evaluateLeave` let it through without enough balance, so `used` can
 * end up above `entitled`; nothing here needs to know that happened. */
export async function deductLeave(db: Db, employeeId: number, leaveTypeId: number, startDate: Date, days: number, maternityReason?: string | null, noDocumentAdjusted?: boolean) {
  if (maternityReason) return;
  const type = await db.leaveType.findUniqueOrThrow({ where: { id: leaveTypeId } });
  if (noDocumentAdjusted) {
    const al = await db.leaveType.findUniqueOrThrow({ where: { code: "AL" } });
    const alBalance = await ensureBalance(db, employeeId, al, startDate.getUTCFullYear());
    await db.leaveBalance.update({ where: { id: alBalance.id }, data: { used: { increment: days } } });
    return;
  }
  const { primary, overflow } = overflowSplit(type, days);
  const b = await ensureBalance(db, employeeId, type, startDate.getUTCFullYear());
  await db.leaveBalance.update({ where: { id: b.id }, data: { used: { increment: primary } } });
  if (overflow > 0) {
    const al = await db.leaveType.findUniqueOrThrow({ where: { code: "AL" } });
    const alBalance = await ensureBalance(db, employeeId, al, startDate.getUTCFullYear());
    await db.leaveBalance.update({ where: { id: alBalance.id }, data: { used: { increment: overflow } } });
  }
}

/**
 * Recomputes the yearly entitlement from the employee's current joining date and the leave type's current
 * quota / pro-rata setting. Only this year and later are touched (past years are closed), and balances HR
 * adjusted by hand are left alone.
 */
export async function recalculateEntitlements(where: { employeeId?: number; leaveTypeId?: number }) {
  const fromYear = Number(todayYmd().slice(0, 4));
  const internFollowsContractual = (await getSettings())["leave.internFollowsContractual"] === "1";
  const balances = await prisma.leaveBalance.findMany({
    where: { ...where, year: { gte: fromYear } },
    include: { leaveType: true, employee: { select: { joiningDate: true, employmentType: true } } },
  });
  let updated = 0;
  let keptManual = 0;
  for (const b of balances) {
    if (b.entitledManual) {
      keptManual++;
      continue;
    }
    const entitled = entitlementFor(b.leaveType, b.employee.joiningDate, b.year, b.employee.employmentType, internFollowsContractual);
    if (entitled !== Number(b.entitled)) {
      await prisma.leaveBalance.update({ where: { id: b.id }, data: { entitled } });
      updated++;
    }
  }
  return { updated, keptManual };
}

/** Run by the job queue on 1 January: carries last year's unused leave into the new year. */
export async function yearEndCarryForward(now = new Date()) {
  const fromYear = Number(nowParts(now).ymd.slice(0, 4)) - 1;
  const updated = await carryForward(fromYear);
  await audit(null, "CARRY_FORWARD", "LeaveBalance", null, { fromYear, updated, automatic: true });
  return { fromYear, updated };
}

/** Carries unused balance into the next year, capped per leave type (Annual Leave: 14 days). */
export async function carryForward(fromYear: number) {
  const types = await prisma.leaveType.findMany({ where: { carryForwardMax: { not: null } } });
  const employees = await prisma.employee.findMany({ where: { status: "ACTIVE" }, select: { id: true } });
  let updated = 0;
  for (const type of types) {
    for (const { id } of employees) {
      const prev = await prisma.leaveBalance.findUnique({
        where: { employeeId_leaveTypeId_year: { employeeId: id, leaveTypeId: type.id, year: fromYear } },
      });
      if (!prev) continue;
      const unused = Number(prev.entitled) + Number(prev.carriedForward) - Number(prev.used);
      const carry = Math.max(0, Math.min(unused, Number(type.carryForwardMax)));
      const next = await ensureBalance(prisma, id, type, fromYear + 1);
      await prisma.leaveBalance.update({ where: { id: next.id }, data: { carriedForward: carry } });
      updated++;
    }
  }
  return updated;
}
