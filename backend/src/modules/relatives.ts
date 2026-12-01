// Code of Conduct §19 (Employment of Relatives), effective 5 October 2026. See DECISIONS.md.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { notify } from "../lib/notify.js";
import { HttpError } from "../middleware/error.js";
import { currentUser, hasRole, requireAuth, requireRole, type AuthUser } from "../middleware/auth.js";
import {
  conflictVisibility, detectConflicts, DISCRIMINATION_FREE_STATEMENT, headHrIds, RELATIONSHIP_LABELS, relativesRules, reverseRelationship,
} from "../services/relatives.js";
import type { Prisma, RelativeRelationship } from "../generated/prisma/client.js";

export const relativesRouter = Router();
relativesRouter.use(requireAuth);

const RELATIONSHIPS = Object.keys(RELATIONSHIP_LABELS) as [RelativeRelationship, ...RelativeRelationship[]];

const declarationSchema = z
  .object({
    employeeId: z.coerce.number().int().optional(), // HR only: declare on behalf of someone else
    relativeName: z.string().trim().min(2, "Give the relative's name"),
    relationship: z.enum(RELATIONSHIPS),
    relationshipOther: z.string().trim().max(100).optional(),
    relativeEmployeeId: z.coerce.number().int().optional(),
    isApplicant: z.coerce.boolean().optional().default(false),
    department: z.string().trim().max(150).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.relationship !== "OTHER" || !!v.relationshipOther, { message: "Describe the relationship", path: ["relationshipOther"] });

function declarationView(d: Prisma.RelativeDeclarationGetPayload<{ include: { relativeEmployee: { select: { id: true; fullName: true; code: true; department: { select: { name: true } } } }; declaredBy: { select: { fullName: true } } } }>, forEmployeeId: number) {
  // Shown once regardless of which side it is viewed from (clause 19, slice 1); the relationship label is
  // flipped when viewed from the relative's own side.
  const fromRelativeSide = d.relativeEmployeeId === forEmployeeId;
  const relationship = fromRelativeSide ? reverseRelationship(d.relationship) : d.relationship;
  return {
    id: d.id,
    aboutEmployeeId: fromRelativeSide ? d.employeeId : d.relativeEmployeeId,
    relativeName: fromRelativeSide ? undefined : d.relativeName, // the declarer's own name is already known to them
    relationship,
    relationshipLabel: relationship === "OTHER" && d.relationshipOther ? d.relationshipOther : RELATIONSHIP_LABELS[relationship],
    relativeEmployee: d.relativeEmployee ? { id: d.relativeEmployee.id, fullName: d.relativeEmployee.fullName, code: d.relativeEmployee.code, department: d.relativeEmployee.department?.name ?? null } : null,
    isApplicant: d.isApplicant,
    department: d.department,
    notes: d.notes,
    declaredBy: d.declaredBy.fullName,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

const declarationInclude = {
  relativeEmployee: { select: { id: true, fullName: true, code: true, department: { select: { name: true } } } },
  declaredBy: { select: { fullName: true } },
} satisfies Prisma.RelativeDeclarationInclude;

/** Declarations naming this employee, from either side — each shown once. */
async function declarationsFor(employeeId: number) {
  const rows = await prisma.relativeDeclaration.findMany({
    where: { OR: [{ employeeId }, { relativeEmployeeId: employeeId }] },
    include: declarationInclude,
    orderBy: { createdAt: "desc" },
  });
  return rows.map((d) => declarationView(d, employeeId));
}

/** Conflicts naming this employee, with the viewer's own visibility applied. */
async function conflictsFor(employeeId: number, viewer: AuthUser) {
  const rows = await prisma.relativeConflict.findMany({
    where: { OR: [{ employeeAId: employeeId }, { employeeBId: employeeId }] },
    include: {
      employeeA: { select: { id: true, fullName: true } }, employeeB: { select: { id: true, fullName: true } },
      hodConfirmedBy: { select: { fullName: true } }, hrConfirmedBy: { select: { fullName: true } }, transferredEmployee: { select: { fullName: true } },
    },
    orderBy: { detectedAt: "desc" },
  });
  const out = [];
  for (const c of rows) {
    const visibility = await conflictVisibility(viewer, c);
    if (visibility === "none") continue;
    if (visibility === "exists-only") {
      out.push({ id: c.id, kind: c.kind, status: c.status, detectedAt: c.detectedAt, detailsHidden: true });
      continue;
    }
    out.push({
      id: c.id, kind: c.kind, status: c.status, detectedAt: c.detectedAt, detailsHidden: false,
      employeeA: c.employeeA, employeeB: c.employeeB,
      hodConfirmed: c.hodConfirmedAt ? { by: c.hodConfirmedBy?.fullName ?? null, at: c.hodConfirmedAt } : null,
      hrConfirmed: c.hrConfirmedAt ? { by: c.hrConfirmedBy?.fullName ?? null, at: c.hrConfirmedAt } : null,
      transferredEmployee: c.transferredEmployee?.fullName ?? null,
      exceptionReason: c.exceptionReason,
      discriminationFreeStatement: c.discriminationFreeStatement,
      resolvedAt: c.resolvedAt,
    });
  }
  return out;
}

/** Whether the profile should prompt this employee to declare relatives or confirm they have none. */
function needsPrompt(e: { relativesConfirmedNoneAt: Date | null; relativesDeclarationCollectedAt: Date | null }, hasAny: boolean) {
  return !e.relativesConfirmedNoneAt && !e.relativesDeclarationCollectedAt && !hasAny;
}

// ---------- Summary (own profile prompt, or HR/Line Manager viewing someone else's record) ----------

async function summaryHandler(req: Request<{ employeeId?: string }>, res: Response) {
  const user = currentUser(req);
  const employeeId = req.params.employeeId ? Number(req.params.employeeId) : user.id;
  const e = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { id: true, managerId: true, relativesConfirmedNoneAt: true, relativesDeclarationCollectedAt: true, department: { select: { hodId: true } } },
  });
  if (!e) throw new HttpError(404, "Employee not found");
  const isHod = e.department?.hodId === user.id;
  const allowed = e.id === user.id || e.managerId === user.id || isHod || hasRole(user, "HR", "MANAGEMENT");
  if (!allowed) throw new HttpError(403, "You can only view your own team");
  // Clause 19, slice 4: the declaration itself (who the relative is) is only for the employee, HR, Management
  // and their Head of Department — a plain Line Manager sees, via `conflicts` below, only that one exists.
  const canSeeDeclarations = e.id === user.id || isHod || hasRole(user, "HR", "MANAGEMENT");
  const declarations = canSeeDeclarations ? await declarationsFor(employeeId) : [];
  if (employeeId !== user.id && hasRole(user, "HR")) await audit(user.id, "VIEW_SENSITIVE", "RelativeDeclaration", employeeId);
  res.json({
    prompt: employeeId === user.id ? needsPrompt(e, declarations.length > 0) : undefined,
    confirmedNoneAt: e.relativesConfirmedNoneAt,
    declarationCollectedAt: e.relativesDeclarationCollectedAt,
    declarations,
    conflicts: await conflictsFor(employeeId, user),
  });
}
relativesRouter.get("/summary", summaryHandler);
relativesRouter.get("/summary/:employeeId", summaryHandler);

relativesRouter.post("/confirm-none", async (req, res) => {
  const user = currentUser(req);
  const existing = await prisma.relativeDeclaration.count({ where: { employeeId: user.id } });
  if (existing) throw new HttpError(400, "You have already declared a relative; edit or remove it instead of confirming none");
  await prisma.employee.update({ where: { id: user.id }, data: { relativesConfirmedNoneAt: new Date() } });
  res.json({ ok: true });
});

relativesRouter.post("/collected/:employeeId", requireRole("HR"), async (req, res) => {
  const user = currentUser(req);
  const employeeId = Number(req.params.employeeId);
  await prisma.employee.update({ where: { id: employeeId }, data: { relativesDeclarationCollectedAt: new Date() } });
  await audit(user.id, "UPDATE", "Employee", employeeId, { relativesDeclarationCollected: true });
  res.json({ ok: true });
});

// ---------- Declarations ----------

relativesRouter.post("/", async (req, res) => {
  const user = currentUser(req);
  const parsed = declarationSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  const input = parsed.data;
  const employeeId = input.employeeId ?? user.id;
  if (employeeId !== user.id && !hasRole(user, "HR")) throw new HttpError(403, "Only HR can declare a relative for someone else");
  if (input.relativeEmployeeId === employeeId) throw new HttpError(400, "An employee cannot be their own relative");
  if (input.relativeEmployeeId && !(await prisma.employee.findUnique({ where: { id: input.relativeEmployeeId }, select: { id: true } }))) {
    throw new HttpError(400, "That employee record was not found");
  }
  const created = await prisma.relativeDeclaration.create({
    data: {
      employeeId, relativeName: input.relativeName, relationship: input.relationship, relationshipOther: input.relationship === "OTHER" ? input.relationshipOther : null,
      relativeEmployeeId: input.relativeEmployeeId ?? null, isApplicant: input.isApplicant, department: input.department || null, notes: input.notes || null,
      declaredById: user.id,
    },
  });
  await prisma.employee.update({ where: { id: employeeId }, data: { relativesConfirmedNoneAt: null } });
  await audit(user.id, "CREATE", "RelativeDeclaration", created.id, { employeeId, relativeEmployeeId: input.relativeEmployeeId ?? null });
  const conflicts = await detectConflicts(created.id);
  res.status(201).json({ id: created.id, conflictsOpened: conflicts.length });
});

relativesRouter.patch("/:id", async (req, res) => {
  const user = currentUser(req);
  const id = Number(req.params.id);
  const existing = await prisma.relativeDeclaration.findUnique({ where: { id } });
  if (!existing) throw new HttpError(404, "Declaration not found");
  if (existing.employeeId !== user.id && !hasRole(user, "HR")) throw new HttpError(403, "Only HR can edit someone else's declaration");
  const parsed = declarationSchema.partial({ relativeName: true, relationship: true }).safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  const input = parsed.data;
  if (input.relativeEmployeeId && !(await prisma.employee.findUnique({ where: { id: input.relativeEmployeeId }, select: { id: true } }))) {
    throw new HttpError(400, "That employee record was not found");
  }
  const relationship = input.relationship ?? existing.relationship;
  const updated = await prisma.relativeDeclaration.update({
    where: { id },
    data: {
      ...(input.relativeName !== undefined ? { relativeName: input.relativeName } : {}),
      ...(input.relationship !== undefined ? { relationship: input.relationship } : {}),
      relationshipOther: relationship === "OTHER" ? (input.relationshipOther ?? existing.relationshipOther) : null,
      ...(input.relativeEmployeeId !== undefined ? { relativeEmployeeId: input.relativeEmployeeId || null } : {}),
      ...(input.isApplicant !== undefined ? { isApplicant: input.isApplicant } : {}),
      ...(input.department !== undefined ? { department: input.department || null } : {}),
      ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
    },
  });
  await audit(user.id, "UPDATE", "RelativeDeclaration", id, {});
  const conflicts = await detectConflicts(updated.id);
  res.json({ ok: true, conflictsOpened: conflicts.length });
});

// ---------- HR review: all conflicts ----------

relativesRouter.get("/conflicts", requireRole("HR", "MANAGEMENT"), async (req, res) => {
  const user = currentUser(req);
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const rows = await prisma.relativeConflict.findMany({
    where: status ? { status: status as never } : {},
    include: {
      employeeA: { select: { id: true, fullName: true, code: true, department: { select: { name: true } } } },
      employeeB: { select: { id: true, fullName: true, code: true, department: { select: { name: true } } } },
      hodConfirmedBy: { select: { fullName: true } }, hrConfirmedBy: { select: { fullName: true } }, transferredEmployee: { select: { fullName: true } },
    },
    orderBy: { detectedAt: "desc" },
  });
  if (hasRole(user, "HR")) await audit(user.id, "VIEW_SENSITIVE", "RelativeConflict", null);
  res.json(
    rows.map((c) => ({
      id: c.id, kind: c.kind, status: c.status, detectedAt: c.detectedAt,
      employeeA: c.employeeA, employeeB: c.employeeB,
      hodConfirmed: c.hodConfirmedAt ? { by: c.hodConfirmedBy?.fullName ?? null, at: c.hodConfirmedAt } : null,
      hrConfirmed: c.hrConfirmedAt ? { by: c.hrConfirmedBy?.fullName ?? null, at: c.hrConfirmedAt } : null,
      transferredEmployee: c.transferredEmployee?.fullName ?? null,
      exceptionReason: c.exceptionReason,
      discriminationFreeStatement: c.discriminationFreeStatement,
      resolvedAt: c.resolvedAt,
      detailsHidden: false as const,
    })),
  );
});

async function loadConflict(id: number) {
  const c = await prisma.relativeConflict.findUnique({ where: { id }, include: { employeeA: true, employeeB: true } });
  if (!c) throw new HttpError(404, "Conflict not found");
  return c;
}

/** Is this user the relevant Head of Department (either side), or Head HR? Neither may be one of the two people. */
async function confirmerRole(user: AuthUser, c: Awaited<ReturnType<typeof loadConflict>>) {
  if (user.id === c.employeeAId || user.id === c.employeeBId) return null;
  const [deptA, deptB, headHr] = await Promise.all([
    prisma.department.findUnique({ where: { id: c.employeeA.departmentId ?? -1 }, select: { hodId: true } }),
    prisma.department.findUnique({ where: { id: c.employeeB.departmentId ?? -1 }, select: { hodId: true } }),
    headHrIds(),
  ]);
  if (user.id === deptA?.hodId || user.id === deptB?.hodId) return "HOD" as const;
  if (headHr.includes(user.id)) return "HEAD_HR" as const;
  return null;
}

const decideSchema = z.object({
  outcome: z.enum(["TRANSFER", "EXCEPTION"]),
  transferredEmployeeId: z.coerce.number().int().optional(),
  exceptionReason: z.string().trim().min(5).optional(),
});

/** First confirmation: a Head of Department or Head HR proposes the decision. */
relativesRouter.post("/conflicts/:id/decide", async (req, res) => {
  const user = currentUser(req);
  const c = await loadConflict(Number(req.params.id));
  if (c.status !== "OPEN") throw new HttpError(400, "This conflict is already resolved");
  const role = await confirmerRole(user, c);
  if (!role) throw new HttpError(403, "Only the relevant Head of Department or Head HR can decide this");
  const input = decideSchema.parse(req.body);
  if (input.outcome === "TRANSFER") {
    if (![c.employeeAId, c.employeeBId].includes(input.transferredEmployeeId ?? -1)) throw new HttpError(400, "Choose which of the two is being transferred");
  } else if (!input.exceptionReason) {
    throw new HttpError(400, "Give a written reason for accepting the exception");
  }
  const already = role === "HOD" ? c.hodConfirmedAt : c.hrConfirmedAt;
  if (already) throw new HttpError(400, "This side has already confirmed; the other Head still needs to confirm");
  const now = new Date();
  await prisma.relativeConflict.update({
    where: { id: c.id },
    data: {
      transferredEmployeeId: input.outcome === "TRANSFER" ? input.transferredEmployeeId : null,
      exceptionReason: input.outcome === "EXCEPTION" ? input.exceptionReason : null,
      ...(role === "HOD" ? { hodConfirmedById: user.id, hodConfirmedAt: now } : { hrConfirmedById: user.id, hrConfirmedAt: now }),
    },
  });
  res.json({ ok: true, waitingOn: role === "HOD" ? "HEAD_HR" : "HOD" });
});

/** Second confirmation: the other Head confirms the already-proposed decision; this finalises it. */
relativesRouter.post("/conflicts/:id/confirm", async (req, res) => {
  const user = currentUser(req);
  const c = await loadConflict(Number(req.params.id));
  if (c.status !== "OPEN") throw new HttpError(400, "This conflict is already resolved");
  if (!c.hodConfirmedAt && !c.hrConfirmedAt) throw new HttpError(400, "No decision has been proposed yet — use \"decide\" first");
  const role = await confirmerRole(user, c);
  if (!role) throw new HttpError(403, "Only the relevant Head of Department or Head HR can confirm this");
  if ((role === "HOD" && c.hodConfirmedAt) || (role === "HEAD_HR" && c.hrConfirmedAt)) throw new HttpError(400, "You have already confirmed this; waiting on the other Head");
  const now = new Date();
  const status = c.transferredEmployeeId ? "RESOLVED_TRANSFER" : "ACCEPTED_EXCEPTION";
  await prisma.relativeConflict.update({
    where: { id: c.id },
    data: {
      ...(role === "HOD" ? { hodConfirmedById: user.id, hodConfirmedAt: now } : { hrConfirmedById: user.id, hrConfirmedAt: now }),
      status, resolvedAt: now, discriminationFreeStatement: DISCRIMINATION_FREE_STATEMENT,
    },
  });
  await audit(user.id, "UPDATE", "RelativeConflict", c.id, { status });
  await notify([c.employeeAId, c.employeeBId].filter((id) => id !== user.id), "Relatives conflict resolved", `The relatives conflict involving you has been resolved (${status === "RESOLVED_TRANSFER" ? "by transfer" : "with an accepted exception"}).`, "/profile");
  res.json({ ok: true, status });
});
