// Code of Conduct §19 (Employment of Relatives), effective 5 October 2026. See DECISIONS.md.
import { prisma } from "../lib/prisma.js";
import { getSettings } from "../lib/settings.js";
import { employeeIdsWithRole, notify } from "../lib/notify.js";
import type { RelativeConflictKind, RelativeRelationship } from "../generated/prisma/client.js";
import { hasRole, type AuthUser } from "../middleware/auth.js";

export const RELATIONSHIP_LABELS: Record<RelativeRelationship, string> = {
  PARENT: "Parent",
  GRANDPARENT: "Grandparent",
  IN_LAW: "In-law",
  SPOUSE_OR_PARTNER: "Spouse or domestic partner",
  COUSIN: "Cousin",
  CHILD: "Child",
  GRANDCHILD: "Grandchild",
  SIBLING: "Sibling",
  UNCLE_OR_AUNT: "Uncle or aunt",
  NIECE_OR_NEPHEW: "Niece or nephew",
  STEPPARENT: "Stepparent",
  STEPCHILD: "Stepchild",
  ADOPTED_CHILD: "Adopted child",
  OTHER: "Other",
};

/**
 * The clause's relationship pairs are not all symmetric (parent/child); this is a best-effort label for
 * the OTHER side of a declared pair, used only for display when the relative is also a registered
 * employee — the declaration itself is never duplicated (clause 19, slice 1: "shown once").
 */
const REVERSE: Record<RelativeRelationship, RelativeRelationship> = {
  PARENT: "CHILD",
  CHILD: "PARENT",
  GRANDPARENT: "GRANDCHILD",
  GRANDCHILD: "GRANDPARENT",
  IN_LAW: "IN_LAW",
  SPOUSE_OR_PARTNER: "SPOUSE_OR_PARTNER",
  COUSIN: "COUSIN",
  SIBLING: "SIBLING",
  UNCLE_OR_AUNT: "NIECE_OR_NEPHEW",
  NIECE_OR_NEPHEW: "UNCLE_OR_AUNT",
  STEPPARENT: "STEPCHILD",
  STEPCHILD: "STEPPARENT",
  ADOPTED_CHILD: "PARENT",
  OTHER: "OTHER",
};
export const reverseRelationship = (r: RelativeRelationship) => REVERSE[r];

export async function relativesRules() {
  const s = await getSettings();
  return { reminderEnabled: s["relatives.reminderEnabled"] === "1" };
}

/** "Head HR": the HOD of a department, who also holds the HR role — clause 19's final paragraph names this
 * role specifically, distinct from any HR user. */
export async function headHrIds() {
  const rows = await prisma.department.findMany({ where: { hodId: { not: null } }, select: { hod: { select: { id: true, roles: true } } } });
  return rows.filter((r) => r.hod?.roles.includes("HR")).map((r) => r.hod!.id);
}

/** The HOD(s) of either employee's department — the conflict may span two departments. */
async function relevantHodIds(employeeAId: number, employeeBId: number) {
  const emps = await prisma.employee.findMany({
    where: { id: { in: [employeeAId, employeeBId] } },
    select: { department: { select: { hodId: true } } },
  });
  return [...new Set(emps.map((e) => e.department?.hodId).filter((id): id is number => id != null))];
}

/** Walks up the management chain from `fromId`; true if `targetId` appears anywhere above (bounded depth). */
async function managerChainIncludes(fromId: number, targetId: number, maxDepth = 12): Promise<boolean> {
  let currentId: number | null = fromId;
  for (let i = 0; i < maxDepth && currentId; i++) {
    const emp: { managerId: number | null } | null = await prisma.employee.findUnique({ where: { id: currentId }, select: { managerId: true } });
    if (!emp?.managerId) return false;
    if (emp.managerId === targetId) return true;
    currentId = emp.managerId;
  }
  return false;
}

/** Clause 19a: a reporting-line conflict, directly or up the chain, via managerId or department hodId. */
async function reportingLineConflict(aId: number, bId: number): Promise<boolean> {
  if (await managerChainIncludes(aId, bId)) return true;
  if (await managerChainIncludes(bId, aId)) return true;
  const [a, b] = await Promise.all([
    prisma.employee.findUnique({ where: { id: aId }, select: { department: { select: { hodId: true } } } }),
    prisma.employee.findUnique({ where: { id: bId }, select: { department: { select: { hodId: true } } } }),
  ]);
  if (a?.department?.hodId === bId) return true;
  if (b?.department?.hodId === aId) return true;
  return false;
}

const DISCRIMINATION_FREE_STATEMENT =
  "This decision was made without regard to gender, job level or designation, as required by the Code of Conduct §19.";
export { DISCRIMINATION_FREE_STATEMENT };

/**
 * Detects conflicts for one declared pair (only possible once the relative is a registered employee) and
 * notifies HR plus the relevant Head(s) of Department for any newly-opened conflict. Idempotent: never
 * duplicates a conflict of the same kind that is still OPEN or already resolved for this declaration.
 */
export async function detectConflicts(declarationId: number) {
  const d = await prisma.relativeDeclaration.findUnique({
    where: { id: declarationId },
    include: { employee: { select: { id: true, fullName: true, departmentId: true, joiningDate: true } }, relativeEmployee: { select: { id: true, fullName: true, departmentId: true, joiningDate: true } } },
  });
  if (!d || !d.relativeEmployee) return [];
  const a = d.employee;
  const b = d.relativeEmployee;
  const existing = await prisma.relativeConflict.findMany({ where: { declarationId } });
  const already = (kind: RelativeConflictKind) => existing.some((c) => c.kind === kind);
  const opened: { kind: RelativeConflictKind; employeeAId: number; employeeBId: number }[] = [];

  if (!already("REPORTING_LINE") && (await reportingLineConflict(a.id, b.id))) {
    opened.push({ kind: "REPORTING_LINE", employeeAId: a.id, employeeBId: b.id });
  }
  // Clause 19c: a NEW employee cannot be in the same department as a relative — only when one joined after
  // the other (two relatives who joined together, or either one with no department, is not a conflict here).
  if (!already("SAME_DEPARTMENT") && a.departmentId != null && a.departmentId === b.departmentId && a.joiningDate.getTime() !== b.joiningDate.getTime()) {
    const newerId = a.joiningDate > b.joiningDate ? a.id : b.id;
    const olderId = newerId === a.id ? b.id : a.id;
    opened.push({ kind: "SAME_DEPARTMENT", employeeAId: olderId, employeeBId: newerId });
  }

  const created = [];
  for (const o of opened) {
    const conflict = await prisma.relativeConflict.create({ data: { declarationId, ...o } });
    created.push(conflict);
    const hods = await relevantHodIds(o.employeeAId, o.employeeBId);
    await notify(
      await employeeIdsWithRole("HR"),
      `Relatives conflict: ${a.fullName} and ${b.fullName}`,
      `A ${o.kind === "REPORTING_LINE" ? "reporting-line" : "same-department"} conflict was found between ${a.fullName} and ${b.fullName} (Code of Conduct §19). Review it on the Relatives page.`,
      "/admin/relatives",
    );
    if (hods.length) {
      await notify(
        hods,
        `Relatives conflict in your department`,
        `A ${o.kind === "REPORTING_LINE" ? "reporting-line" : "same-department"} conflict was found between ${a.fullName} and ${b.fullName}. HR and you will need to agree a resolution.`,
        "/admin/relatives",
      );
    }
  }
  return created;
}

/** Re-checks every declaration naming this employee (either side) — called after a manager/department change. */
export async function rescanEmployee(employeeId: number) {
  const declarations = await prisma.relativeDeclaration.findMany({
    where: { OR: [{ employeeId }, { relativeEmployeeId: employeeId }] },
    select: { id: true },
  });
  for (const d of declarations) await detectConflicts(d.id);
}

/**
 * Privacy (clause 19, slice 4): the two people involved, HR, Management and the relevant HOD see full
 * details. A Line Manager sees only that a conflict exists on their own team, never the relationship,
 * unless they are themselves one of the two people.
 */
type RelativeMatch = { employeeId: number; fullName: string; exact: boolean };

/**
 * Clause 19b: declared relatives of this candidate who are, or might be, an existing employee.
 * `exact` (matched by employee id, an internal applicant) is enforced as a hard block on interview
 * feedback from that specific employee — there is no "hiring committee" roster in this portal to remove
 * them from, so the block is applied at the one concrete action that exists. A name-only match (an
 * external candidate with no linked employee record) is shown as a warning only and never blocks anything:
 * names can coincide, and blocking HR on an unreliable match would be worse than a false negative.
 */
export async function relativeMatchesFor(candidate: { employeeId: number | null; candidateName: string | null }): Promise<RelativeMatch[]> {
  if (candidate.employeeId) {
    const rows = await prisma.relativeDeclaration.findMany({
      where: { OR: [{ employeeId: candidate.employeeId }, { relativeEmployeeId: candidate.employeeId }] },
      select: { employeeId: true, relativeEmployeeId: true, employee: { select: { fullName: true } }, relativeEmployee: { select: { fullName: true } } },
    });
    return rows.flatMap((r) => {
      const otherId = r.employeeId === candidate.employeeId ? r.relativeEmployeeId : r.employeeId;
      const otherName = r.employeeId === candidate.employeeId ? r.relativeEmployee?.fullName : r.employee.fullName;
      return otherId ? [{ employeeId: otherId, fullName: otherName ?? "", exact: true }] : [];
    });
  }
  if (candidate.candidateName) {
    const rows = await prisma.relativeDeclaration.findMany({
      where: { relativeName: { equals: candidate.candidateName, mode: "insensitive" }, relativeEmployeeId: null },
      select: { employeeId: true, employee: { select: { fullName: true } } },
    });
    return rows.map((r) => ({ employeeId: r.employeeId, fullName: r.employee.fullName, exact: false }));
  }
  return [];
}

/** Daily reminder (off by default — relatives.reminderEnabled) for employees who have neither declared a
 * relative nor confirmed they have none, and whose declaration HR has not separately marked as collected. */
export async function notifyRelativesDeclarationDue() {
  if (!(await relativesRules()).reminderEnabled) return 0;
  const employees = await prisma.employee.findMany({
    where: { status: "ACTIVE", relativesConfirmedNoneAt: null, relativesDeclarationCollectedAt: null },
    select: { id: true },
  });
  let count = 0;
  for (const e of employees) {
    const hasAny = await prisma.relativeDeclaration.count({ where: { OR: [{ employeeId: e.id }, { relativeEmployeeId: e.id }] } });
    if (hasAny) continue;
    await notify([e.id], "Relatives declaration", "Please confirm on your profile whether you have any relatives working at EHB, or applying for a role, per the Code of Conduct.", "/profile");
    count++;
  }
  return count;
}

export async function conflictVisibility(user: AuthUser, conflict: { employeeAId: number; employeeBId: number }) {
  if (user.id === conflict.employeeAId || user.id === conflict.employeeBId) return "full" as const;
  if (hasRole(user, "HR", "MANAGEMENT")) return "full" as const;
  const hods = await relevantHodIds(conflict.employeeAId, conflict.employeeBId);
  if (hods.includes(user.id)) return "full" as const;
  const emps = await prisma.employee.findMany({ where: { id: { in: [conflict.employeeAId, conflict.employeeBId] } }, select: { managerId: true } });
  if (emps.some((e) => e.managerId === user.id)) return "exists-only" as const;
  return "none" as const;
}
