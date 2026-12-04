// Promotion & Increment Policy: INCREMENT and PROMOTION requests.
//
// Decisions recorded with the user (see DECISIONS.md, "Promotion & Increment Policy"):
// - two separate request types, both raised by the employee's Line Manager, their Head of Department or HR
//   (§7: "submitted by the Reporting Manager/Department Head"), never by the employee themselves;
// - chain: HR reviews, Management decides (§7). HR enters the increment amount and the effective date (§8) at
//   its step; an HR raiser enters them when raising;
// - less than the minimum continuous service (§4.1: 2 months) is a warning only, never a block (§4.3-4.4);
// - no June/December cycle is enforced (§3), so an out-of-cycle request (§9) needs nothing extra;
// - approval records the decision only (CareerDecision); salary, designation and grade fields are never
//   changed by it, HR updates them by hand;
// - the employee the request is about sees the decision only (approved or not), never the amount, the
//   proposed designation or the request itself;
// - no self-decision guard beyond the approval engine's own rules.
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { notify } from "../lib/notify.js";
import { getSettings, settingNumber } from "../lib/settings.js";
import { isYmd, todayYmd, toDate, ymd } from "../lib/dates.js";
import { HttpError } from "../middleware/error.js";
import { hasRole, type AuthUser } from "../middleware/auth.js";
import { resolveDesignation } from "../modules/designations.js";
import type { OnStepApproved, StepSpec } from "./approvals.js";
import type { Prisma } from "../generated/prisma/client.js";

type Tx = Prisma.TransactionClient;

export const CAREER_TYPES = ["INCREMENT", "PROMOTION"] as const;
export type CareerType = (typeof CAREER_TYPES)[number];
export const isCareerType = (t: string): t is CareerType => (CAREER_TYPES as readonly string[]).includes(t);

const KIND_WORD: Record<CareerType, string> = { INCREMENT: "increment", PROMOTION: "promotion" };

/** What is stored on Request.data. employeeId is the employee the request is about, not the raiser. */
export type CareerData = {
  employeeId: number;
  employeeName: string;
  managerId: number | null;
  hodId: number | null;
  departmentName: string | null;
  designation: string | null;
  grade: string | null;
  joiningDate: string;
  monthsOfService: number;
  minMonthsService: number;
  belowMinimumService: boolean;
  justification: string;
  incrementAmount?: number | null;
  effectiveDate?: string | null;
  newDesignation?: string | null;
  newGrade?: string | null;
};

export const CAREER_CHAIN: StepSpec[] = [
  { label: "HR", approver: "HR" },
  { label: "Management", approver: "MANAGEMENT" },
];

export async function careerRules() {
  const settings = await getSettings();
  return { minMonthsService: settingNumber(settings, "promotion.minMonthsService") ?? 0 };
}

/** Whole months of continuous service from the joining date up to today. */
export function monthsOfService(joiningDate: Date, today = todayYmd()) {
  const t = toDate(today);
  let months = (t.getUTCFullYear() - joiningDate.getUTCFullYear()) * 12 + (t.getUTCMonth() - joiningDate.getUTCMonth());
  if (t.getUTCDate() < joiningDate.getUTCDate()) months -= 1;
  return Math.max(0, months);
}

/** Who may raise for this employee: their Line Manager, the HOD of their department, or HR. Never themselves. */
export function canRaiseFor(user: AuthUser, subject: { id: number; managerId: number | null; department: { hodId: number | null } | null }) {
  if (subject.id === user.id) return false;
  return hasRole(user, "HR") || subject.managerId === user.id || subject.department?.hodId === user.id;
}

/** Who may see the requests and decision history for this employee (amounts included). */
export function canSeeCareer(user: AuthUser, subject: { id: number; managerId: number | null; department: { hodId: number | null } | null }) {
  if (subject.id === user.id) return false;
  return hasRole(user, "HR", "MANAGEMENT") || subject.managerId === user.id || subject.department?.hodId === user.id;
}

/** Request-detail visibility: HR, Management, the raiser, and the Line Manager and HOD recorded on the request. */
export function canSeeCareerRequest(user: AuthUser, raiserId: number, data: Partial<CareerData>) {
  if (data.employeeId === user.id && !hasRole(user, "HR", "MANAGEMENT")) return false;
  return hasRole(user, "HR", "MANAGEMENT") || raiserId === user.id || data.managerId === user.id || data.hodId === user.id;
}

const optionalNumber = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().positive("The increment amount must be more than zero").optional());
const optionalYmd = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.string().refine(isYmd, "Enter the effective date as YYYY-MM-DD").optional());
const justification = z.string({ error: "Give the justification for this request" }).trim().min(10, "Give the justification for this request (at least 10 characters)");

const incrementSchema = z.object({
  employeeId: z.coerce.number({ error: "Choose the employee" }).int(),
  justification,
  incrementAmount: optionalNumber,
  effectiveDate: optionalYmd,
});

const promotionSchema = z.object({
  employeeId: z.coerce.number({ error: "Choose the employee" }).int(),
  justification,
  newDesignation: z.string({ error: "Choose the proposed designation" }).trim().min(1, "Choose the proposed designation"),
  newGrade: z.string().trim().max(50).optional(),
  effectiveDate: optionalYmd,
});

const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => i.message).join("; "));
  return r.data;
};

/** Only one request of each kind may be pending for the same employee at a time. */
async function assertNoPending(type: CareerType, employeeId: number, existingId?: number) {
  const pending = await prisma.request.findMany({
    where: { type, status: { in: ["PENDING", "RETURNED"] }, data: { path: ["employeeId"], equals: employeeId }, ...(existingId ? { id: { not: existingId } } : {}) },
    select: { id: true },
  });
  if (pending.length) throw new HttpError(409, `An ${KIND_WORD[type]} request is already open for this employee (request #${pending[0]!.id}). Finish or cancel it first.`);
}

/** Validates a raise (or a resubmission after HR returned it) and returns what the generic request engine stores. */
export async function prepareCareer(type: CareerType, user: AuthUser, body: unknown, existingId?: number) {
  const input = type === "INCREMENT" ? parse(incrementSchema, body) : parse(promotionSchema, body);
  const subject = await prisma.employee.findUnique({
    where: { id: input.employeeId },
    select: { id: true, fullName: true, status: true, managerId: true, designation: true, grade: true, joiningDate: true, department: { select: { name: true, hodId: true } } },
  });
  if (!subject) throw new HttpError(404, "Employee not found");
  if (subject.id === user.id) throw new HttpError(403, `You cannot raise an ${KIND_WORD[type]} request for yourself. Your Line Manager, Head of Department or HR raises it.`);
  if (!canRaiseFor(user, subject)) {
    throw new HttpError(403, `Only ${subject.fullName}'s Line Manager, their Head of Department or HR can raise an ${KIND_WORD[type]} request for them`);
  }
  if (subject.status !== "ACTIVE") throw new HttpError(400, `${subject.fullName} is not an active employee`);
  await assertNoPending(type, subject.id, existingId);

  // HR enters the amount and the effective date; an HR raiser does so straight away, anyone else leaves them
  // for HR's step (whatever they send is ignored).
  const isHr = hasRole(user, "HR");
  const incrementAmount = isHr && "incrementAmount" in input ? input.incrementAmount ?? null : null;
  const effectiveDate = isHr ? input.effectiveDate ?? null : null;
  if (isHr) {
    if (type === "INCREMENT" && !incrementAmount) throw new HttpError(400, "As HR, enter the increment amount (PKR per month)");
    if (!effectiveDate) throw new HttpError(400, `As HR, enter the date the ${KIND_WORD[type]} takes effect`);
  }

  let newDesignation: string | null = null;
  let newGrade: string | null = null;
  if (type === "PROMOTION" && "newDesignation" in input) {
    newDesignation = (await resolveDesignation(input.newDesignation)) ?? null;
    if (!newDesignation) throw new HttpError(400, "Choose the proposed designation");
    newGrade = input.newGrade?.trim() || null;
    if (newDesignation === subject.designation && (newGrade ?? null) === (subject.grade ?? null)) {
      throw new HttpError(400, `${subject.fullName} already holds this designation and grade. Choose the designation they are being promoted to.`);
    }
  }

  const { minMonthsService } = await careerRules();
  const months = monthsOfService(subject.joiningDate);
  const data: CareerData = {
    employeeId: subject.id, employeeName: subject.fullName, managerId: subject.managerId, hodId: subject.department?.hodId ?? null,
    departmentName: subject.department?.name ?? null, designation: subject.designation, grade: subject.grade,
    joiningDate: ymd(subject.joiningDate), monthsOfService: months, minMonthsService,
    belowMinimumService: minMonthsService > 0 && months < minMonthsService,
    justification: input.justification,
    incrementAmount, effectiveDate, newDesignation, newGrade,
  };
  const title = type === "INCREMENT" ? `Increment · ${subject.fullName}` : `Promotion · ${subject.fullName} · ${newDesignation}`;
  return {
    title,
    data: data as unknown as Prisma.InputJsonValue,
    chain: CAREER_CHAIN,
    persist: async (_tx: Tx, requestId: number, isUpdate: boolean) => {
      await audit(user.id, isUpdate ? "RESUBMIT" : "CREATE", type === "INCREMENT" ? "IncrementRequest" : "PromotionRequest", requestId, { employeeId: subject.id });
    },
  };
}

/** HR's step: enter (or change) the increment amount and the effective date. Runs inside the approval transaction. */
export const careerStepApproved = (body: { incrementAmount?: number; effectiveDate?: string }): OnStepApproved => async (tx, ctx) => {
  if (!isCareerType(ctx.type)) return;
  const request = await tx.request.findUniqueOrThrow({ where: { id: ctx.requestId }, select: { data: true } });
  const data = request.data as unknown as CareerData;
  const word = KIND_WORD[ctx.type];
  if (ctx.step.label === "HR") {
    if (body.incrementAmount !== undefined && !(body.incrementAmount > 0)) throw new HttpError(400, "The increment amount must be more than zero");
    if (body.effectiveDate !== undefined && !isYmd(body.effectiveDate)) throw new HttpError(400, "Enter the effective date as YYYY-MM-DD");
    const incrementAmount = ctx.type === "INCREMENT" ? body.incrementAmount ?? data.incrementAmount ?? null : null;
    const effectiveDate = body.effectiveDate ?? data.effectiveDate ?? null;
    if (ctx.type === "INCREMENT" && !incrementAmount) throw new HttpError(400, "Enter the increment amount (PKR per month) before approving");
    if (!effectiveDate) throw new HttpError(400, `Enter the date the ${word} takes effect before approving`);
    const next = { ...data, incrementAmount, effectiveDate };
    await tx.request.update({ where: { id: ctx.requestId }, data: { data: next as unknown as Prisma.InputJsonValue } });
    return;
  }
  // Management (or any later step): HR's figures must be there, e.g. when no HR step could be created.
  if (ctx.type === "INCREMENT" && !data.incrementAmount) throw new HttpError(400, "HR has not entered the increment amount yet, so it cannot be approved");
  if (!data.effectiveDate) throw new HttpError(400, `HR has not entered the effective date yet, so the ${word} cannot be approved`);
};

/** Management's final approval: the decision is recorded only; no employee field changes (HR updates them by hand). */
export async function careerApproved(tx: Tx, requestId: number, approverId: number) {
  const request = await tx.request.findUniqueOrThrow({ where: { id: requestId } });
  if (!isCareerType(request.type)) return;
  const data = request.data as unknown as CareerData;
  const employee = await tx.employee.findUniqueOrThrow({ where: { id: data.employeeId }, select: { basicSalary: true, designation: true, grade: true } });
  const decision = await tx.careerDecision.create({
    data: {
      employeeId: data.employeeId, kind: request.type, requestId, decidedById: approverId,
      effectiveDate: toDate(data.effectiveDate!),
      ...(request.type === "INCREMENT"
        ? { incrementAmount: data.incrementAmount!, basicSalaryBefore: employee.basicSalary }
        : { designationBefore: employee.designation, gradeBefore: employee.grade, newDesignation: data.newDesignation ?? null, newGrade: data.newGrade ?? null }),
    },
  });
  await audit(approverId, request.type === "INCREMENT" ? "APPROVE_INCREMENT" : "APPROVE_PROMOTION", "CareerDecision", decision.id, {
    employeeId: data.employeeId, requestId, effectiveDate: data.effectiveDate,
    ...(request.type === "INCREMENT" ? { incrementAmount: data.incrementAmount } : { designation: { from: employee.designation, to: data.newDesignation }, grade: { from: employee.grade, to: data.newGrade } }),
  } as Prisma.InputJsonValue);
  await notifyDecision(request.type, data, request.employeeId, requestId, true);
}

/**
 * Tells the employee the outcome only (never the amount or the proposed designation), and their Line Manager and
 * HOD (when they did not raise it themselves: the raiser already gets the engine's own notification).
 */
export async function notifyDecision(type: CareerType, data: CareerData, raiserId: number, requestId: number, approved: boolean) {
  const Word = type === "INCREMENT" ? "Increment" : "Promotion";
  const word = KIND_WORD[type];
  await notify(
    [data.employeeId],
    approved ? `${Word} approved` : `${Word} not approved`,
    approved
      ? `Management has approved a ${word} for you. HR will confirm the details with you.`
      : `A ${word} for you has not been approved at this time. Your Line Manager or HR can tell you more.`,
    "/profile",
  );
  const others = [data.managerId, data.hodId].filter((id): id is number => !!id && id !== raiserId && id !== data.employeeId);
  if (others.length) {
    await notify([...new Set(others)], approved ? `${Word} approved: ${data.employeeName}` : `${Word} not approved: ${data.employeeName}`,
      approved ? `Management has approved the ${word} for ${data.employeeName}.` : `The ${word} for ${data.employeeName} was not approved.`, `/requests/${requestId}`);
  }
}

const num = (v: Prisma.Decimal | null) => (v == null ? null : Number(v));

/** The full picture for HR, Management, the Line Manager and the HOD: eligibility, open requests and decisions. */
export async function careerOverview(employeeId: number) {
  const subject = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { joiningDate: true } });
  const { minMonthsService } = await careerRules();
  const months = monthsOfService(subject.joiningDate);
  const requests = await prisma.request.findMany({
    where: { type: { in: [...CAREER_TYPES] }, data: { path: ["employeeId"], equals: employeeId } },
    include: {
      employee: { select: { fullName: true } },
      steps: { orderBy: { order: "asc" }, select: { order: true, label: true } },
      careerDecision: { include: { decidedBy: { select: { fullName: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });
  return {
    monthsOfService: months,
    minMonthsService,
    belowMinimumService: minMonthsService > 0 && months < minMonthsService,
    requests: requests.map((r) => {
      const d = r.data as unknown as CareerData;
      const c = r.careerDecision;
      return {
        id: r.id, type: r.type as CareerType, status: r.status, createdAt: r.createdAt, raisedBy: r.employee.fullName,
        currentStepLabel: r.status === "PENDING" ? r.steps.find((s) => s.order === r.currentStep)?.label ?? null : null,
        incrementAmount: c ? num(c.incrementAmount) : d.incrementAmount ?? null,
        newDesignation: c?.newDesignation ?? d.newDesignation ?? null,
        newGrade: c?.newGrade ?? d.newGrade ?? null,
        effectiveDate: c ? ymd(c.effectiveDate) : d.effectiveDate ?? null,
        decision: c ? { decidedBy: c.decidedBy.fullName, at: c.createdAt, basicSalaryBefore: num(c.basicSalaryBefore), designationBefore: c.designationBefore, gradeBefore: c.gradeBefore } : null,
      };
    }),
  };
}

/** The employee's own view: decided requests only, and only the outcome. */
export async function myCareerDecisions(employeeId: number) {
  const rows = await prisma.request.findMany({
    where: { type: { in: [...CAREER_TYPES] }, status: { in: ["APPROVED", "REJECTED"] }, data: { path: ["employeeId"], equals: employeeId } },
    select: { id: true, type: true, status: true, updatedAt: true },
    orderBy: { updatedAt: "desc" },
  });
  return rows.map((r) => ({ id: r.id, type: r.type as CareerType, status: r.status as "APPROVED" | "REJECTED", decidedAt: r.updatedAt }));
}
