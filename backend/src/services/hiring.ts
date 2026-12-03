import { prisma } from "../lib/prisma.js";
import { getSettings, settingNumber } from "../lib/settings.js";
import { employeeIdsWithRole, notify } from "../lib/notify.js";
import { renderEmail } from "../lib/mailer.js";
import { enqueueEmail } from "../jobs/queue.js";
import { audit } from "../lib/audit.js";
import { todayYmd, toDate, ymd } from "../lib/dates.js";
import { HttpError } from "../middleware/error.js";
import { hasRole, type AuthUser } from "../middleware/auth.js";
import { FINANCE_STEP } from "./expenses.js";
import { bandFor, ratingScale } from "./performance.js";
import type { StepSpec } from "./approvals.js";
import { ensureDesignation } from "../modules/designations.js";
import { afterManagerChange, assertManagerAllowed } from "./reportingLine.js";
import type { ApplicationStage, Prisma, RequisitionStatus } from "../generated/prisma/client.js";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

export const STATUS_LABELS: Record<RequisitionStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Waiting for approval",
  APPROVED: "Approved, not posted",
  POSTED: "Posted",
  FILLED: "Filled",
  CANCELLED: "Cancelled",
};

export const STAGE_LABELS: Record<ApplicationStage, string> = {
  APPLIED: "Applied",
  SHORTLISTED: "Shortlisted",
  INTERVIEW: "Interview",
  OFFER: "Offer",
  HIRED: "Hired",
  NOT_SELECTED: "Not selected",
  WITHDRAWN: "Withdrawn",
};

/** Stages the hiring manager sees (HR sees all). */
export const SHORTLIST_STAGES: ApplicationStage[] = ["SHORTLISTED", "INTERVIEW", "OFFER", "HIRED"];
export const ACTIVE_STAGES: ApplicationStage[] = ["APPLIED", "SHORTLISTED", "INTERVIEW", "OFFER"];
/** Positions that still count against headcount. */
const OPEN_STATUSES: RequisitionStatus[] = ["SUBMITTED", "APPROVED", "POSTED"];

/** Salary figures are for HR, Finance and Management only. */
export const canSeeSalary = (user: AuthUser) => hasRole(user, "HR", "FINANCE", "MANAGEMENT");

/** Departments a person may raise requisitions for: HR any; HODs the ones they head; Line Managers their own. */
export async function departmentsFor(user: AuthUser) {
  if (hasRole(user, "HR")) return prisma.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  const me = await prisma.employee.findUniqueOrThrow({
    where: { id: user.id },
    select: { departmentId: true, headOf: { select: { id: true } }, _count: { select: { reports: { where: { status: "ACTIVE" } } } } },
  });
  const ids = new Set(me.headOf.map((d) => d.id));
  if (me.departmentId && (me._count.reports > 0 || hasRole(user, "LINE_MANAGER"))) ids.add(me.departmentId);
  return prisma.department.findMany({ where: { id: { in: [...ids] } }, orderBy: { name: "asc" }, select: { id: true, name: true } });
}

/** Positions filled so far. */
export const hiredCount = (db: Db, requisitionId: number) => db.jobApplication.count({ where: { requisitionId, stage: "HIRED" } });

/**
 * Headcount for a department: active staff, minus people leaving (open exit case), plus open positions.
 * `extra` is the requisition being checked (left out of the open positions).
 */
export async function headcountFor(departmentId: number, extra?: { id?: number; headcount: number }) {
  const dept = await prisma.department.findUniqueOrThrow({ where: { id: departmentId }, select: { name: true, approvedHeadcount: true } });
  const [active, leaving, open] = await Promise.all([
    prisma.employee.count({ where: { departmentId, status: "ACTIVE" } }),
    prisma.employee.count({ where: { departmentId, status: "ACTIVE", exits: { some: { status: "OPEN" } } } }),
    prisma.requisition.findMany({
      where: { departmentId, status: { in: OPEN_STATUSES }, ...(extra?.id ? { id: { not: extra.id } } : {}) },
      select: { id: true, headcount: true },
    }),
  ]);
  let openPositions = 0;
  for (const r of open) openPositions += Math.max(0, r.headcount - (await hiredCount(prisma, r.id)));
  const projected = active - leaving + openPositions + (extra?.headcount ?? 0);
  return {
    department: dept.name,
    approved: dept.approvedHeadcount,
    active, leaving, openPositions, projected,
    over: dept.approvedHeadcount != null && projected > dept.approvedHeadcount,
  };
}

export type Route = "FULL" | "REPLACEMENT" | "REPLACEMENT_GRADE";
export const ROUTE_LABELS: Record<Route, string> = {
  FULL: "New position or over headcount: Line Manager, HOD, Finance, Management, HR",
  REPLACEMENT: "Replacement, same grade, within headcount: Line Manager, HOD, HR",
  REPLACEMENT_GRADE: "Replacement with a different grade: Line Manager, HOD, Finance, HR",
};

export function routeFor(r: { reason: string; overHeadcount: boolean; gradeChanged: boolean }): Route {
  if (r.reason === "NEW" || r.overHeadcount) return "FULL";
  return r.gradeChanged ? "REPLACEMENT_GRADE" : "REPLACEMENT";
}

/**
 * The approval chain for a requisition. The hiring manager is the Line Manager step (skipped when they raised it);
 * the HOD of the requisition's department follows, with Management standing in when the requester is that HOD
 * (or there is none) unless the route already has a Management step.
 */
export async function requisitionChain(r: { requestedById: number; departmentId: number; reportsToId: number | null }, route: Route): Promise<StepSpec[]> {
  const dept = await prisma.department.findUniqueOrThrow({ where: { id: r.departmentId }, select: { hodId: true } });
  const management: StepSpec = { label: "Management", approver: "MANAGEMENT" };
  const chain: StepSpec[] = [{ label: "Line Manager", approver: "LINE_MANAGER", approverId: r.reportsToId }];
  if (dept.hodId && dept.hodId !== r.requestedById) chain.push({ label: "HOD", approver: "HOD", approverId: dept.hodId });
  else if (route !== "FULL") chain.push({ label: "Management (in place of HOD)", approver: "MANAGEMENT" });
  if (route !== "REPLACEMENT") chain.push(FINANCE_STEP);
  if (route === "FULL") chain.push(management);
  chain.push({ label: "HR", approver: "HR" });
  return chain;
}

/** Steps where Finance confirms the budget. */
export const BUDGET_STEP_LABELS = [FINANCE_STEP.label, FINANCE_STEP.fallback!.label];

/** Rules for applying to internal jobs (settings). */
export async function hiringRules() {
  const s = await getSettings();
  return {
    internalOnlyDays: Number(s["hiring.internalOnlyDays"]),
    minMonthsInRole: Number(s["hiring.minMonthsInRole"]),
    minPerformanceRating: settingNumber(s, "hiring.minPerformanceRating") ?? 0,
  };
}

const monthsBefore = (ymdStr: string, months: number) => {
  const d = toDate(ymdStr);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
};

/**
 * Employment Eligibility Policy §3/§10: does this employee hold a verified qualification acceptable for this
 * posting's stated minimum, or does a granted QualificationException cover this one (employee, posting) pair?
 * Shared by the slice 2 internal-application gate (qualificationProblem, behind a setting) and the slice 3
 * mandatory internship-conversion check (internshipConversionProblem, never gated) — the matching rule, the
 * higherDegreeSatisfiesBachelors setting and the exception lookup are the same either way.
 */
async function meetsQualification(
  employeeId: number,
  requisitionId: number,
  minimumQualification: "BACHELORS" | "PROFESSIONAL_CERTIFICATION",
  settings: Record<string, string>,
): Promise<boolean> {
  const excepted = await prisma.qualificationException.findUnique({ where: { employeeId_requisitionId: { employeeId, requisitionId } } });
  if (excepted) return true;
  const acceptableTypes: ("BACHELORS" | "HIGHER_DEGREE" | "PROFESSIONAL_CERTIFICATION")[] =
    minimumQualification === "BACHELORS"
      ? settings["hiring.higherDegreeSatisfiesBachelors"] === "1" ? ["BACHELORS", "HIGHER_DEGREE"] : ["BACHELORS"]
      : ["PROFESSIONAL_CERTIFICATION"];
  const met = await prisma.employeeQualification.findFirst({ where: { employeeId, type: { in: acceptableTypes }, completed: true, verifiedAt: { not: null } } });
  return !!met;
}

/**
 * Employment Eligibility Policy §10/§12, slice 2: whether this employee meets a specific posting's stated
 * minimum qualification. Off entirely unless `hiring.qualificationCheckEnabled` is on; NONE and OTHER are
 * never auto-blocked (OTHER stays a manual HR judgement — the requirement text is shown on the job, not
 * enforced here). A granted QualificationException clears this one posting only, no precedent for any other.
 * The message states only that the requirement is unmet, never which records the employee does or doesn't
 * have — safe because every caller checks the employee's own eligibility for themselves, never someone else's.
 */
async function qualificationProblem(employeeId: number, requisitionId: number, settings: Record<string, string>): Promise<string | null> {
  if (settings["hiring.qualificationCheckEnabled"] !== "1") return null;
  const r = await prisma.requisition.findUnique({ where: { id: requisitionId }, select: { minimumQualification: true } });
  if (!r || r.minimumQualification === "NONE" || r.minimumQualification === "OTHER") return null;
  if (await meetsQualification(employeeId, requisitionId, r.minimumQualification, settings)) return null;
  return r.minimumQualification === "BACHELORS"
    ? "This role requires a verified Bachelor's degree, which is not on your record"
    : "This role requires a verified professional certification, which is not on your record";
}

/**
 * Employment Eligibility Policy §8, slice 3: "the intern must have successfully completed the required degree
 * before EHB may issue an offer for permanent employment" — mandatory, and unlike qualificationProblem never
 * gated behind hiring.qualificationCheckEnabled (§8 states it outright, not as an optional check). "The
 * employee's position" is resolved from the requisition they were most recently hired through (external Add
 * employee or an internal move, both of which link a JobApplication to the employee); an intern with no such
 * link (e.g. marked an intern by hand for an older record) has no known minimum qualification to check, so
 * nothing is blocked here — HR and Management judge that case from the note alone, same as position
 * availability and performance.
 */
export async function internshipConversionProblem(employeeId: number): Promise<string | null> {
  const hire = await prisma.jobApplication.findFirst({ where: { hiredEmployeeId: employeeId }, orderBy: { updatedAt: "desc" }, select: { requisitionId: true } });
  if (!hire) return null;
  const r = await prisma.requisition.findUnique({ where: { id: hire.requisitionId }, select: { minimumQualification: true } });
  if (!r || r.minimumQualification === "NONE" || r.minimumQualification === "OTHER") return null;
  const settings = await getSettings();
  if (await meetsQualification(employeeId, hire.requisitionId, r.minimumQualification, settings)) return null;
  return r.minimumQualification === "BACHELORS"
    ? "The intern must have successfully completed the required degree, verified by HR, before being offered permanent employment"
    : "The intern must hold a verified professional certification before being offered permanent employment";
}

/** Why an employee may not apply for internal jobs right now (empty = eligible). Pass `requisitionId` to also
 *  check that specific posting's minimum qualification (§10); omit it for a blanket, not-job-specific check. */
export async function eligibilityProblems(employeeId: number, requisitionId?: number) {
  const settings = await getSettings();
  const rules = await hiringRules();
  const today = todayYmd();
  const emp = await prisma.employee.findUniqueOrThrow({
    where: { id: employeeId },
    select: { status: true, probationEndDate: true, joiningDate: true, roleSince: true, exits: { where: { status: "OPEN" }, select: { id: true } } },
  });
  const problems: string[] = [];
  if (emp.status !== "ACTIVE") problems.push("Only active employees can apply");
  if (emp.probationEndDate && ymd(emp.probationEndDate) >= today) problems.push(`You are on probation until ${ymd(emp.probationEndDate)}`);
  if (emp.exits.length) problems.push("Your exit is under way");
  const since = emp.roleSince ?? emp.joiningDate;
  if (rules.minMonthsInRole > 0 && since > monthsBefore(today, rules.minMonthsInRole)) {
    problems.push(`You need ${rules.minMonthsInRole} months in your current role (in it since ${ymd(since)})`);
  }
  if (rules.minPerformanceRating > 0) {
    const last = await prisma.scorecard.findFirst({
      where: { employeeId, stage: { in: ["COMPLETED", "APPEAL", "ACKNOWLEDGED"] }, finalScore: { not: null } },
      orderBy: { completedAt: "desc" },
    });
    if (last) {
      const scale = await ratingScale();
      const score = Number(last.finalScore);
      const rating = scale.bands.find((b) => score >= b.from)?.rating ?? 1;
      if (rating < rules.minPerformanceRating) {
        problems.push(`Your last performance rating (${bandFor(score, scale)}) is below the minimum of ${scale.labels[rules.minPerformanceRating]}`);
      }
    }
  }
  if (requisitionId != null) {
    const qualProblem = await qualificationProblem(employeeId, requisitionId, settings);
    if (qualProblem) problems.push(qualProblem);
  }
  return problems;
}

/** A posting employees can apply to today. */
export function internalOpen(r: { status: string; scope: string | null; closingDate: Date | null }) {
  return r.status === "POSTED" && (r.scope === "INTERNAL" || r.scope === "BOTH") && !!r.closingDate && ymd(r.closingDate) >= todayYmd();
}

/** HR may add external candidates once the internal-only window is over. */
export function externalOpen(r: { status: string; scope: string | null; externalFrom: Date | null }) {
  return r.status === "POSTED" && (r.scope === "EXTERNAL" || r.scope === "BOTH") && !!r.externalFrom && ymd(r.externalFrom) <= todayYmd();
}

/** Tells an applicant about a stage change: portal + email for employees; email for external candidates. */
export async function notifyApplicant(app: { id: number; employeeId: number | null; candidateName: string | null; candidateEmail: string | null }, title: string, stage: ApplicationStage) {
  const text: Partial<Record<ApplicationStage, string>> = {
    SHORTLISTED: `Good news: you have been shortlisted for ${title}. HR will be in touch about the next step.`,
    INTERVIEW: `You are invited to interview for ${title}. HR will confirm the time with you.`,
    OFFER: `We are pleased to offer you the position of ${title}. HR will share the details with you.`,
    HIRED: `Congratulations, you have been appointed as ${title}.`,
    NOT_SELECTED: `Thank you for your interest in ${title} and for the time you put into your application. After careful consideration we will not be taking your application further on this occasion. We appreciate your interest and encourage you to apply for future opportunities.`,
  };
  const body = text[stage];
  if (!body) return;
  const subject = stage === "NOT_SELECTED" ? `Your application for ${title}` : `${STAGE_LABELS[stage]}: ${title}`;
  if (app.employeeId) {
    await notify([app.employeeId], subject, body, "/hiring?tab=applications");
  } else if (app.candidateEmail) {
    const { text: t, html } = renderEmail(subject, `Dear ${app.candidateName ?? "candidate"}, ${body}`, null);
    await enqueueEmail({ to: app.candidateEmail, subject, text: t, html });
  }
}

/**
 * Marks a position filled once every place is taken; the remaining applicants are told politely that they were
 * not selected.
 */
export async function closeIfFilled(requisitionId: number, actorId: number) {
  const r = await prisma.requisition.findUniqueOrThrow({ where: { id: requisitionId } });
  if (r.status !== "POSTED" || (await hiredCount(prisma, r.id)) < r.headcount) return false;
  await prisma.requisition.update({ where: { id: r.id }, data: { status: "FILLED", closedAt: new Date(), closedById: actorId, closedReason: "All positions filled" } });
  await declineRemaining(r.id, r.title, actorId, "Position filled");
  await notify([r.requestedById, ...(r.reportsToId ? [r.reportsToId] : [])], `Position filled: ${r.title}`, `All ${r.headcount} position(s) for ${r.title} are filled.`, `/hiring/requisitions/${r.id}`);
  return true;
}

export async function declineRemaining(requisitionId: number, title: string, actorId: number, note: string) {
  const open = await prisma.jobApplication.findMany({ where: { requisitionId, stage: { in: ACTIVE_STAGES } } });
  for (const a of open) {
    await prisma.$transaction([
      prisma.jobApplication.update({ where: { id: a.id }, data: { stage: "NOT_SELECTED" } }),
      prisma.applicationEvent.create({ data: { applicationId: a.id, stage: "NOT_SELECTED", note, byId: actorId } }),
    ]);
    await notifyApplicant(a, title, "NOT_SELECTED");
  }
}

/**
 * An employee moves into the position: department, line manager, designation and grade change now, and their
 * time in role starts again. The manager they leave gets a DRAFT replacement requisition (not submitted).
 */
export async function moveInternally(applicationId: number, effectiveDate: string, actor: AuthUser) {
  const app = await prisma.jobApplication.findUniqueOrThrow({
    where: { id: applicationId },
    include: {
      requisition: true,
      employee: { select: { id: true, fullName: true, departmentId: true, managerId: true, designation: true, grade: true, department: { select: { name: true } } } },
    },
  });
  const emp = app.employee!;
  const r = app.requisition;
  const before = { departmentId: emp.departmentId, managerId: emp.managerId, designation: emp.designation, grade: emp.grade };
  // The position's reporting manager must pass the reporting-line rules (no loop, active, not the CEO's).
  if (r.reportsToId !== emp.managerId) await assertManagerAllowed(emp.id, r.reportsToId);
  // The position title joins HR's designation list if it is not on it yet (audited), so the move is never blocked.
  const designation = await ensureDesignation(prisma, r.title, actor.id, { requisitionId: r.id, applicationId: app.id });
  const draft = await prisma.$transaction(async (tx) => {
    await tx.employee.update({
      where: { id: emp.id },
      data: { departmentId: r.departmentId, managerId: r.reportsToId, designation, grade: r.grade ?? emp.grade, roleSince: toDate(effectiveDate), employmentType: r.employmentType },
    });
    await tx.jobApplication.update({ where: { id: app.id }, data: { stage: "HIRED", hiredEmployeeId: emp.id } });
    await tx.applicationEvent.create({ data: { applicationId: app.id, stage: "HIRED", note: `Internal move effective ${effectiveDate}`, byId: actor.id } });
    if (!before.departmentId) return null;
    const hrFallback = (await employeeIdsWithRole("HR"))[0] ?? actor.id;
    return tx.requisition.create({
      data: {
        status: "DRAFT", requestedById: before.managerId ?? hrFallback, departmentId: before.departmentId, title: before.designation ?? "Replacement",
        grade: before.grade, reason: "REPLACEMENT", replacesEmployeeId: emp.id, reportsToId: before.managerId, targetStartDate: toDate(effectiveDate),
        justification: `Replacement for ${emp.fullName}, who moved to ${r.title} on ${effectiveDate}.`,
      },
    });
  });
  // Pending Line Manager approvals follow the employee to the new manager, as on HR's Employment card. No
  // separate reporting-line notification: the move already tells the employee (hired) and the old manager
  // (draft replacement), and the new manager is the position's reporting manager, who approved the requisition.
  if (r.reportsToId !== before.managerId) await afterManagerChange(emp.id, before.managerId, r.reportsToId, actor.id, { moveApprovals: true, source: "internal move" });
  await audit(actor.id, "INTERNAL_MOVE", "Employee", emp.id, { requisitionId: r.id, from: before, to: { departmentId: r.departmentId, managerId: r.reportsToId, designation }, effectiveDate });
  await notifyApplicant(app, r.title, "HIRED");
  if (draft) {
    await notify(
      [draft.requestedById],
      `Draft replacement: ${draft.title}`,
      `${emp.fullName} moves to ${r.title} on ${effectiveDate}. A draft replacement requisition for their role is ready for you to review and submit (it has not been submitted).`,
      `/hiring/requisitions/${draft.id}`,
    );
  }
  await closeIfFilled(r.id, actor.id);
  return draft?.id ?? null;
}

/** External candidate becomes an employee (called after Add employee created them). */
export async function hiredExternally(tx: Tx, applicationId: number, employeeId: number, actorId: number) {
  await tx.jobApplication.update({ where: { id: applicationId }, data: { stage: "HIRED", hiredEmployeeId: employeeId } });
  await tx.applicationEvent.create({ data: { applicationId, stage: "HIRED", note: "Employee record created", byId: actorId } });
}

/** Checks an external candidate can be hired through Add employee; returns what to pre-fill. */
export async function externalHireContext(applicationId: number) {
  const app = await prisma.jobApplication.findUnique({ where: { id: applicationId }, include: { requisition: true } });
  if (!app || app.employeeId) throw new HttpError(400, "Only external candidates are hired through Add employee; internal applicants are moved from the position");
  if (!ACTIVE_STAGES.includes(app.stage)) throw new HttpError(400, `This candidate is ${STAGE_LABELS[app.stage].toLowerCase()}`);
  if (app.requisition.status !== "POSTED") throw new HttpError(400, "This position is no longer open");
  return app;
}

/**
 * At its approval step Finance must confirm the budget (salary range); the requester's figures are a suggestion.
 * Runs inside the approval transaction.
 */
export async function manpowerStepApproved(
  tx: Tx,
  ctx: { requestId: number; type: string; step: { label: string } },
  body: { salaryMin?: number; salaryMax?: number; budgetNote?: string },
  approverId: number,
) {
  if (ctx.type !== "MANPOWER" || !BUDGET_STEP_LABELS.includes(ctx.step.label)) return;
  const { salaryMin, salaryMax } = body;
  if (!salaryMin || !salaryMax) throw new HttpError(400, "Confirm the budget: enter the salary range (minimum and maximum) before approving");
  if (salaryMin <= 0 || salaryMax <= 0 || salaryMin > salaryMax) throw new HttpError(400, "The salary range must be positive, with the minimum not above the maximum");
  await tx.requisition.update({
    where: { requestId: ctx.requestId },
    data: { salaryMin, salaryMax, budgetNote: body.budgetNote?.trim() || null, budgetConfirmedById: approverId, budgetConfirmedAt: new Date() },
  });
}

/** Final approval (HR): ready to post. */
export async function manpowerApproved(tx: Tx, requestId: number) {
  await tx.requisition.update({ where: { requestId }, data: { status: "APPROVED" } });
}

/**
 * Employment Eligibility Policy §12: Management's final approval grants the exception — clearing only this
 * one (employee, position) pair, never a precedent for anyone else. The grant itself gets its own audit entry
 * (§13), and the employee is told only that their application can proceed — never the note or reason.
 */
export async function qualificationExceptionApproved(tx: Tx, requestId: number, approverId: number) {
  const request = await tx.request.findUniqueOrThrow({ where: { id: requestId } });
  const data = request.data as { employeeId: number; employeeName: string; requisitionId: number; jobTitle: string; note: string };
  const created = await tx.qualificationException.create({
    data: { employeeId: data.employeeId, requisitionId: data.requisitionId, requestId, grantedById: approverId, note: data.note },
  });
  await audit(approverId, "GRANT", "QualificationException", created.id, { employeeId: data.employeeId, requisitionId: data.requisitionId });
  await notify([data.employeeId], `You can now apply: ${data.jobTitle}`, `Your application for ${data.jobTitle} can now proceed.`, "/hiring");
}

/**
 * Employment Eligibility Policy §9, slice 3: Management's final approval of an HR-raised internship extension
 * — a new end date and reason, recorded as history; it creates no entitlement to anything further (§9).
 */
export async function internshipExtensionApproved(tx: Tx, requestId: number, approverId: number) {
  const request = await tx.request.findUniqueOrThrow({ where: { id: requestId } });
  const data = request.data as { employeeId: number; employeeName: string; managerId: number | null; newEndDate: string; reason: string };
  const before = await tx.employee.findUniqueOrThrow({ where: { id: data.employeeId }, select: { internshipEndDate: true } });
  await tx.employee.update({ where: { id: data.employeeId }, data: { internshipEndDate: toDate(data.newEndDate) } });
  await tx.internshipDecision.create({
    data: {
      employeeId: data.employeeId, kind: "EXTENDED", previousInternshipEndDate: before.internshipEndDate,
      newInternshipEndDate: toDate(data.newEndDate), reason: data.reason, requestId, decidedById: approverId,
    },
  });
  await audit(approverId, "EXTEND_INTERNSHIP", "Employee", data.employeeId, {
    internshipEndDate: { from: before.internshipEndDate ? ymd(before.internshipEndDate) : null, to: data.newEndDate },
  } as Prisma.InputJsonValue);
  const title = "Internship extended";
  const body = `${data.employeeName}'s internship has been extended to ${data.newEndDate}.`;
  await notify([data.employeeId], title, body, "/profile");
  if (data.managerId) await notify([data.managerId], title, body, "/team");
}

/**
 * Employment Eligibility Policy §8, slice 3: Management's final approval of an HR-raised conversion to
 * permanent employment. The internship end date no longer applies once converted (the same "empty = not
 * applicable" pattern probation's confirmation uses for probationEndDate).
 */
export async function internshipConversionApproved(tx: Tx, requestId: number, approverId: number) {
  const request = await tx.request.findUniqueOrThrow({ where: { id: requestId } });
  const data = request.data as { employeeId: number; employeeName: string; managerId: number | null };
  const before = await tx.employee.findUniqueOrThrow({ where: { id: data.employeeId }, select: { employmentType: true, internshipEndDate: true } });
  await tx.employee.update({ where: { id: data.employeeId }, data: { employmentType: "PERMANENT", internshipEndDate: null } });
  await tx.internshipDecision.create({
    data: { employeeId: data.employeeId, kind: "CONVERTED", previousInternshipEndDate: before.internshipEndDate, requestId, decidedById: approverId },
  });
  await audit(approverId, "CONVERT_TO_PERMANENT", "Employee", data.employeeId, {
    employmentType: { from: before.employmentType, to: "PERMANENT" },
  } as Prisma.InputJsonValue);
  const title = "Converted to permanent employment";
  const body = `${data.employeeName} has been converted to permanent employment.`;
  await notify([data.employeeId], title, body, "/profile");
  if (data.managerId) await notify([data.managerId], title, body, "/team");
}

/** HR's (and, unlike probation history, the employee's own) view of an intern's decision history. */
export async function internshipHistory(employeeId: number) {
  const rows = await prisma.internshipDecision.findMany({
    where: { employeeId },
    include: { decidedBy: { select: { fullName: true } } },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((d) => ({
    id: d.id, kind: d.kind,
    previousInternshipEndDate: d.previousInternshipEndDate ? ymd(d.previousInternshipEndDate) : null,
    newInternshipEndDate: d.newInternshipEndDate ? ymd(d.newInternshipEndDate) : null,
    reason: d.reason, decidedBy: d.decidedBy.fullName, at: d.createdAt,
  }));
}

/** After an action on a requisition's approval request: returned → back to a draft; rejected or withdrawn → cancelled. */
export async function manpowerActed(requestId: number, action: "approve" | "reject" | "return" | "cancel", actorId: number) {
  const request = await prisma.request.findUniqueOrThrow({ where: { id: requestId }, select: { status: true } });
  const r = await prisma.requisition.findUnique({ where: { requestId } });
  if (!r) return;
  const comment = (await prisma.requestAction.findFirst({ where: { requestId }, orderBy: { createdAt: "desc" } }))?.comment ?? null;
  if (action === "return" && request.status === "RETURNED") {
    await prisma.requisition.update({ where: { id: r.id }, data: { status: "DRAFT", requestId: null } });
  } else if ((action === "reject" && request.status === "REJECTED") || (action === "cancel" && request.status === "CANCELLED")) {
    await prisma.requisition.update({
      where: { id: r.id },
      data: { status: "CANCELLED", closedAt: new Date(), closedById: actorId, closedReason: action === "reject" ? `Rejected: ${comment ?? ""}` : "Withdrawn by the requester" },
    });
  } else if (action === "approve" && request.status === "APPROVED") {
    await notify(
      (await employeeIdsWithRole("HR")).filter((id) => id !== r.requestedById),
      `Approved, ready to post: ${r.title}`,
      `The requisition for ${r.title} is approved. Post it as an internal and/or external job.`,
      `/hiring/requisitions/${r.id}`,
    );
  }
}
