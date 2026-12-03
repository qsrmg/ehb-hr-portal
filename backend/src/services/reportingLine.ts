import { prisma } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { notify } from "../lib/notify.js";
import { getSettings } from "../lib/settings.js";
import { HttpError } from "../middleware/error.js";

/**
 * The reporting line: one Line Manager per employee (Employee.managerId). Every path that sets a manager
 * (HR's Employment card and the general employee edit, Add employee, the Excel import, a hiring internal move)
 * goes through assertManagerAllowed, so the same four rules hold everywhere:
 *   1. nobody is their own Line Manager;
 *   2. the Line Manager must be active;
 *   3. no loops: the new manager may not report (directly or through others) to the employee;
 *   4. the CEO (chosen by HR in Settings, "org.ceoEmployeeId") has no Line Manager.
 * A change of manager then runs afterManagerChange: the new manager gets the Line Manager role if missing
 * (roles are never removed automatically), pending Line Manager approvals and an open exit clearance card
 * move to the new manager unless HR opts out, and one "Line Manager changed" audit entry records it all.
 */

type Person = { id: number; fullName: string };

export async function ceoEmployeeId(): Promise<number | null> {
  const raw = (await getSettings())["org.ceoEmployeeId"].trim();
  return raw ? Number(raw) : null;
}

/** Everyone below the employee in the reporting line (any status). Cycle-safe for data saved before the rules. */
export async function subtreeIds(employeeId: number): Promise<Set<number>> {
  const below = new Set<number>();
  let frontier = [employeeId];
  while (frontier.length) {
    const rows = await prisma.employee.findMany({ where: { managerId: { in: frontier } }, select: { id: true } });
    frontier = rows.map((r) => r.id).filter((id) => id !== employeeId && !below.has(id));
    for (const id of frontier) below.add(id);
  }
  return below;
}

/** The people above the employee, nearest first. Stops at a loop in older data rather than spinning. */
export async function managersAbove(employeeId: number): Promise<(Person & { designation: string | null; managerId: number | null })[]> {
  const chain: (Person & { designation: string | null; managerId: number | null })[] = [];
  const seen = new Set([employeeId]);
  let next = (await prisma.employee.findUnique({ where: { id: employeeId }, select: { managerId: true } }))?.managerId ?? null;
  while (next && !seen.has(next)) {
    seen.add(next);
    const m = await prisma.employee.findUnique({ where: { id: next }, select: { id: true, fullName: true, designation: true, managerId: true } });
    if (!m) break;
    chain.push(m);
    next = m.managerId;
  }
  return chain;
}

/**
 * Throws a 400 with a plain explanation when `managerId` may not be `employeeId`'s Line Manager. `employeeId`
 * is null for someone not created yet (Add employee, a new import row before linking): only rule 2 applies.
 * An empty manager is always allowed.
 */
export async function assertManagerAllowed(employeeId: number | null, managerId: number | null | undefined): Promise<void> {
  if (managerId == null) return;
  if (employeeId != null && managerId === employeeId) throw new HttpError(400, "An employee cannot be their own Line Manager. Choose someone else.");
  const manager = await prisma.employee.findUnique({ where: { id: managerId }, select: { id: true, fullName: true, status: true, managerId: true } });
  if (!manager) throw new HttpError(400, "The selected Line Manager does not exist. Choose an active employee.");
  if (manager.status !== "ACTIVE") throw new HttpError(400, `${manager.fullName} is inactive, so they cannot be a Line Manager. Choose an active employee.`);
  if (employeeId == null) return;
  const employee = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { fullName: true } });
  if ((await ceoEmployeeId()) === employeeId) {
    throw new HttpError(400, `${employee.fullName} is the CEO (set in Settings), so they have no Line Manager. Leave Line Manager empty.`);
  }
  // Walk up from the proposed manager; reaching the employee means the change would close a loop.
  const via: string[] = [];
  const seen = new Set<number>([manager.id]);
  let next = manager.managerId;
  while (next) {
    if (next === employeeId) {
      const through = via.length ? ` (through ${via.join(", ")})` : "";
      throw new HttpError(400, `${manager.fullName} reports to ${employee.fullName}${through}, so ${employee.fullName} cannot report to ${manager.fullName}. Choose someone outside ${employee.fullName}'s team.`);
    }
    if (seen.has(next)) break;
    seen.add(next);
    const up = await prisma.employee.findUnique({ where: { id: next }, select: { fullName: true, managerId: true } });
    if (!up) break;
    via.push(up.fullName);
    next = up.managerId;
  }
}

export type StepItem = { stepId: number; requestId: number; title: string; label: string; approver: string | null };
export type KeptStep = StepItem & { reason: string };
export type ManagerChangePlan = {
  move: StepItem[];
  keep: KeptStep[];
  clearance: { clearanceId: number; exitCaseId: number; move: boolean } | null;
};

const OPEN_REQUEST = { in: ["PENDING", "RETURNED"] as ("PENDING" | "RETURNED")[] };

/**
 * What a change of Line Manager would do to the employee's open requests (and an open exit clearance card).
 * Moved: "Line Manager" steps, pending or still waiting, that are with the old manager. Kept (and listed with
 * a reason): HOD and other named-person steps, role steps (HR, Finance…), a step on a request the new manager
 * has already approved a step of, or already has a later step on, a manpower requisition (its Line Manager
 * step is the position's reporting manager, not the requester's), and everything when there is no new manager.
 */
export async function planManagerChange(employeeId: number, oldManagerId: number | null, newManagerId: number | null): Promise<ManagerChangePlan> {
  const plan: ManagerChangePlan = { move: [], keep: [], clearance: null };
  if (oldManagerId === newManagerId) return plan;
  const steps = await prisma.requestStep.findMany({
    where: { status: { in: ["PENDING", "WAITING"] }, request: { employeeId, status: OPEN_REQUEST } },
    orderBy: [{ requestId: "asc" }, { order: "asc" }],
    include: {
      approver: { select: { fullName: true } },
      request: { select: { id: true, title: true, type: true, steps: { select: { id: true, approverId: true, actedById: true } } } },
    },
  });
  for (const s of steps) {
    const item: StepItem = { stepId: s.id, requestId: s.request.id, title: s.request.title, label: s.label, approver: s.approver?.fullName ?? s.approverRole ?? null };
    if (s.approverId == null) { plan.keep.push({ ...item, reason: `${s.label} step: goes to everyone with that role, so a new Line Manager does not change it` }); continue; }
    const lineManagerStep = s.label === "Line Manager" && s.approverId === oldManagerId;
    if (!lineManagerStep) { plan.keep.push({ ...item, reason: `${s.label} step: assigned to ${item.approver} for another reason (for example the department's HOD), so it stays` }); continue; }
    if (s.request.type === "MANPOWER") { plan.keep.push({ ...item, reason: "Manpower requisition: this step is the position's reporting manager, not the requester's Line Manager" }); continue; }
    if (newManagerId == null) { plan.keep.push({ ...item, reason: "No new Line Manager: the step stays with the old one" }); continue; }
    if (s.request.steps.some((o) => o.actedById === newManagerId)) { plan.keep.push({ ...item, reason: "The new Line Manager has already approved an earlier step of this request" }); continue; }
    if (s.request.steps.some((o) => o.id !== s.id && o.approverId === newManagerId)) { plan.keep.push({ ...item, reason: "The new Line Manager already has another step on this request" }); continue; }
    plan.move.push(item);
  }
  if (oldManagerId != null) {
    const card = await prisma.exitClearance.findFirst({
      where: { area: "LINE_MANAGER", status: "PENDING", approverId: oldManagerId, case: { status: "OPEN", employeeId } },
      select: { id: true, caseId: true },
    });
    if (card) plan.clearance = { clearanceId: card.id, exitCaseId: card.caseId, move: newManagerId != null };
  }
  return plan;
}

export type ManagerChangeResult = { moved: StepItem[]; kept: KeptStep[]; clearanceMoved: boolean; roleGranted: boolean };

/**
 * Runs after the employee's managerId has been saved. `moveApprovals` is HR's tickbox (on by default): when
 * off, every step and the clearance card stay with the old manager and are listed as kept.
 */
export async function afterManagerChange(
  employeeId: number, oldManagerId: number | null, newManagerId: number | null, actorId: number, opts: { moveApprovals: boolean; source: string },
): Promise<ManagerChangeResult> {
  const plan = await planManagerChange(employeeId, oldManagerId, newManagerId);
  const moved = opts.moveApprovals ? plan.move : [];
  const kept = opts.moveApprovals ? plan.keep : [...plan.keep, ...plan.move.map((s) => ({ ...s, reason: "HR chose to leave pending approvals with the old Line Manager" }))];
  const clearanceMoved = Boolean(opts.moveApprovals && plan.clearance?.move);
  let roleGranted = false;
  await prisma.$transaction(async (tx) => {
    if (newManagerId != null) {
      const m = await tx.employee.findUniqueOrThrow({ where: { id: newManagerId }, select: { roles: true } });
      if (!m.roles.includes("LINE_MANAGER")) {
        await tx.employee.update({ where: { id: newManagerId }, data: { roles: { push: "LINE_MANAGER" } } });
        roleGranted = true;
      }
    }
    if (moved.length) await tx.requestStep.updateMany({ where: { id: { in: moved.map((s) => s.stepId) } }, data: { approverId: newManagerId } });
    if (clearanceMoved) await tx.exitClearance.update({ where: { id: plan.clearance!.clearanceId }, data: { approverId: newManagerId } });
  });
  await audit(actorId, "LINE_MANAGER_CHANGED", "Employee", employeeId, {
    from: oldManagerId, to: newManagerId, source: opts.source, moveApprovals: opts.moveApprovals,
    movedSteps: moved.map((s) => s.stepId), keptSteps: kept.map((s) => ({ stepId: s.stepId, reason: s.reason })),
    clearanceMoved, ...(plan.clearance && !clearanceMoved ? { clearanceKept: plan.clearance.clearanceId } : {}), roleGranted,
  });
  return { moved, kept, clearanceMoved, roleGranted };
}

/**
 * Tells the people concerned about a change of Line Manager and/or department, in-app and by email, with no
 * request details: the employee; for a manager change the new and the old manager; for a department change
 * alone, the employee's (unchanged) Line Manager. A grade change is audit-logged only and never notified.
 */
export async function notifyEmploymentChange(
  employee: { id: number; fullName: string; managerId: number | null },
  change: { manager?: { from: Person | null; to: Person | null }; department?: { from: string | null; to: string | null } },
) {
  const parts: string[] = [];
  if (change.manager) parts.push(`Line Manager: ${change.manager.from?.fullName ?? "none"} → ${change.manager.to?.fullName ?? "none"}`);
  if (change.department) parts.push(`department: ${change.department.from ?? "none"} → ${change.department.to ?? "none"}`);
  if (!parts.length) return;
  const what = parts.join("; ");
  await notify([employee.id], "Your reporting line has changed", `HR updated your record (${what}).`, "/profile");
  const managers = change.manager
    ? [change.manager.to?.id, change.manager.from?.id]
    : [employee.managerId];
  const others = managers.filter((id): id is number => id != null && id !== employee.id);
  if (others.length) await notify(others, `Reporting line changed: ${employee.fullName}`, `HR updated ${employee.fullName}'s record (${what}).`, "/team");
}
