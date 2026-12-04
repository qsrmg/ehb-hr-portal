import fs from "node:fs";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { getSettings } from "../lib/settings.js";
import {
  requestFilesUpload, absoluteUploadPath, relativeUploadPath, removeFiles,
} from "../lib/upload.js";
import { hmToMinutes, isWeekend, minutesToHm, monthRange, toDate, todayYmd, ymd } from "../lib/dates.js";
import { HttpError } from "../middleware/error.js";
import { currentUser, hasRole, requireAuth, type AuthUser } from "../middleware/auth.js";
import {
  actOnRequest, canActOnStep, cancelRequest, createSteps, notifySubmitted, pendingForUserWhere, priorApproverIds,
  resolveSteps, restartChain, TYPE_LABELS, type OnApproved, type StepSpec,
} from "../services/approvals.js";
import { deductLeave, evaluateLeave, flagForSalaryDeduction } from "../services/leave.js";
import { computeStatus, getAttendanceRules, holidayMap, monthlyAttendance } from "../services/attendance.js";
import { letterPdf } from "../services/pdf.js";
import { claimNumber, evaluateExpense, expenseChain, expenseClaimSchema, lineApproved, pkr, round2 } from "../services/expenses.js";
import { notifyClaimReadyToPay } from "./expenses.js";
import { evaluateLoan, instalmentSchedule, loanChain, loanRules, outstandingBalance, outstandingLoanWarning } from "../services/loans.js";
import { evaluateTraining, trainingChain, trainingRules, trainingSchema, TRAINING_TYPE_LABELS } from "../services/training.js";
import {
  advanceDue, approvedTotal, evaluateSettlement, evaluateTravel, KIND_LABELS, MODE_LABELS, SETTLEMENT_CHAIN, settlementLineSchema,
  settlementWindow, travelChain, travelInclude, travelRules, travelSchema, tripDays,
} from "../services/travel.js";
import { travelApproved } from "./travel.js";
import { assetRequestApproved } from "./assets.js";
import {
  createExitCase, daysBetween, exitCaseOpened, handoverFor, handoverWarning, noticeFor, openExitCase, resignationChain,
} from "../services/exits.js";
import type { OnStepApproved } from "../services/approvals.js";
import { hodStep, performanceActed, performanceApproved } from "../services/performance.js";
import {
  BUDGET_STEP_LABELS, canSeeSalary, internshipConversionApproved, internshipExtensionApproved, manpowerActed, manpowerApproved,
  manpowerStepApproved, qualificationExceptionApproved,
} from "../services/hiring.js";
import { careerApproved, careerStepApproved, canSeeCareerRequest, isCareerType, notifyDecision, prepareCareer, type CareerData } from "../services/career.js";

/** Goals and results are prepared on the scorecard, not as a form the employee fills in. */
const PERFORMANCE_TYPES = new Set<RequestType>(["PERFORMANCE_GOALS", "PERFORMANCE_REVIEW"]);
/** Edited and resubmitted on their own page (scorecard, requisition), not through the generic request form. */
const OWN_PAGE_TYPES = new Set<RequestType>([...PERFORMANCE_TYPES, "MANPOWER"]);
import type { Prisma, RequestType } from "../generated/prisma/client.js";

type Tx = Prisma.TransactionClient;

export const requestsRouter = Router();
requestsRouter.use(requireAuth);

const ymdString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const hm = z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM").optional().or(z.literal("").transform(() => undefined));
const bool = z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean());

const leaveSchema = z.object({
  leaveTypeId: z.coerce.number().int(),
  startDate: ymdString,
  endDate: ymdString,
  reason: z.string().trim().min(3, "Give a reason"),
  // Maternity Leave only (Leave & Attendance Policy §19-23).
  maternityReason: z.enum(["MISCARRIAGE", "STILLBIRTH", "COMPLICATION"]).optional(),
  expectedDeliveryDate: ymdString.optional(),
  // Paternity Leave only.
  childBirthDate: ymdString.optional(),
  // Leave & Attendance Policy §2-3: emergency leave during probation or an open notice period.
  isEmergency: bool.optional(),
});

const overtimeSchema = z.object({
  date: ymdString,
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM"),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM"),
  reason: z.string().trim().min(3, "Give a reason"),
});

const attendanceUpdateSchema = z.object({
  date: ymdString,
  kind: z.enum(["MISSED_PUNCH", "FIELD_VISIT", "OTHER"]),
  checkIn: hm,
  checkOut: hm,
  reason: z.string().trim().min(3, "Give a reason"),
});

export const LETTER_TYPES = {
  EXPERIENCE: "Experience Letter",
  EMPLOYMENT: "Employment Verification Letter",
  SALARY: "Salary Certificate",
  NOC: "No Objection Certificate",
} as const;

const letterSchema = z.object({
  letterType: z.enum(Object.keys(LETTER_TYPES) as [keyof typeof LETTER_TYPES, ...(keyof typeof LETTER_TYPES)[]]),
  addressedTo: z.string().trim().default("To Whom It May Concern"),
  purpose: z.string().trim().min(3, "Give the purpose of the letter"),
});

// Dress Code Policy D4: goes to HR only. The request text is enough; the religion itself is never stored.
const accommodationSchema = z.object({
  description: z.string().trim().min(5, "Describe the accommodation you are asking for"),
});

type Prepared = {
  title: string;
  data: Prisma.InputJsonValue;
  chain: StepSpec[];
  persist: (tx: Tx, requestId: number, isUpdate: boolean) => Promise<void>;
  /** The form saves its own files (expense receipts are linked to their lines). */
  ownsFiles?: boolean;
};

const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => i.message).join("; "));
  return r.data;
};

/** Validates the form for each request type and returns its approval chain and how to save it. */
async function prepare(
  type: RequestType,
  user: AuthUser,
  body: unknown,
  files: Express.Multer.File[],
  existingAttachmentCount = 0,
  existingId?: number,
): Promise<Prepared> {
  const attachmentCount = existingAttachmentCount + files.length;
  if (type === "LEAVE") {
    const input = parse(leaveSchema, body);
    const result = await evaluateLeave(user.id, input, existingId);
    // Leave & Attendance Policy §16: Sick Leave over the certificate threshold with no document is adjusted to
    // Annual Leave instead of being refused, and flagged for Finance to deduct from salary once approved.
    const noDocumentAdjusted = result.type.code === "SL" && result.documentRequired && attachmentCount === 0;
    if (result.documentRequired && attachmentCount === 0 && !noDocumentAdjusted) {
      result.errors.push(`A supporting document (e.g. medical certificate) is required for ${result.type.name} longer than ${result.type.documentAfterDays} days`);
    }
    if (result.errors.length) throw new HttpError(400, result.errors.join("; "));
    const days = result.days;
    const title = [
      `${result.type.name} · ${days} day${days === 1 ? "" : "s"} (${input.startDate} to ${input.endDate})`,
      noDocumentAdjusted ? "no certificate, adjusted to Annual Leave" : null,
      result.emergencyApplies ? "Emergency (Advance Leave)" : null,
    ].filter(Boolean).join(" — ");
    return {
      title,
      data: { leaveType: result.type.name },
      chain: [
        { label: "Line Manager", approver: "LINE_MANAGER" },
        // Hajj Leave needs both the Line Manager and the HOD (clause 24); so does an emergency during
        // probation or notice, which goes to the HOD after the Line Manager (Leave & Attendance Policy §2-3).
        ...(result.type.code === "HAJJ" || result.emergencyApplies ? await hodStep(user.id) : []),
        ...(result.type.needsHrApproval ? [{ label: "HR", approver: "HR" } as StepSpec] : []),
      ],
      persist: async (tx, requestId, isUpdate) => {
        const fields = {
          leaveTypeId: input.leaveTypeId,
          startDate: toDate(input.startDate),
          endDate: toDate(input.endDate),
          days,
          reason: input.reason,
          maternityReason: input.maternityReason ?? null,
          expectedDeliveryDate: input.expectedDeliveryDate ? toDate(input.expectedDeliveryDate) : null,
          childBirthDate: input.childBirthDate ? toDate(input.childBirthDate) : null,
          isEmergency: !!result.emergencyApplies,
          noDocumentAdjusted,
        };
        if (isUpdate) await tx.leaveRequest.update({ where: { requestId }, data: fields });
        else await tx.leaveRequest.create({ data: { requestId, ...fields } });
      },
    };
  }

  if (type === "OVERTIME") {
    const input = parse(overtimeSchema, body);
    const settings = await getSettings();
    const startMinutes = hmToMinutes(input.startTime);
    const endMinutes = hmToMinutes(input.endTime);
    const overtimeStart = hmToMinutes(settings["overtime.startTime"]);
    const tier2 = hmToMinutes(settings["overtime.tier2Time"]);
    const tier1Mult = Number(settings["overtime.tier1Multiplier"]);
    const tier2Mult = Number(settings["overtime.tier2Multiplier"]);
    const errors: string[] = [];
    if (endMinutes <= startMinutes) errors.push("End time must be after start time");
    if (startMinutes < overtimeStart) errors.push(`Overtime can only be logged from ${settings["overtime.startTime"]}`);
    const tier1Minutes = Math.max(0, Math.min(endMinutes, tier2) - Math.max(startMinutes, overtimeStart));
    const tier2Minutes = Math.max(0, endMinutes - Math.max(startMinutes, tier2));
    const rawHours = round2((tier1Minutes + tier2Minutes) / 60);
    const weightedHours = round2((tier1Minutes * tier1Mult + tier2Minutes * tier2Mult) / 60);
    if (rawHours <= 0 && !errors.length) errors.push("No overtime hours fall after the overtime start time");
    if (errors.length) throw new HttpError(400, errors.join("; "));
    return {
      title: `Overtime · ${input.date} · ${rawHours} hour${rawHours === 1 ? "" : "s"}`,
      data: {},
      chain: [{ label: "Line Manager", approver: "LINE_MANAGER" }],
      persist: async (tx, requestId, isUpdate) => {
        const fields = { date: toDate(input.date), startMinutes, endMinutes, rawHours, weightedHours, reason: input.reason };
        if (isUpdate) await tx.overtimeRequest.update({ where: { requestId }, data: fields });
        else await tx.overtimeRequest.create({ data: { requestId, ...fields } });
      },
    };
  }

  if (type === "ATTENDANCE_UPDATE") {
    const input = parse(attendanceUpdateSchema, body);
    const settings = await getSettings();
    const maxPerMonth = Number(settings["attendanceUpdate.maxPerMonth"]);
    const windowDays = Number(settings["attendanceUpdate.windowDays"]);
    const date = toDate(input.date);
    const today = toDate(todayYmd());
    const errors: string[] = [];
    if (date > today) errors.push("You cannot request an update for a future date");
    const age = Math.round((today.getTime() - date.getTime()) / 86_400_000);
    if (age > windowDays) errors.push(`Attendance Update must be requested within ${windowDays} days of the date`);
    if (isWeekend(date) || (await holidayMap(date, date)).size) errors.push("That date is a weekend or public holiday");
    if (input.kind === "MISSED_PUNCH" && !input.checkIn && !input.checkOut) errors.push("Enter the missed check-in or check-out time");
    if (input.checkIn && input.checkOut && hmToMinutes(input.checkOut) <= hmToMinutes(input.checkIn)) errors.push("Check-out must be after check-in");

    const { start, end } = monthRange(date.getUTCFullYear(), date.getUTCMonth() + 1);
    const sameMonth = await prisma.attendanceUpdateRequest.findMany({
      where: {
        date: { gte: start, lte: end },
        request: { employeeId: user.id, status: { in: ["PENDING", "APPROVED", "RETURNED"] }, ...(existingId ? { id: { not: existingId } } : {}) },
      },
      select: { date: true },
    });
    if (sameMonth.length >= maxPerMonth) errors.push(`You have already used ${maxPerMonth} Attendance Update requests this month`);
    if (sameMonth.some((r) => ymd(r.date) === input.date)) errors.push("There is already an Attendance Update request for this date");
    if (errors.length) throw new HttpError(400, errors.join("; "));

    const kindLabel = { MISSED_PUNCH: "Missed punch", FIELD_VISIT: "Field visit", OTHER: "Other" }[input.kind];
    return {
      title: `Attendance Update · ${input.date} (${kindLabel})`,
      data: {},
      chain: [{ label: "Line Manager", approver: "LINE_MANAGER" }],
      persist: async (tx, requestId, isUpdate) => {
        const fields = {
          date,
          kind: input.kind,
          checkIn: input.checkIn ? hmToMinutes(input.checkIn) : null,
          checkOut: input.checkOut ? hmToMinutes(input.checkOut) : null,
          reason: input.reason,
        };
        if (isUpdate) await tx.attendanceUpdateRequest.update({ where: { requestId }, data: fields });
        else await tx.attendanceUpdateRequest.create({ data: { requestId, ...fields } });
      },
    };
  }

  if (type === "EXPENSE") return prepareExpense(user, body, files, existingId);
  if (type === "TRAVEL") return prepareTravel(user, body, existingId);
  if (type === "TRAVEL_SETTLEMENT") return prepareSettlement(user, body, files, existingId);
  if (type === "ASSET_REQUEST") return prepareAssetRequest(body);
  if (type === "RESIGNATION") return prepareResignation(user, body, existingId);
  if (type === "TRAINING") return prepareTraining(user, body, existingId);
  if (type === "LOAN") return prepareLoan(user, body, existingId);
  if (type === "INCREMENT" || type === "PROMOTION") return prepareCareer(type, user, body, existingId);

  if (type === "RELIGIOUS_ACCOMMODATION") {
    const input = parse(accommodationSchema, body);
    return {
      title: "Religious accommodation request",
      data: { description: input.description },
      chain: [{ label: "HR", approver: "HR" }],
      persist: async () => {},
    };
  }

  const input = parse(letterSchema, body);
  return {
    title: LETTER_TYPES[input.letterType],
    data: input,
    chain: [{ label: "HR", approver: "HR" }],
    persist: async () => {},
  };
}

/** Expense Claim: one line per expense, each with a receipt file field "receipt_<index>". */
async function prepareExpense(user: AuthUser, body: unknown, files: Express.Multer.File[], existingId?: number): Promise<Prepared> {
  const raw = body as { purpose?: string; lines?: string };
  let lines: unknown;
  try {
    lines = JSON.parse(raw.lines ?? "[]");
  } catch {
    throw new HttpError(400, "The expense lines could not be read");
  }
  const input = parse(expenseClaimSchema, { purpose: raw.purpose, lines });
  const receipts = new Map(files.filter((f) => f.fieldname.startsWith("receipt_")).map((f) => [Number(f.fieldname.slice(8)), f]));
  if ([...receipts.keys()].some((i) => i >= input.lines.length)) throw new HttpError(400, "A receipt does not belong to any line");
  if (files.some((f) => f.fieldname === "attachments")) throw new HttpError(400, "Attach receipts to their expense lines");
  // A resubmitted claim may keep receipts it already has.
  const keep = [...new Set(input.lines.map((l) => l.keepReceiptId).filter((v): v is number => v != null))];
  if (keep.length && (await prisma.requestAttachment.count({ where: { id: { in: keep }, requestId: existingId ?? -1 } })) !== keep.length) {
    throw new HttpError(400, "A kept receipt does not belong to this claim");
  }
  const checked = input.lines.map((l, i) => ({ ...l, hasReceipt: receipts.has(i) || l.keepReceiptId != null }));
  const result = await evaluateExpense(user.id, checked, existingId);
  if (result.errors.length) throw new HttpError(400, result.errors.join("; "));
  const chain = await expenseChain(user.id, result.needsManagement);

  return {
    title: `Expense Claim · ${pkr(result.total)} (${checked.length} item${checked.length === 1 ? "" : "s"})`,
    data: { purpose: input.purpose },
    chain,
    ownsFiles: true,
    persist: async (tx, requestId, isUpdate) => {
      let claimId: number;
      if (isUpdate) {
        const claim = await tx.expenseClaim.update({ where: { requestId }, data: { purpose: input.purpose, totalClaimed: result.total } });
        await tx.expenseLine.deleteMany({ where: { claimId: claim.id } });
        claimId = claim.id;
      } else {
        claimId = (await tx.expenseClaim.create({ data: { requestId, purpose: input.purpose, totalClaimed: result.total } })).id;
      }
      for (const [i, l] of checked.entries()) {
        let receiptId = l.keepReceiptId ?? null;
        const file = receipts.get(i);
        if (file) {
          receiptId = (await tx.requestAttachment.create({
            data: { requestId, fileName: file.originalname, path: relativeUploadPath(file.path), mimeType: file.mimetype, size: file.size },
          })).id;
        }
        await tx.expenseLine.create({
          data: {
            claimId, order: i, date: toDate(l.date), categoryId: l.categoryId, description: l.description, amount: l.amount, receiptId,
            noReceiptExplanation: l.hasReceipt ? null : l.noReceiptExplanation || null,
            allowanceJustification: l.allowanceJustification || null,
            lateJustification: l.lateJustification || null,
          },
        });
      }
    },
  };
}

const assetRequestSchema = z.object({
  categoryId: z.coerce.number().int({ message: "Choose what you need" }),
  reason: z.string().trim().min(5, "Say why you need it"),
  neededBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("").transform(() => undefined)),
});

/** Asset request: Line Manager → Admin; Admin then issues an item from stock. */
async function prepareAssetRequest(body: unknown): Promise<Prepared> {
  const input = parse(assetRequestSchema, body);
  const category = await prisma.assetCategory.findUnique({ where: { id: input.categoryId } });
  if (!category || !category.active) throw new HttpError(400, "Choose what you need");
  if (input.neededBy && input.neededBy < todayYmd()) throw new HttpError(400, "The needed-by date is in the past");
  return {
    title: `Asset Request · ${category.name}`,
    data: { category: category.name },
    chain: [{ label: "Line Manager", approver: "LINE_MANAGER" }, { label: "Admin", approver: "ADMIN" }],
    persist: async (tx, requestId, isUpdate) => {
      const fields = { categoryId: category.id, reason: input.reason, neededBy: input.neededBy ? toDate(input.neededBy) : null };
      if (isUpdate) await tx.assetRequest.update({ where: { requestId }, data: fields });
      else await tx.assetRequest.create({ data: { requestId, ...fields } });
    },
  };
}

/** Training request: Line Manager → HOD → Finance (+ Management above the cost setting). */
async function prepareTraining(user: AuthUser, body: unknown, existingId?: number): Promise<Prepared> {
  const input = parse(trainingSchema, body);
  const errors = evaluateTraining(input);
  if (errors.length) throw new HttpError(400, errors.join("; "));
  const rules = await trainingRules();
  const needsManagement = rules.managementApprovalAbove != null && input.estimatedCost > rules.managementApprovalAbove;
  const chain = await trainingChain(user.id, needsManagement);
  return {
    title: `Training Request · ${input.programmeTitle} (${TRAINING_TYPE_LABELS[input.trainingType]})`,
    data: {},
    chain,
    persist: async (tx, requestId, isUpdate) => {
      const fields = {
        programmeTitle: input.programmeTitle,
        provider: input.provider,
        trainingType: input.trainingType,
        startDate: toDate(input.startDate),
        endDate: toDate(input.endDate),
        mode: input.mode,
        location: input.mode === "ON_SITE" ? input.location || null : null,
        estimatedCost: input.estimatedCost,
        justification: input.justification,
      };
      if (isUpdate) await tx.trainingRequest.update({ where: { requestId }, data: fields });
      else await tx.trainingRequest.create({ data: { requestId, ...fields } });
    },
  };
}

const loanSchema = z.object({
  amount: z.coerce.number().positive("Enter an amount greater than 0"),
  months: z.coerce.number().int(),
  reason: z.string().trim().min(3, "Give a reason"),
});

/** Loan / Salary Advance: Line Manager, then (optionally) HR, then Finance as the final approver. */
async function prepareLoan(user: AuthUser, body: unknown, existingId?: number): Promise<Prepared> {
  const input = parse(loanSchema, body);
  const result = await evaluateLoan(user.id, input, existingId);
  if (result.errors.length) throw new HttpError(400, result.errors.join("; "));
  const chain = await loanChain(user.id, existingId);
  return {
    title: `Loan / Salary Advance · ${pkr(input.amount)} over ${input.months} month${input.months === 1 ? "" : "s"}`,
    data: {},
    chain,
    persist: async (tx, requestId, isUpdate) => {
      const fields = { amountRequested: input.amount, monthsRequested: input.months, reason: input.reason, monthlySalaryAtRequest: result.monthlySalary };
      if (isUpdate) await tx.loanRequest.update({ where: { requestId }, data: fields });
      else await tx.loanRequest.create({ data: { requestId, ...fields } });
    },
  };
}

const resignationSchema = z.object({
  reason: z.string().trim().min(3, "Give the reason for resigning"),
  proposedLastDay: ymdString,
});

/** Resignation: the notice period (probation or confirmed) is worked out from the day notice is given. */
async function prepareResignation(user: AuthUser, body: unknown, existingId?: number): Promise<Prepared> {
  const input = parse(resignationSchema, body);
  if (await openExitCase(user.id)) throw new HttpError(400, "Your exit is already under way");
  const other = await prisma.request.findFirst({
    where: { employeeId: user.id, type: "RESIGNATION", status: { in: ["PENDING", "RETURNED"] }, ...(existingId ? { id: { not: existingId } } : {}) },
  });
  if (other) throw new HttpError(400, `You already have a resignation waiting for approval (request #${other.id})`);
  // A resubmitted resignation keeps the day notice was first given.
  const existing = existingId ? await prisma.resignationRequest.findUnique({ where: { requestId: existingId } }) : null;
  const givenOn = existing?.resignationDate ?? toDate(todayYmd());
  if (input.proposedLastDay < ymd(givenOn) || input.proposedLastDay < todayYmd()) throw new HttpError(400, "The last working day cannot be in the past");
  const notice = await noticeFor(user.id, givenOn);
  return {
    title: `Resignation · last working day ${input.proposedLastDay}`,
    data: {},
    chain: await resignationChain(user.id),
    persist: async (tx, requestId, isUpdate) => {
      const fields = {
        reason: input.reason, resignationDate: givenOn, proposedLastDay: toDate(input.proposedLastDay),
        onProbation: notice.onProbation, noticeDays: notice.noticeDays, noticeEndDate: notice.noticeEndDate, earlyReleaseRecommended: null,
      };
      if (isUpdate) await tx.resignationRequest.update({ where: { requestId }, data: fields });
      else await tx.resignationRequest.create({ data: { requestId, ...fields } });
    },
  };
}

const decisionSchema = z.object({
  comment: z.string().optional(),
  // Resignation: the Line Manager's recommendation on early release, and HR's final last working day
  earlyRelease: z.boolean().optional(),
  lastWorkingDay: ymdString.optional(),
  waiveShortfall: z.boolean().optional(),
  // Manpower Requisition: Finance confirms the budget at its step
  salaryMin: z.coerce.number().optional(),
  salaryMax: z.coerce.number().optional(),
  budgetNote: z.string().max(1000).optional(),
  // Loan / Salary Advance: Finance may approve a lower amount or a different repayment period at its step
  // (clause 8), and must supply the salary basis when the employee has no salary on file.
  loanAmount: z.coerce.number().positive().optional(),
  loanMonths: z.coerce.number().int().optional(),
  salaryBasis: z.coerce.number().positive().optional(),
  // Increment / Promotion: HR enters the increment amount (PKR per month) and the effective date at its step
  incrementAmount: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().optional()),
  effectiveDate: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.string().optional()),
});
type Decision = z.infer<typeof decisionSchema>;

/**
 * Early release: the Line Manager recommends it, HR approves it. HR's final approval sets the last working day
 * and opens the exit case; Finance deducts any notice not served unless HR waives it.
 */
const resignationDecision = (body: Decision, approverId: number): OnStepApproved => async (tx, ctx) => {
  if (ctx.type !== "RESIGNATION") return;
  const r = await tx.resignationRequest.findUniqueOrThrow({ where: { requestId: ctx.requestId } });
  const early = r.proposedLastDay < r.noticeEndDate;
  let recommended = r.earlyReleaseRecommended;
  if (ctx.step.label === "Line Manager" && early) {
    if (body.earlyRelease === undefined) {
      throw new HttpError(400, `The proposed last day is before the notice period ends (${ymd(r.noticeEndDate)}). Say whether you recommend releasing them early.`);
    }
    recommended = body.earlyRelease;
    await tx.resignationRequest.update({ where: { id: r.id }, data: { earlyReleaseRecommended: recommended } });
  }
  if (!ctx.isFinal) return;
  const hadLineManager = (await tx.requestStep.count({ where: { requestId: ctx.requestId, label: "Line Manager" } })) > 0;
  const mayRelease = recommended === true || !hadLineManager;
  const lastDay = toDate(body.lastWorkingDay ?? ymd(early && !mayRelease ? r.noticeEndDate : r.proposedLastDay));
  if (lastDay < r.resignationDate) throw new HttpError(400, "The last working day is before the resignation date");
  if (lastDay < r.noticeEndDate && !mayRelease) {
    throw new HttpError(400, `The Line Manager did not recommend early release, so the last working day cannot be before the notice period ends (${ymd(r.noticeEndDate)})`);
  }
  const shortfallDays = Math.max(0, daysBetween(lastDay, r.noticeEndDate));
  await createExitCase(tx, {
    employeeId: ctx.employeeId, type: "RESIGNATION", reason: r.reason, requestId: ctx.requestId, startedById: approverId,
    noticeGivenOn: r.resignationDate, noticeDays: r.noticeDays, noticeEndDate: r.noticeEndDate, lastWorkingDay: lastDay,
    shortfallDays, shortfallWaived: shortfallDays > 0 && !!body.waiveShortfall,
  });
};

/**
 * Loan / Salary Advance: at Finance's step (always final — see loanChain), Finance may override the amount
 * or repayment months (clause 8) and must supply the salary basis if the employee had none on file at
 * submission. On approval, an equal-instalment repayment schedule is created (services/loans.ts).
 */
const loanDecision = (body: Decision): OnStepApproved => async (tx, ctx) => {
  if (ctx.type !== "LOAN" || ctx.step.label !== "Finance") return;
  const loan = await tx.loanRequest.findUniqueOrThrow({ where: { requestId: ctx.requestId } });
  let monthlySalary = loan.monthlySalaryAtRequest != null ? Number(loan.monthlySalaryAtRequest) : loan.salaryBasis != null ? Number(loan.salaryBasis) : null;
  if (monthlySalary == null) {
    if (body.salaryBasis == null) throw new HttpError(400, "The employee has no salary on file. Enter their monthly salary to approve this request.");
    monthlySalary = body.salaryBasis;
    await tx.loanRequest.update({ where: { id: loan.id }, data: { salaryBasis: body.salaryBasis } });
  }
  const rules = await loanRules();
  const amount = body.loanAmount ?? Number(loan.amountRequested);
  const months = body.loanMonths ?? loan.monthsRequested;
  if (months < rules.minMonths || months > rules.maxMonths) {
    throw new HttpError(400, `The repayment period must be between ${rules.minMonths} and ${rules.maxMonths} months`);
  }
  const maxAllowed = Math.round((monthlySalary * rules.maxPercentOfSalary) / 100);
  if (amount > maxAllowed) throw new HttpError(400, `The approved amount cannot be more than ${rules.maxPercentOfSalary}% of the employee's monthly salary (${pkr(maxAllowed)})`);
  const schedule = instalmentSchedule(amount, months);
  await tx.loanRequest.update({
    where: { id: loan.id },
    data: { amountApproved: amount, monthsApproved: months, instalments: { create: schedule.map((amt, i) => ({ order: i + 1, amount: amt })) } },
  });
};

/** Pre-trip travel request: Line Manager → HOD (+ Management above the threshold, + Finance for an advance). */
async function prepareTravel(user: AuthUser, body: unknown, existingId?: number): Promise<Prepared> {
  const input = parse(travelSchema, body);
  const result = await evaluateTravel(user.id, input, existingId);
  if (result.errors.length) throw new HttpError(400, result.errors.join("; "));
  const chain = await travelChain(user.id, result.needsManagement, result.needsFinance);
  const fields = {
    purpose: input.purpose, origin: input.origin, destination: input.destination, country: input.country,
    departDate: toDate(input.departDate), returnDate: toDate(input.returnDate), mode: input.mode, needsHotel: input.needsHotel,
    estimateTransport: input.estimateTransport, estimateHotel: input.estimateHotel, estimateMeals: input.estimateMeals, estimateOther: input.estimateOther,
    estimatedTotal: result.estimatedTotal, advanceRequested: input.advanceRequested,
    bookingStatus: result.bookingNeeded ? ("PENDING" as const) : ("NOT_NEEDED" as const),
  };
  return {
    title: `Travel · ${input.origin} → ${input.destination} (${input.departDate} to ${input.returnDate})`,
    data: { purpose: input.purpose },
    chain,
    persist: async (tx, requestId, isUpdate) => {
      if (isUpdate) await tx.travelRequest.update({ where: { requestId }, data: fields });
      else await tx.travelRequest.create({ data: { requestId, ...fields } });
    },
  };
}

/** Post-trip settlement: expense lines (hotel nights, daily allowance, mileage, receipts) against the trip; Line Manager → Finance. */
async function prepareSettlement(user: AuthUser, body: unknown, files: Express.Multer.File[], existingId?: number): Promise<Prepared> {
  const raw = body as { travelRequestId?: string; lines?: string };
  let lines: unknown;
  try {
    lines = JSON.parse(raw.lines ?? "[]");
  } catch {
    throw new HttpError(400, "The settlement lines could not be read");
  }
  const input = parse(
    z.object({ travelRequestId: z.coerce.number().int({ message: "Choose the trip" }), lines: z.array(settlementLineSchema).min(1, "Add at least one expense").max(40) }),
    { travelRequestId: raw.travelRequestId, lines },
  );
  const receipts = new Map(files.filter((f) => f.fieldname.startsWith("receipt_")).map((f) => [Number(f.fieldname.slice(8)), f]));
  if ([...receipts.keys()].some((i) => i >= input.lines.length)) throw new HttpError(400, "A receipt does not belong to any line");
  if (files.some((f) => f.fieldname === "attachments")) throw new HttpError(400, "Attach receipts to their lines");
  const keep = [...new Set(input.lines.map((l) => l.keepReceiptId).filter((v): v is number => v != null))];
  if (keep.length && (await prisma.requestAttachment.count({ where: { id: { in: keep }, requestId: existingId ?? -1 } })) !== keep.length) {
    throw new HttpError(400, "A kept receipt does not belong to this settlement");
  }
  const trip = await prisma.travelRequest.findUnique({ where: { requestId: input.travelRequestId }, include: travelInclude });
  if (!trip) throw new HttpError(404, "Travel request not found");
  if (existingId && trip.settlement?.requestId !== existingId) throw new HttpError(400, "This settlement belongs to another trip");
  const checked = input.lines.map((l, i) => ({ ...l, hasReceipt: receipts.has(i) || l.keepReceiptId != null }));
  const result = await evaluateSettlement(user.id, trip, checked, existingId);
  if (result.errors.length) throw new HttpError(400, result.errors.join("; "));

  return {
    title: `Travel Settlement · ${trip.origin} → ${trip.destination} · ${pkr(result.total)}`,
    data: { travelRequestId: trip.requestId },
    chain: SETTLEMENT_CHAIN,
    ownsFiles: true,
    persist: async (tx, requestId, isUpdate) => {
      let claimId: number;
      const purpose = `Settlement for travel request #${trip.requestId}: ${trip.origin} → ${trip.destination}`;
      if (isUpdate) {
        const claim = await tx.expenseClaim.update({ where: { requestId }, data: { totalClaimed: result.total } });
        await tx.expenseLine.deleteMany({ where: { claimId: claim.id } });
        claimId = claim.id;
      } else {
        // A cancelled or rejected earlier settlement keeps its history but gives up the link to the trip.
        await tx.expenseClaim.updateMany({ where: { travelId: trip.id }, data: { travelId: null } });
        claimId = (await tx.expenseClaim.create({ data: { requestId, purpose, totalClaimed: result.total, travelId: trip.id } })).id;
      }
      for (const [i, l] of result.lines.entries()) {
        let receiptId = l.keepReceiptId ?? null;
        const file = receipts.get(i);
        if (file) {
          receiptId = (await tx.requestAttachment.create({
            data: { requestId, fileName: file.originalname, path: relativeUploadPath(file.path), mimeType: file.mimetype, size: file.size },
          })).id;
        }
        await tx.expenseLine.create({
          data: {
            claimId, order: i, kind: l.kind, date: toDate(l.date), categoryId: l.kind === "STANDARD" ? l.categoryId ?? null : null,
            description: l.description, amount: l.amount, quantity: l.quantity ?? null, rate: l.rate, receiptId,
            noReceiptExplanation: l.hasReceipt ? null : l.noReceiptExplanation || null,
            lateJustification: l.lateJustification || null,
          },
        });
      }
    },
  };
}

/** What happens once the final approver signs off. */
const onApproved: OnApproved = async (tx, requestId, finalApproverId) => {
  const request = await tx.request.findUniqueOrThrow({
    where: { id: requestId },
    include: { leaveRequest: true, attendanceUpdateRequest: true },
  });
  if (request.type === "LEAVE" && request.leaveRequest) {
    const l = request.leaveRequest;
    await deductLeave(tx, request.employeeId, l.leaveTypeId, l.startDate, Number(l.days), l.maternityReason, l.noDocumentAdjusted);
  }
  if (request.type === "ATTENDANCE_UPDATE" && request.attendanceUpdateRequest) {
    // The original machine record is never overwritten; the correction goes into separate fields.
    const u = request.attendanceUpdateRequest;
    const rules = await getAttendanceRules();
    const existing = await tx.attendanceRecord.findUnique({
      where: { employeeId_date: { employeeId: request.employeeId, date: u.date } },
    });
    const checkIn = u.checkIn ?? existing?.checkIn ?? null;
    const checkOut = u.checkOut ?? existing?.checkOut ?? null;
    let status = computeStatus(checkIn, checkOut, rules);
    if (u.kind === "FIELD_VISIT" && status === "ABSENT") status = "ON_TIME";
    const correction = { correctedCheckIn: checkIn, correctedCheckOut: checkOut, correctedStatus: status, correctionRequestId: request.id };
    if (existing) await tx.attendanceRecord.update({ where: { id: existing.id }, data: correction });
    else await tx.attendanceRecord.create({ data: { employeeId: request.employeeId, date: u.date, status: "ABSENT", ...correction } });
  }
  if (request.type === "EXPENSE" || request.type === "TRAVEL_SETTLEMENT") {
    // Finance may have reduced or rejected lines; a claim with nothing left must be rejected instead.
    const lines = await tx.expenseLine.findMany({ where: { claim: { requestId } } });
    if (round2(lines.reduce((s, l) => s + lineApproved(l), 0)) <= 0) {
      throw new HttpError(400, "Every line is rejected. Reject the claim instead of approving it.");
    }
  }
  if (PERFORMANCE_TYPES.has(request.type)) await performanceApproved(tx, requestId);
  if (request.type === "MANPOWER") await manpowerApproved(tx, requestId);
  if (request.type === "QUALIFICATION_EXCEPTION") await qualificationExceptionApproved(tx, requestId, finalApproverId);
  if (request.type === "INTERNSHIP_EXTENSION") await internshipExtensionApproved(tx, requestId, finalApproverId);
  if (request.type === "INTERNSHIP_CONVERSION") await internshipConversionApproved(tx, requestId, finalApproverId);
  if (request.type === "INCREMENT" || request.type === "PROMOTION") await careerApproved(tx, requestId, finalApproverId);
  // LETTER: the PDF is generated on download from the approved request.
  // EXPENSE: Finance marks the claim as paid afterwards.
};

const TYPE_ROUTES: Record<string, RequestType> = {
  leave: "LEAVE",
  "attendance-update": "ATTENDANCE_UPDATE",
  letter: "LETTER",
  expense: "EXPENSE",
  travel: "TRAVEL",
  settlement: "TRAVEL_SETTLEMENT",
  asset: "ASSET_REQUEST",
  resignation: "RESIGNATION",
  training: "TRAINING",
  "religious-accommodation": "RELIGIOUS_ACCOMMODATION",
  overtime: "OVERTIME",
  loan: "LOAN",
  increment: "INCREMENT",
  promotion: "PROMOTION",
};

async function saveAttachments(tx: Tx, requestId: number, files: Express.Multer.File[]) {
  if (!files.length) return;
  await tx.requestAttachment.createMany({
    data: files.map((f) => ({
      requestId, fileName: f.originalname, path: relativeUploadPath(f.path), mimeType: f.mimetype, size: f.size,
    })),
  });
}

/** Leave / attendance update / letter accept up to 5 "attachments"; expense claims accept "receipt_<line>" files. */
function checkFileFields(type: RequestType, files: Express.Multer.File[]) {
  if (type === "EXPENSE" || type === "TRAVEL_SETTLEMENT") return;
  if (files.some((f) => f.fieldname !== "attachments")) throw new HttpError(400, "Receipts are only for expense claims");
  if (files.length > 5) throw new HttpError(400, "Attach at most 5 files");
}

// Submit a new request: POST /requests/leave | /requests/attendance-update | /requests/letter | /requests/expense
requestsRouter.post("/:type", requestFilesUpload.any(), async (req, res) => {
  const user = currentUser(req);
  const type = TYPE_ROUTES[String(req.params.type)];
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!type) { removeFiles(files); throw new HttpError(404, "Unknown request type"); }
  try {
    checkFileFields(type, files);
    const prepared = await prepare(type, user, req.body, files);
    const request = await prisma.$transaction(async (tx) => {
      const created = await tx.request.create({
        data: { type, employeeId: user.id, title: prepared.title, data: prepared.data },
      });
      await prepared.persist(tx, created.id, false);
      if (!prepared.ownsFiles) await saveAttachments(tx, created.id, files);
      await createSteps(tx, created.id, await resolveSteps(tx, user.id, prepared.chain));
      await tx.requestAction.create({ data: { requestId: created.id, actorId: user.id, action: "SUBMITTED" } });
      return created;
    });
    await notifySubmitted(request.id);
    res.status(201).json({ id: request.id });
  } catch (err) {
    removeFiles(files);
    throw err;
  }
});

// Resubmit a returned request with edits
requestsRouter.put("/:id/resubmit", requestFilesUpload.any(), async (req, res) => {
  const user = currentUser(req);
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  try {
    const id = Number(req.params.id);
    const existing = await prisma.request.findUnique({ where: { id }, include: { _count: { select: { attachments: true } } } });
    if (!existing) throw new HttpError(404, "Request not found");
    if (existing.employeeId !== user.id) throw new HttpError(403, "Only the person who submitted it can resubmit");
    if (existing.status !== "RETURNED") throw new HttpError(400, "Only returned requests can be edited and resubmitted");
    if (PERFORMANCE_TYPES.has(existing.type)) throw new HttpError(400, "Performance goals and reviews are changed on the scorecard");
    if (existing.type === "MANPOWER") throw new HttpError(400, "Change the requisition and submit it again from its page");
    checkFileFields(existing.type, files);
    const prepared = await prepare(existing.type, user, req.body, files, existing._count.attachments, id);
    await prisma.$transaction(async (tx) => {
      await tx.request.update({ where: { id }, data: { title: prepared.title, data: prepared.data } });
      await prepared.persist(tx, id, true);
      if (!prepared.ownsFiles) await saveAttachments(tx, id, files);
      await restartChain(tx, id, user.id, prepared.chain, user.id);
    });
    await notifySubmitted(id, true);
    res.json({ id });
  } catch (err) {
    removeFiles(files);
    throw err;
  }
});

for (const action of ["approve", "reject", "return"] as const) {
  requestsRouter.post(`/:id/${action}`, async (req, res) => {
    const body = parse(decisionSchema, req.body ?? {});
    const id = Number(req.params.id);
    const user = currentUser(req);
    const kind = await prisma.request.findUnique({ where: { id }, select: { type: true, data: true } });
    if (action === "reject" && kind && PERFORMANCE_TYPES.has(kind.type)) throw new HttpError(400, "Performance goals and reviews cannot be rejected; return them for changes instead");
    // Employment Eligibility Policy §12/§9: Request.employeeId is the HR user who raised the request, not the
    // employee it is about, so the generic self-approval check (which compares against Request.employeeId)
    // does not stop that employee approving or rejecting their own exception, extension or conversion if they
    // also hold MANAGEMENT. Narrow to these types only; every other type keeps the generic engine's behaviour.
    const SELF_DECISION_GUARDED: RequestType[] = ["QUALIFICATION_EXCEPTION", "INTERNSHIP_EXTENSION", "INTERNSHIP_CONVERSION"];
    if (kind && SELF_DECISION_GUARDED.includes(kind.type) && (action === "approve" || action === "reject")) {
      const subjectId = (kind.data as { employeeId?: number }).employeeId;
      if (subjectId === user.id) throw new HttpError(403, "This request is not waiting for your approval");
    }
    const resignation = resignationDecision(body, user.id);
    const loan = loanDecision(body);
    const career = careerStepApproved(body);
    await actOnRequest(id, user, action.toUpperCase() as "APPROVE", body.comment, onApproved, async (tx, ctx) => {
      await resignation(tx, ctx);
      await loan(tx, ctx);
      await career(tx, ctx);
      await manpowerStepApproved(tx, ctx, body, user.id);
    });
    if (action === "approve") {
      const r = await prisma.request.findUnique({
        where: { id },
        select: { type: true, status: true, employeeId: true, exitCase: { select: { id: true } }, leaveRequest: { select: { days: true, noDocumentAdjusted: true } } },
      });
      if (r?.type === "TRAVEL" && r.status === "APPROVED") await travelApproved(id);
      if (r?.type === "EXPENSE" && r.status === "APPROVED") await notifyClaimReadyToPay(id);
      if (r?.type === "ASSET_REQUEST" && r.status === "APPROVED") await assetRequestApproved(id);
      if (r?.type === "RESIGNATION" && r.status === "APPROVED" && r.exitCase) await exitCaseOpened(r.exitCase.id);
      // Leave & Attendance Policy §16: flagged for Finance once the adjustment is actually approved, not at submission.
      if (r?.type === "LEAVE" && r.status === "APPROVED" && r.leaveRequest?.noDocumentAdjusted) {
        await flagForSalaryDeduction(r.employeeId, Number(r.leaveRequest.days), "Sick Leave without a medical certificate beyond the threshold, adjusted to Annual Leave");
      }
    }
    if (kind && PERFORMANCE_TYPES.has(kind.type) && action !== "reject") await performanceActed(id, action);
    if (kind?.type === "MANPOWER") await manpowerActed(id, action, user.id);
    // Promotion & Increment Policy: the employee is told the outcome only, whichever step rejected it.
    if (kind && isCareerType(kind.type) && action === "reject") {
      const r = await prisma.request.findUniqueOrThrow({ where: { id }, select: { employeeId: true, data: true } });
      await notifyDecision(kind.type, r.data as unknown as CareerData, r.employeeId, id, false);
    }
    res.json({ ok: true });
  });
}

requestsRouter.post("/:id/cancel", async (req, res) => {
  const r = await prisma.request.findUnique({ where: { id: Number(req.params.id) }, select: { type: true } });
  if (r?.type === "TRAVEL") throw new HttpError(400, "Use \"Cancel trip\" to cancel a travel request");
  if (r && PERFORMANCE_TYPES.has(r.type)) throw new HttpError(400, "Performance goals and reviews cannot be cancelled");
  await cancelRequest(Number(req.params.id), currentUser(req));
  if (r?.type === "MANPOWER") await manpowerActed(Number(req.params.id), "cancel", currentUser(req).id);
  res.json({ ok: true });
});

const listInclude = {
  employee: { select: { id: true, fullName: true, code: true, department: { select: { name: true } } } },
  steps: { orderBy: { order: "asc" }, select: { order: true, label: true, status: true } },
  expenseClaim: { select: { paidAt: true } },
} satisfies Prisma.RequestInclude;

const summarize = (r: Prisma.RequestGetPayload<{ include: typeof listInclude }>) => ({
  id: r.id,
  type: r.type,
  typeLabel: TYPE_LABELS[r.type],
  title: r.title,
  status: r.status,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  employee: { id: r.employee.id, fullName: r.employee.fullName, code: r.employee.code, department: r.employee.department?.name ?? null },
  currentStepLabel: r.status === "PENDING" ? r.steps.find((s) => s.order === r.currentStep)?.label ?? null : null,
  // Expense Claims only: travel settlements keep their own wording.
  paid: r.type === "EXPENSE" && !!r.expenseClaim?.paidAt,
});

requestsRouter.get("/mine", async (req, res) => {
  const user = currentUser(req);
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const type = typeof req.query.type === "string" ? req.query.type : undefined;
  const rows = await prisma.request.findMany({
    where: {
      employeeId: user.id,
      ...(status ? { status: status as never } : {}),
      ...(type ? { type: type as never } : {}),
    },
    include: listInclude,
    orderBy: { createdAt: "desc" },
  });
  res.json(rows.map(summarize));
});

// Requests waiting for me, or (history=1) ones I have acted on
requestsRouter.get("/approvals", async (req, res) => {
  const user = currentUser(req);
  if (req.query.history === "1") {
    const rows = await prisma.request.findMany({
      where: { steps: { some: { actedById: user.id } } },
      include: listInclude,
      orderBy: { updatedAt: "desc" },
      take: 100,
    });
    return res.json(rows.map(summarize));
  }
  const steps = await prisma.requestStep.findMany({
    where: pendingForUserWhere(user),
    include: { request: { include: listInclude } },
    orderBy: { pendingSince: "asc" },
  });
  res.json(steps.map((s) => ({ ...summarize(s.request), pendingSince: s.pendingSince })));
});

// HR / Management overview of all requests. Religious accommodation requests (highly confidential) never
// appear here for Management: only HR sees them, and only on their own approval queue or the employee's own list.
requestsRouter.get("/", async (req, res) => {
  const user = currentUser(req);
  if (!hasRole(user, "HR", "MANAGEMENT")) throw new HttpError(403, "You do not have access to this");
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const type = typeof req.query.type === "string" ? req.query.type : undefined;
  const rows = await prisma.request.findMany({
    where: {
      ...(status ? { status: status as never } : {}),
      ...(type ? { type: type as never } : {}),
      ...(hasRole(user, "HR") ? {} : { AND: [{ type: { not: "RELIGIOUS_ACCOMMODATION" } }] }),
    },
    include: listInclude,
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  res.json(rows.map(summarize));
});

const detailInclude = {
  employee: {
    select: {
      id: true, fullName: true, code: true, designation: true, managerId: true,
      department: { select: { name: true } }, manager: { select: { fullName: true } },
    },
  },
  steps: {
    orderBy: { order: "asc" },
    include: { approver: { select: { fullName: true } }, actedBy: { select: { fullName: true } } },
  },
  actions: { orderBy: { createdAt: "asc" }, include: { actor: { select: { fullName: true } } } },
  attachments: true,
  leaveRequest: { include: { leaveType: true } },
  attendanceUpdateRequest: true,
  overtimeRequest: true,
  loanRequest: {
    include: {
      instalments: { orderBy: { order: "asc" }, include: { recoveredBy: { select: { fullName: true } } } },
      facilityWithdrawnBy: { select: { fullName: true } },
      settledEarlyBy: { select: { fullName: true } },
    },
  },
  expenseClaim: {
    include: {
      lines: { orderBy: { order: "asc" }, include: { category: true, receipt: { select: { id: true, fileName: true, size: true } } } },
      paidBy: { select: { fullName: true } },
      travel: {
        select: {
          requestId: true, origin: true, destination: true, departDate: true, returnDate: true,
          advanceRequested: true, advancePaidAt: true, advanceReturnedAmount: true, cancelledAt: true,
        },
      },
    },
  },
  assetRequest: {
    include: {
      category: true,
      assignment: { include: { asset: { select: { id: true, tag: true, name: true, serialNumber: true } }, issuedBy: { select: { fullName: true } } } },
    },
  },
  travelRequest: {
    include: {
      bookings: { orderBy: { createdAt: "asc" }, include: { voucher: { select: { id: true, fileName: true } } } },
      advancePaidBy: { select: { fullName: true } },
      advanceReturnedBy: { select: { fullName: true } },
      bookedBy: { select: { fullName: true } },
      cancelledBy: { select: { fullName: true } },
      settlement: { include: { request: { select: { id: true, status: true } }, lines: true } },
    },
  },
  resignation: true,
  trainingRequest: true,
  exitCase: { select: { id: true } },
} satisfies Prisma.RequestInclude;

type Detail = Prisma.RequestGetPayload<{ include: typeof detailInclude }>;

async function loadForUser(id: number, user: AuthUser): Promise<Detail> {
  const r = await prisma.request.findUnique({ where: { id }, include: detailInclude });
  if (!r) throw new HttpError(404, "Request not found");
  // Highly confidential (Dress Code Policy D4): the employee and HR only, never Management or the Line Manager.
  const allowed = r.type === "RELIGIOUS_ACCOMMODATION"
    ? r.employeeId === user.id || hasRole(user, "HR")
    // Employment Eligibility Policy §12, slice 2: the request is raised by HR (r.employeeId), but visibility
    // follows the employee the exception is ABOUT (r.data.employeeId) — them, HR and Management only, never
    // their Line Manager or HOD, even though r.employee.managerId would otherwise grant the HR raiser's own
    // manager access under the generic rule below.
    : r.type === "QUALIFICATION_EXCEPTION"
    ? hasRole(user, "HR", "MANAGEMENT") || (r.data as { employeeId?: number }).employeeId === user.id
    // Employment Eligibility Policy §7, slice 3: visible wherever probation status is today — the subject
    // employee themselves, their Line Manager, HR and Management — not the HR raiser's own manager, which the
    // generic rule below would otherwise grant.
    // Promotion & Increment Policy: HR, Management, the raiser and the Line Manager and HOD recorded on the
    // request; never the employee it is about (they see the outcome only, on their profile), nor the raiser's
    // own manager, whom the generic rule below would otherwise let in.
    : r.type === "INCREMENT" || r.type === "PROMOTION"
    ? canSeeCareerRequest(user, r.employeeId, r.data as Partial<CareerData>)
    : r.type === "INTERNSHIP_EXTENSION" || r.type === "INTERNSHIP_CONVERSION"
    ? hasRole(user, "HR", "MANAGEMENT") ||
      (r.data as { employeeId?: number; managerId?: number | null }).employeeId === user.id ||
      (r.data as { employeeId?: number; managerId?: number | null }).managerId === user.id
    : r.employeeId === user.id ||
      hasRole(user, "HR", "MANAGEMENT") ||
      r.employee.managerId === user.id ||
      r.steps.some((s) => s.approverId === user.id || s.actedById === user.id || (s.approverRole && hasRole(user, s.approverRole))) ||
      // Admin books trips; Finance pays advances and settlements.
      ((r.type === "TRAVEL" || r.type === "TRAVEL_SETTLEMENT") && hasRole(user, "ADMIN", "FINANCE"));
  if (!allowed) throw new HttpError(403, "You do not have access to this request");
  return r;
}

/** Settlement: approved total minus the advance already paid (negative = the employee returns the difference). */
function settlementToPay(r: Detail) {
  const travel = r.expenseClaim?.travel;
  if (!r.expenseClaim || !travel) return null;
  const advance = travel.advancePaidAt ? Number(travel.advanceRequested) : 0;
  return round2(approvedTotal(r.expenseClaim.lines) - advance);
}

/** Trip details and what the viewer may do with it. */
async function travelDetail(r: Detail, user: AuthUser) {
  const t = r.travelRequest!;
  const rules = await travelRules();
  const window = settlementWindow(t, rules.settlementDays);
  const activeSettlement = t.settlement && !["CANCELLED", "REJECTED"].includes(t.settlement.request.status) ? t.settlement : null;
  const due = advanceDue({ ...t, settlement: t.settlement ? { request: t.settlement.request, lines: t.settlement.lines } : null });
  const isTraveller = r.employeeId === user.id;
  const finance = hasRole(user, "FINANCE") && !isTraveller;
  const admin = hasRole(user, "ADMIN");
  const approved = r.status === "APPROVED" && !t.cancelledAt;
  const today = todayYmd();
  const n = (v: { toString(): string } | null) => (v == null ? null : Number(v));
  return {
    travel: {
      purpose: t.purpose, origin: t.origin, destination: t.destination, country: t.country,
      departDate: ymd(t.departDate), returnDate: ymd(t.returnDate), days: tripDays(t.departDate, t.returnDate),
      mode: t.mode, modeLabel: MODE_LABELS[t.mode], needsHotel: t.needsHotel,
      estimates: { transport: Number(t.estimateTransport), hotel: Number(t.estimateHotel), meals: Number(t.estimateMeals), other: Number(t.estimateOther), total: Number(t.estimatedTotal) },
      advance: {
        requested: Number(t.advanceRequested),
        paid: t.advancePaidAt ? { paidOn: t.advancePaidOn ? ymd(t.advancePaidOn) : null, method: t.advanceMethod, reference: t.advanceReference, paidBy: t.advancePaidBy?.fullName ?? null } : null,
        due,
        returned: t.advanceReturnedAmount != null
          ? { amount: Number(t.advanceReturnedAmount), method: t.advanceReturnMethod, returnedOn: t.advanceReturnedOn ? ymd(t.advanceReturnedOn) : null, reference: t.advanceReturnReference, by: t.advanceReturnedBy?.fullName ?? null }
          : null,
      },
      bookingStatus: t.bookingStatus,
      booked: t.bookedAt ? { at: t.bookedAt, by: t.bookedBy?.fullName ?? null } : null,
      bookings: t.bookings.map((b) => ({ id: b.id, kind: b.kind, arrangedBy: b.arrangedBy, details: b.details, provider: b.provider, reference: b.reference, cost: n(b.cost), voucher: b.voucher })),
      cancellation: t.cancelledAt
        ? { at: t.cancelledAt, by: t.cancelledBy?.fullName ?? null, reason: t.cancellationReason, fee: n(t.cancellationFee), feeNote: t.cancellationFeeNote, financeNote: t.financeNote }
        : null,
      settlement: activeSettlement ? { requestId: activeSettlement.request.id, status: activeSettlement.request.status } : null,
      settlementWindow: window,
    },
    canCancelTrip: (isTraveller || r.employee.managerId === user.id) && !t.cancelledAt && ["PENDING", "RETURNED", "APPROVED"].includes(r.status) && !activeSettlement,
    canBook: admin && approved,
    canPayAdvance: finance && approved && Number(t.advanceRequested) > 0 && !t.advancePaidAt,
    canRecordAdvanceReturn: finance && due > 0,
    canRecordCancellationFee: admin && !!t.cancelledAt,
    canAddFinanceNote: hasRole(user, "FINANCE") && !!t.cancelledAt,
    canSettle: isTraveller && approved && !activeSettlement && today >= window.opens && today <= window.closes,
  };
}

/** Medical documents are visible to HR only (and the employee who uploaded them). */
const attachmentsHidden = (r: Detail, user: AuthUser) =>
  r.type === "LEAVE" && r.leaveRequest?.leaveType.code === "SL" && r.employeeId !== user.id && !hasRole(user, "HR");

requestsRouter.get("/:id", async (req, res) => {
  const user = currentUser(req);
  const r = await loadForUser(Number(req.params.id), user);
  const current = r.status === "PENDING" ? r.steps.find((s) => s.order === r.currentStep) : undefined;
  const hidden = attachmentsHidden(r, user);
  if (hidden === false && r.attachments.length && r.type === "LEAVE" && r.leaveRequest?.leaveType.code === "SL" && r.employeeId !== user.id) {
    await audit(user.id, "VIEW_SENSITIVE", "MedicalDocument", r.id);
  }
  if (r.type === "RELIGIOUS_ACCOMMODATION" && r.employeeId !== user.id) {
    await audit(user.id, "VIEW_SENSITIVE", "ReligiousAccommodationRequest", r.id);
  }
  // Loan / Salary Advance Policy: amounts are visible to the employee, Finance, HR and Management; the Line
  // Manager sees status only (see loanDetail below). Audited only for HR, per the policy.
  if (r.type === "LOAN" && r.employeeId !== user.id && hasRole(user, "HR")) {
    await audit(user.id, "VIEW_SENSITIVE", "LoanRequest", r.id);
  }
  res.json({
    id: r.id,
    type: r.type,
    typeLabel: TYPE_LABELS[r.type],
    title: r.title,
    status: r.status,
    data: r.data,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    employee: {
      id: r.employee.id, fullName: r.employee.fullName, code: r.employee.code, designation: r.employee.designation,
      department: r.employee.department?.name ?? null, manager: r.employee.manager?.fullName ?? null,
    },
    steps: r.steps.map((s) => ({
      order: s.order,
      label: s.label,
      status: s.status,
      approver: s.approver?.fullName ?? (s.approverRole ? `Any ${s.approverRole} user` : null),
      actedBy: s.actedBy?.fullName ?? null,
      actedAt: s.actedAt,
      comment: s.comment,
      pendingSince: s.pendingSince,
    })),
    history: r.actions.map((a) => ({ action: a.action, actor: a.actor.fullName, comment: a.comment, at: a.createdAt, stepOrder: a.stepOrder })),
    attachments: hidden
      ? []
      : r.attachments.map((a) => ({ id: a.id, fileName: a.fileName, mimeType: a.mimeType, size: a.size })),
    attachmentsHidden: hidden && r.attachments.length > 0,
    leave: r.leaveRequest
      ? {
          leaveTypeId: r.leaveRequest.leaveTypeId,
          leaveType: r.leaveRequest.leaveType.name,
          startDate: ymd(r.leaveRequest.startDate),
          endDate: ymd(r.leaveRequest.endDate),
          days: Number(r.leaveRequest.days),
          reason: r.leaveRequest.reason,
          maternityReason: r.leaveRequest.maternityReason,
          expectedDeliveryDate: r.leaveRequest.expectedDeliveryDate ? ymd(r.leaveRequest.expectedDeliveryDate) : null,
          childBirthDate: r.leaveRequest.childBirthDate ? ymd(r.leaveRequest.childBirthDate) : null,
          isEmergency: r.leaveRequest.isEmergency,
          noDocumentAdjusted: r.leaveRequest.noDocumentAdjusted,
        }
      : null,
    overtime: r.overtimeRequest
      ? {
          date: ymd(r.overtimeRequest.date),
          startTime: minutesToHm(r.overtimeRequest.startMinutes),
          endTime: minutesToHm(r.overtimeRequest.endMinutes),
          rawHours: Number(r.overtimeRequest.rawHours),
          weightedHours: Number(r.overtimeRequest.weightedHours),
          reason: r.overtimeRequest.reason,
        }
      : null,
    attendanceUpdate: r.attendanceUpdateRequest
      ? {
          date: ymd(r.attendanceUpdateRequest.date),
          kind: r.attendanceUpdateRequest.kind,
          checkIn: minutesToHm(r.attendanceUpdateRequest.checkIn),
          checkOut: minutesToHm(r.attendanceUpdateRequest.checkOut),
          reason: r.attendanceUpdateRequest.reason,
        }
      : null,
    loan: r.loanRequest ? await loanDetail(r, user) : null,
    // Only at Finance's own step: the override fields (amount, months, salary basis) shown before approving.
    loanFinanceDecision: r.type === "LOAN" && !!current && current.label === "Finance" && canActOnStep(user, r.employeeId, current, priorApproverIds(r.steps, current.order)),
    training: r.trainingRequest
      ? {
          programmeTitle: r.trainingRequest.programmeTitle,
          provider: r.trainingRequest.provider,
          trainingType: r.trainingRequest.trainingType,
          startDate: ymd(r.trainingRequest.startDate),
          endDate: ymd(r.trainingRequest.endDate),
          mode: r.trainingRequest.mode,
          location: r.trainingRequest.location,
          estimatedCost: Number(r.trainingRequest.estimatedCost),
          justification: r.trainingRequest.justification,
        }
      : null,
    currentStepLabel: current?.label ?? null,
    canAct: current ? canActOnStep(user, r.employeeId, current, priorApproverIds(r.steps, current.order)) : false,
    canResubmit: r.status === "RETURNED" && r.employeeId === user.id && !OWN_PAGE_TYPES.has(r.type),
    canCancel: r.type !== "TRAVEL" && !PERFORMANCE_TYPES.has(r.type) && (r.type === "MANPOWER" ? r.status === "PENDING" : ["PENDING", "RETURNED"].includes(r.status)) && r.employeeId === user.id,
    canReject: !PERFORMANCE_TYPES.has(r.type),
    performance: PERFORMANCE_TYPES.has(r.type) ? { scorecardId: (r.data as { scorecardId?: number }).scorecardId ?? null } : null,
    requisition: r.type === "MANPOWER" ? await requisitionDetail(r, user, current) : null,
    letterAvailable: r.type === "LETTER" && r.status === "APPROVED" && (r.employeeId === user.id || hasRole(user, "HR")),
    expense: r.expenseClaim
      ? {
          claimNumber: r.type === "EXPENSE" ? claimNumber(r.id, r.createdAt) : null,
          purpose: r.expenseClaim.purpose,
          totalClaimed: Number(r.expenseClaim.totalClaimed),
          totalApproved: round2(r.expenseClaim.lines.reduce((s, l) => s + lineApproved(l), 0)),
          lines: r.expenseClaim.lines.map((l) => ({
            id: l.id,
            date: ymd(l.date),
            kind: l.kind,
            quantity: l.quantity == null ? null : Number(l.quantity),
            rate: l.rate == null ? null : Number(l.rate),
            categoryId: l.categoryId,
            category: l.category?.name ?? KIND_LABELS[l.kind],
            accountingCode: l.category?.accountingCode ?? null,
            allowanceWarning: l.category?.allowanceWarning ?? false,
            description: l.description,
            amount: Number(l.amount),
            status: l.status,
            approvedAmount: lineApproved(l),
            financeReason: l.financeReason,
            noReceiptExplanation: l.noReceiptExplanation,
            allowanceJustification: l.allowanceJustification,
            lateJustification: l.lateJustification,
            receipt: l.receipt,
          })),
          paid: r.expenseClaim.paidAt
            ? {
                paidOn: r.expenseClaim.paidOn ? ymd(r.expenseClaim.paidOn) : null,
                method: r.expenseClaim.paymentMethod,
                reference: r.expenseClaim.paymentReference,
                paidBy: r.expenseClaim.paidBy?.fullName ?? null,
                paidAt: r.expenseClaim.paidAt,
              }
            : null,
        }
      : null,
    // Only Finance, at its own approval step, may reduce or reject single lines.
    canAdjustLines:
      (r.type === "EXPENSE" || r.type === "TRAVEL_SETTLEMENT") && !!current && current.approverRole === "FINANCE" &&
      canActOnStep(user, r.employeeId, current, priorApproverIds(r.steps, current.order)),
    canMarkPaid:
      (r.type === "EXPENSE" || r.type === "TRAVEL_SETTLEMENT") && r.status === "APPROVED" && !r.expenseClaim?.paidAt &&
      hasRole(user, "FINANCE") && r.employeeId !== user.id && (r.type === "EXPENSE" || (settlementToPay(r) ?? 0) > 0),
    settlement: r.expenseClaim?.travel
      ? {
          travelRequestId: r.expenseClaim.travel.requestId,
          route: `${r.expenseClaim.travel.origin} → ${r.expenseClaim.travel.destination}`,
          departDate: ymd(r.expenseClaim.travel.departDate),
          returnDate: ymd(r.expenseClaim.travel.returnDate),
          advancePaid: r.expenseClaim.travel.advancePaidAt ? Number(r.expenseClaim.travel.advanceRequested) : 0,
          toPay: settlementToPay(r),
        }
      : null,
    ...(r.travelRequest ? await travelDetail(r, user) : { travel: null }),
    assetRequest: r.assetRequest
      ? {
          categoryId: r.assetRequest.categoryId,
          category: r.assetRequest.category.name,
          reason: r.assetRequest.reason,
          neededBy: r.assetRequest.neededBy ? ymd(r.assetRequest.neededBy) : null,
          fulfilled: r.assetRequest.assignment
            ? { tag: r.assetRequest.assignment.asset.tag, name: r.assetRequest.assignment.asset.name, serialNumber: r.assetRequest.assignment.asset.serialNumber, issuedAt: r.assetRequest.assignment.issuedAt, issuedBy: r.assetRequest.assignment.issuedBy.fullName, assetId: r.assetRequest.assignment.asset.id }
            : null,
        }
      : null,
    canFulfil: r.type === "ASSET_REQUEST" && r.status === "APPROVED" && !r.assetRequest?.assignment && hasRole(user, "ADMIN"),
    resignation: r.resignation ? await resignationDetail(r, user, current) : null,
  });
});

/**
 * Loan / Salary Advance Policy: amounts visible to the employee, Finance, HR and Management; the Line
 * Manager (and anyone else on the chain) sees only that it exists and its status. Attendance is not an
 * automatic eligibility check (clause 4) — the current month's summary is shown to whoever can see the
 * request instead, the same figures the Line Manager already sees on Team/Attendance.
 */
async function loanDetail(r: Detail, user: AuthUser) {
  const l = r.loanRequest!;
  const canSeeAmounts = r.employeeId === user.id || hasRole(user, "HR", "FINANCE", "MANAGEMENT");
  const balance = outstandingBalance(l, l.instalments);
  const today = todayYmd();
  const attendanceSummary = (await monthlyAttendance(r.employeeId, Number(today.slice(0, 4)), Number(today.slice(5, 7)))).summary;
  if (!canSeeAmounts) return { monthsRequested: l.monthsRequested, facilityWithdrawn: !!l.facilityWithdrawnAt, attendanceSummary };
  return {
    amountRequested: Number(l.amountRequested),
    monthsRequested: l.monthsRequested,
    reason: l.reason,
    monthlySalaryAtRequest: l.monthlySalaryAtRequest == null ? null : Number(l.monthlySalaryAtRequest),
    salaryBasis: l.salaryBasis == null ? null : Number(l.salaryBasis),
    needsSalaryBasis: l.monthlySalaryAtRequest == null && l.salaryBasis == null,
    amountApproved: l.amountApproved == null ? null : Number(l.amountApproved),
    monthsApproved: l.monthsApproved,
    instalments: l.instalments.map((i) => ({ order: i.order, amount: Number(i.amount), recoveredAt: i.recoveredAt, recoveredBy: i.recoveredBy?.fullName ?? null })),
    outstandingBalance: balance,
    facilityWithdrawn: l.facilityWithdrawnAt ? { at: l.facilityWithdrawnAt, by: l.facilityWithdrawnBy?.fullName ?? null, note: l.facilityWithdrawnNote } : null,
    settledEarly: l.settledEarlyAt ? { at: l.settledEarlyAt, by: l.settledEarlyBy?.fullName ?? null, amount: l.settledEarlyAmount == null ? null : Number(l.settledEarlyAmount) } : null,
    attendanceSummary,
  };
}

/** Resignation details, and what the current approver must decide (early release, last working day). */
async function resignationDetail(r: Detail, user: AuthUser, current: Detail["steps"][number] | undefined) {
  const x = r.resignation!;
  const early = x.proposedLastDay < x.noticeEndDate;
  const canAct = !!current && canActOnStep(user, r.employeeId, current, priorApproverIds(r.steps, current.order));
  const isFinal = !!current && current.order === Math.max(...r.steps.map((s) => s.order));
  const hadLineManager = r.steps.some((s) => s.label === "Line Manager");
  const mayReleaseEarly = x.earlyReleaseRecommended === true || !hadLineManager;
  // Warn HR at approval time about the team and approvals the leaver still holds.
  const warning = r.status === "PENDING" && hasRole(user, "HR", "MANAGEMENT") && user.id !== r.employeeId
    ? handoverWarning(r.employee.fullName, await handoverFor(r.employeeId))
    : null;
  // Loan / Salary Advance Policy clause 6.2: HR is warned about an outstanding loan when approving an exit.
  const loanWarning = r.status === "PENDING" && hasRole(user, "HR", "MANAGEMENT") && user.id !== r.employeeId
    ? await outstandingLoanWarning(r.employeeId)
    : null;
  return {
    reason: x.reason,
    resignationDate: ymd(x.resignationDate),
    proposedLastDay: ymd(x.proposedLastDay),
    onProbation: x.onProbation,
    noticeDays: x.noticeDays,
    noticeEndDate: ymd(x.noticeEndDate),
    earlyRelease: early,
    earlyReleaseRecommended: x.earlyReleaseRecommended,
    mayReleaseEarly,
    exitCaseId: r.exitCase?.id ?? null,
    decision: canAct ? (isFinal ? "FINAL" : current!.label === "Line Manager" && early ? "LINE_MANAGER" : null) : null,
    defaultLastWorkingDay: ymd(early && !mayReleaseEarly ? x.noticeEndDate : x.proposedLastDay),
    handoverWarning: warning,
    loanWarning,
  };
}

requestsRouter.get("/:id/attachments/:attachmentId", async (req, res) => {
  const user = currentUser(req);
  const r = await loadForUser(Number(req.params.id), user);
  if (attachmentsHidden(r, user)) throw new HttpError(403, "Medical documents are visible to HR only");
  const att = r.attachments.find((a) => a.id === Number(req.params.attachmentId));
  if (!att) throw new HttpError(404, "Attachment not found");
  const file = absoluteUploadPath(att.path);
  if (!fs.existsSync(file)) throw new HttpError(404, "File is missing from storage");
  res.download(file, att.fileName);
});

requestsRouter.get("/:id/letter", async (req, res) => {
  const user = currentUser(req);
  const r = await loadForUser(Number(req.params.id), user);
  if (r.type !== "LETTER" || r.status !== "APPROVED") throw new HttpError(400, "The letter is available once the request is approved");
  if (r.employeeId !== user.id && !hasRole(user, "HR")) throw new HttpError(403, "You do not have access to this letter");
  const data = r.data as { letterType: keyof typeof LETTER_TYPES; addressedTo: string; purpose: string };
  const employee = await prisma.employee.findUniqueOrThrow({
    where: { id: r.employeeId },
    include: { department: { select: { name: true } } },
  });
  const finalStep = [...r.steps].reverse().find((s) => s.status === "APPROVED");
  const pdf = await letterPdf({
    letterType: data.letterType,
    reference: `EHB/HR/LTR/${r.createdAt.getUTCFullYear()}/${String(r.id).padStart(4, "0")}`,
    date: (finalStep?.actedAt ?? r.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }),
    addressedTo: data.addressedTo,
    purpose: data.purpose,
    approvedBy: finalStep?.actedBy?.fullName ?? "HR Department",
    employee,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${data.letterType.toLowerCase()}-letter-${r.id}.pdf"`);
  res.send(pdf);
});

/** A requisition's summary on its approval request, and whether this approver must confirm the budget. */
async function requisitionDetail(r: Detail, user: AuthUser, current: Detail["steps"][number] | undefined) {
  const req = await prisma.requisition.findFirst({
    where: { id: (r.data as { requisitionId?: number }).requisitionId ?? -1 },
    include: {
      department: { select: { name: true } }, reportsTo: { select: { fullName: true } },
      exitCase: { select: { employee: { select: { fullName: true, grade: true } } } }, replacesEmployee: { select: { fullName: true, grade: true } },
    },
  });
  if (!req) return null;
  const canAct = !!current && canActOnStep(user, r.employeeId, current, priorApproverIds(r.steps, current.order));
  const salary = canSeeSalary(user);
  const leaver = req.exitCase?.employee ?? req.replacesEmployee ?? null;
  const n = (v: { toString(): string } | null) => (v == null ? null : Number(v));
  return {
    id: req.id, title: req.title, department: req.department.name, headcount: req.headcount, grade: req.grade, employmentType: req.employmentType,
    reportsTo: req.reportsTo?.fullName ?? null, targetStartDate: ymd(req.targetStartDate), justification: req.justification, skills: req.skills,
    reason: req.reason, overHeadcount: req.overHeadcount, gradeChanged: req.gradeChanged,
    replaces: leaver ? { fullName: leaver.fullName, grade: leaver.grade } : null,
    suggestedSalary: salary || r.employeeId === user.id ? { min: n(req.suggestedSalaryMin), max: n(req.suggestedSalaryMax) } : null,
    budget: salary ? { min: n(req.salaryMin), max: n(req.salaryMax), note: req.budgetNote } : null,
    confirmBudget: canAct && !!current && BUDGET_STEP_LABELS.includes(current.label),
  };
}
