import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { HttpError } from "../middleware/error.js";
import { currentUser, requireAuth, requireRole } from "../middleware/auth.js";

/**
 * Designations: HR's managed list of job titles. Employee.designation stays plain text, so every page, PDF
 * and report that shows it is unchanged; this list is what HR's forms offer and what the server checks new
 * values against (resolveDesignation). HR only, for reading too: no other role edits a designation.
 *
 * Names are unique ignoring case and surrounding spaces. Renaming updates every employee who holds the old
 * name in the same transaction. A designation someone holds can be deactivated (no longer offered) but not
 * deleted. Every change is audited.
 */
export const designationsRouter = Router();
designationsRouter.use(requireAuth, requireRole("HR"));

type Db = Pick<typeof prisma, "designation" | "employee">;

const nameSchema = z.string().trim().min(2, "Enter a designation of at least 2 characters").max(100, "Keep the designation under 100 characters");

/** The list entry with this name, ignoring case (and the caller has already trimmed it). */
const findByName = (db: Db, name: string) => db.designation.findFirst({ where: { name: { equals: name, mode: "insensitive" } } });

/** How many employees (any status) hold this designation, ignoring case and surrounding spaces. */
async function holders(name: string) {
  const [row] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "Employee" WHERE lower(btrim("designation")) = lower(btrim(${name}))`;
  return Number(row?.n ?? 0);
}

designationsRouter.get("/", async (_req, res) => {
  const [rows, counts] = await Promise.all([
    prisma.designation.findMany({ orderBy: { name: "asc" } }),
    prisma.employee.groupBy({ by: ["designation"], where: { status: "ACTIVE", designation: { not: null } }, _count: { _all: true } }),
  ]);
  const byName = new Map<string, number>();
  for (const c of counts) {
    const key = c.designation!.trim().toLowerCase();
    byName.set(key, (byName.get(key) ?? 0) + c._count._all);
  }
  res.json(rows.map((d) => ({ id: d.id, name: d.name, active: d.active, employeeCount: byName.get(d.name.toLowerCase()) ?? 0 })));
});

designationsRouter.post("/", async (req, res) => {
  const parsed = z.object({ name: nameSchema }).safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  const { name } = parsed.data;
  const existing = await findByName(prisma, name);
  if (existing) throw new HttpError(409, `"${existing.name}" is already on the list${existing.active ? "" : " (inactive); reactivate it instead"}.`);
  const created = await prisma.designation.create({ data: { name } });
  await audit(currentUser(req).id, "CREATE", "Designation", created.id, { name });
  res.status(201).json(created);
});

const patchSchema = z.object({ name: nameSchema.optional(), active: z.boolean().optional() });

designationsRouter.patch("/:id", async (req, res) => {
  const user = currentUser(req);
  const id = Number(req.params.id);
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  const before = await prisma.designation.findUnique({ where: { id } });
  if (!before) throw new HttpError(404, "Designation not found");
  const { name, active } = parsed.data;

  if (name !== undefined && name !== before.name) {
    const clash = await findByName(prisma, name);
    if (clash && clash.id !== id) throw new HttpError(409, `"${clash.name}" is already on the list. Choose a different name.`);
    // The rename and every holder's record change together, so no employee is left with the old name.
    const result = await prisma.$transaction(async (tx) => {
      // Every spelling of the old name (case, stray spaces) becomes the new one.
      const employeesUpdated = await tx.$executeRaw`UPDATE "Employee" SET "designation" = ${name} WHERE lower(btrim("designation")) = lower(btrim(${before.name}))`;
      const updated = await tx.designation.update({ where: { id }, data: { name, ...(active !== undefined ? { active } : {}) } });
      return { updated, employeesUpdated };
    });
    await audit(user.id, "UPDATE", "Designation", id, { from: before.name, to: name, employeesUpdated: result.employeesUpdated, ...(active !== undefined ? { active } : {}) });
    res.json({ ...result.updated, employeesUpdated: result.employeesUpdated });
    return;
  }

  if (active === undefined || active === before.active) {
    res.json({ ...before, employeesUpdated: 0 });
    return;
  }
  const updated = await prisma.designation.update({ where: { id }, data: { active } });
  await audit(user.id, "UPDATE", "Designation", id, { name: before.name, active });
  res.json({ ...updated, employeesUpdated: 0 });
});

designationsRouter.delete("/:id", async (req, res) => {
  const id = Number(req.params.id);
  const row = await prisma.designation.findUnique({ where: { id } });
  if (!row) throw new HttpError(404, "Designation not found");
  const count = await holders(row.name);
  if (count > 0) {
    throw new HttpError(409, `"${row.name}" is held by ${count} employee${count === 1 ? "" : "s"}, so it cannot be deleted. Deactivate it instead, so it is no longer offered.`);
  }
  await prisma.designation.delete({ where: { id } });
  await audit(currentUser(req).id, "DELETE", "Designation", id, { name: row.name });
  res.json({ id, deleted: true });
});

/**
 * The value to store for a designation HR entered on an employee's record. `undefined` (not sent) stays
 * undefined and empty becomes null (designation is optional). Otherwise it must match an active entry on
 * the list, ignoring case, and the list's own spelling is stored. The employee's current value (`current`)
 * is accepted unchanged even if it is not on the list or is inactive, so an older record can still be saved
 * without HR having to change its designation first.
 */
export async function resolveDesignation(value: string | null | undefined, current?: string | null): Promise<string | null | undefined> {
  if (value === undefined) return undefined;
  const name = value?.trim() ?? "";
  if (!name) return null;
  if (current != null && name === current) return current;
  const match = await findByName(prisma, name);
  if (!match) throw new HttpError(400, `"${name}" is not on the designation list. Choose a designation from the list, or add it first under Designations.`);
  if (!match.active) throw new HttpError(400, `"${match.name}" is no longer in use. Choose another designation, or reactivate it under Designations.`);
  return match.name;
}

/** The import's check: the list's own spelling for an active entry, or null when the name is unknown or inactive. */
export async function activeDesignationName(value: string): Promise<string | null> {
  const match = await findByName(prisma, value.trim());
  return match?.active ? match.name : null;
}

/**
 * Hiring: a requisition's position title may not be on the list yet (a brand-new position). When an employee
 * is hired into it, or moves into it, the title is added to the list automatically and audited, so hiring is
 * never blocked. An existing entry (active or not) is used as it is, with its own spelling; an inactive one is
 * not reactivated, so HR's decision to stop offering it stands. Returns the name to store.
 */
export async function ensureDesignation(db: Db, title: string, actorId: number, source: { requisitionId: number; applicationId?: number }): Promise<string> {
  const name = title.trim();
  const existing = await findByName(db, name);
  if (existing) return existing.name;
  const created = await db.designation.create({ data: { name } });
  await audit(actorId, "CREATE", "Designation", created.id, { name, addedAutomatically: true, ...source });
  return created.name;
}
