import fs from "node:fs";
import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { audit, diff } from "../lib/audit.js";
import { absoluteUploadPath, employeeDocumentUpload, photoUpload, qualificationUpload, relativeUploadPath, removeFiles, sheetUpload, tagMaxUploadSize } from "../lib/upload.js";
import { readSheet, pickString, parseSheetDate, parseSheetNumber } from "../lib/sheet.js";
import { toDate, todayYmd, ymd } from "../lib/dates.js";
import { HttpError } from "../middleware/error.js";
import { currentUser, hasRole, requireAuth, requireRole, type AuthUser } from "../middleware/auth.js";
import { recalculateEntitlements } from "../services/leave.js";
import { employeeDeactivated } from "./assets.js";
import { addJoinerToOpenCycles } from "../services/performance.js";
import { closeIfFilled, externalHireContext, hiredExternally, notifyApplicant } from "../services/hiring.js";
import { addProbationNote, confirmEmployee, extendProbation, probationDueCount, probationHistory, probationStatus } from "../services/probation.js";
import { internshipHistory } from "../services/hiring.js";
import { createQualification, deleteQualification, listQualifications, qualificationDocument, updateQualification } from "../services/qualifications.js";
import { createDocument, deleteDocument, documentFile, listDocuments, setDocumentVerified } from "../services/employeeDocuments.js";
import { rescanEmployee } from "../services/relatives.js";
import type { Employee, Prisma } from "../generated/prisma/client.js";

export const employeesRouter = Router();
employeesRouter.use(requireAuth);

const ROLES = ["EMPLOYEE", "LINE_MANAGER", "HOD", "HR", "FINANCE", "ADMIN", "MANAGEMENT"] as const;

type EmployeeWithRelations = Employee & {
  department: { id: number; name: string; dressCodeNotes: string | null } | null;
  manager: { id: number; fullName: string; code: string } | null;
};

const withRelations = {
  department: { select: { id: true, name: true, dressCodeNotes: true } },
  manager: { select: { id: true, fullName: true, code: true } },
} satisfies Prisma.EmployeeInclude;

/**
 * Field-level visibility from the privacy rules:
 * work info for the person, their line manager and HR/Management; contact details for the person and HR;
 * CNIC and family details for HR only; bank details for HR and Finance (payroll);
 * salary for the person, HR, Finance and Management.
 */
function present(e: EmployeeWithRelations, viewer: AuthUser) {
  const self = viewer.id === e.id;
  const hr = hasRole(viewer, "HR");
  const finance = hasRole(viewer, "FINANCE");
  const management = hasRole(viewer, "MANAGEMENT");
  const manages = viewer.id === e.managerId;
  const out: Record<string, unknown> = {
    id: e.id,
    code: e.code,
    email: e.email,
    fullName: e.fullName,
    hasPhoto: !!e.photoPath,
    designation: e.designation,
    department: e.department,
    manager: e.manager,
    joiningDate: ymd(e.joiningDate),
    probationEndDate: e.probationEndDate ? ymd(e.probationEndDate) : null,
    confirmedAt: e.confirmedAt,
    probationStatus: probationStatus(e),
    roleSince: e.roleSince ? ymd(e.roleSince) : null,
    status: e.status,
    roles: e.roles,
  };
  if (self || hr) {
    Object.assign(out, {
      phone: e.phone, personalEmail: e.personalEmail, address: e.address,
      emergencyContactName: e.emergencyContactName, emergencyContactPhone: e.emergencyContactPhone,
      gender: e.gender, dateOfBirth: e.dateOfBirth ? ymd(e.dateOfBirth) : null, machineId: e.machineId,
    });
  }
  // Employment Eligibility Policy §7, slice 3: visible wherever probation status is today — self, this
  // employee's own Line Manager, HR and Management; never Finance or Admin.
  if (self || manages || hr || management) {
    Object.assign(out, { employmentType: e.employmentType, internshipEndDate: e.internshipEndDate ? ymd(e.internshipEndDate) : null });
  }
  if (self || hr) Object.assign(out, { cnic: e.cnic, fatherName: e.fatherName, maritalStatus: e.maritalStatus, familyDetails: e.familyDetails });
  if (self || hr || finance) Object.assign(out, { bankName: e.bankName, bankAccount: e.bankAccount });
  if (self || hr || finance || management) {
    Object.assign(out, {
      grade: e.grade,
      basicSalary: e.basicSalary == null ? null : Number(e.basicSalary),
      grossSalary: e.grossSalary == null ? null : Number(e.grossSalary),
    });
  }
  return out;
}

const sensitiveFieldsShown = (viewer: AuthUser, employeeId: number) =>
  viewer.id !== employeeId && hasRole(viewer, "HR", "FINANCE", "MANAGEMENT");

/** Next code in the series for the joining year, e.g. EHB-2026-007. */
async function nextEmployeeCode(year: number, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const prefix = `EHB-${year}-`;
  const last = await db.employee.findFirst({ where: { code: { startsWith: prefix } }, orderBy: { code: "desc" }, select: { code: true } });
  const n = last ? Number(last.code.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(n).padStart(3, "0")}`;
}

employeesRouter.get("/", async (req, res) => {
  const user = currentUser(req);
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const departmentId = req.query.departmentId ? Number(req.query.departmentId) : undefined;
  const status = req.query.status === "INACTIVE" ? "INACTIVE" : req.query.status === "ALL" ? undefined : "ACTIVE";
  const fullAccess = hasRole(user, "HR", "MANAGEMENT", "FINANCE", "ADMIN");
  const today = toDate(todayYmd());
  const where: Prisma.EmployeeWhereInput = {
    ...(fullAccess ? {} : { managerId: user.id }),
    ...(status ? { status } : {}),
    // Approved leave covering today; narrows whatever the caller may already see, never widens it.
    ...(req.query.onLeave === "today"
      ? { requests: { some: { status: "APPROVED", leaveRequest: { startDate: { lte: today }, endDate: { gte: today } } } } }
      : {}),
    ...(departmentId ? { departmentId } : {}),
    ...(q
      ? { OR: [{ fullName: { contains: q, mode: "insensitive" } }, { code: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] }
      : {}),
  };
  const rows = await prisma.employee.findMany({ where, include: withRelations, orderBy: { code: "asc" } });
  // Lists show work information only; open a profile for more.
  res.json(
    rows.map((e) => ({
      id: e.id, code: e.code, fullName: e.fullName, email: e.email, designation: e.designation,
      department: e.department?.name ?? null, manager: e.manager?.fullName ?? null, roles: e.roles,
      status: e.status, joiningDate: ymd(e.joiningDate), probationStatus: probationStatus(e),
    })),
  );
});

employeesRouter.get("/me", async (req, res) => {
  const user = currentUser(req);
  const e = await prisma.employee.findUniqueOrThrow({ where: { id: user.id }, include: withRelations });
  // Employment Eligibility Policy §7, slice 3: unlike probation's history, an intern's own decision history
  // is visible to themselves, so /me always includes it.
  res.json({ ...present(e, user), internshipHistory: await internshipHistory(user.id) });
});

const contactSchema = z.object({
  phone: z.string().trim().max(30).nullable().optional(),
  personalEmail: z.string().trim().email().or(z.literal("")).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  emergencyContactName: z.string().trim().max(100).nullable().optional(),
  emergencyContactPhone: z.string().trim().max(30).nullable().optional(),
});

// Employees update their own contact details
employeesRouter.patch("/me/contact", async (req, res) => {
  const user = currentUser(req);
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const data = Object.fromEntries(Object.entries(parsed.data).map(([k, v]) => [k, v === "" ? null : v]));
  const before = await prisma.employee.findUniqueOrThrow({ where: { id: user.id } });
  const updated = await prisma.employee.update({ where: { id: user.id }, data, include: withRelations });
  await audit(user.id, "UPDATE", "Employee", user.id, { changes: diff(before, data) } as Prisma.InputJsonValue);
  res.json(present(updated, user));
});

// How many active employees are waiting on a confirmation decision right now. Before "/:id" so it is not
// read as an employee id.
employeesRouter.get("/probation-due-count", requireRole("HR", "MANAGEMENT", "FINANCE", "ADMIN"), async (req, res) => {
  res.json({ count: await probationDueCount() });
});

employeesRouter.get("/:id", async (req, res) => {
  const user = currentUser(req);
  const id = Number(req.params.id);
  const e = await prisma.employee.findUnique({ where: { id }, include: withRelations });
  if (!e) throw new HttpError(404, "Employee not found");
  const allowed = e.id === user.id || e.managerId === user.id || hasRole(user, "HR", "MANAGEMENT", "FINANCE", "ADMIN");
  if (!allowed) throw new HttpError(403, "You can only view your own team");
  if (sensitiveFieldsShown(user, id)) await audit(user.id, "VIEW_SENSITIVE", "Employee", id);
  // The Line Manager's notes and HR's confirm/extend history: HR, Management and this employee's own
  // Line Manager only — never the employee themselves.
  const canSeeProbationHistory = e.managerId === user.id || hasRole(user, "HR", "MANAGEMENT");
  // Employment Eligibility Policy §7, slice 3: self, this employee's own Line Manager, HR and Management.
  const canSeeInternshipHistory = e.id === user.id || e.managerId === user.id || hasRole(user, "HR", "MANAGEMENT");
  res.json({
    ...present(e, user),
    ...(canSeeProbationHistory ? { probationHistory: await probationHistory(id) } : {}),
    ...(canSeeInternshipHistory ? { internshipHistory: await internshipHistory(id) } : {}),
  });
});

const optionalText = z.string().trim().nullable().optional().transform((v) => (v === "" ? null : v));
const optionalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().or(z.literal("").transform(() => null));
const optionalMoney = z
  .union([z.number(), z.string()])
  .nullable()
  .optional()
  .transform((v) => (v === undefined ? undefined : v === null || v === "" ? null : Number(v)));

const hrEmployeeSchema = z.object({
  email: z.string().trim().toLowerCase().email().optional(),
  fullName: z.string().trim().min(2).optional(),
  fatherName: optionalText,
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).nullable().optional(),
  dateOfBirth: optionalDate,
  designation: optionalText,
  joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  probationEndDate: optionalDate,
  departmentId: z.number().int().nullable().optional(),
  managerId: z.number().int().nullable().optional(),
  machineId: optionalText,
  roles: z.array(z.enum(ROLES)).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  phone: optionalText,
  personalEmail: optionalText,
  address: optionalText,
  emergencyContactName: optionalText,
  emergencyContactPhone: optionalText,
  cnic: optionalText,
  maritalStatus: optionalText,
  familyDetails: optionalText,
  bankName: optionalText,
  bankAccount: optionalText,
  grade: optionalText,
  roleSince: optionalDate,
  // Add employee for a hired external candidate (Manpower Requisition)
  applicationId: z.number().int().optional(),
  basicSalary: optionalMoney,
  grossSalary: optionalMoney,
  // Employment Eligibility Policy §7, slice 3: HR's way to mark an existing employee an intern (with an end
  // date) by hand, since nothing recorded this before this slice.
  employmentType: z.enum(["PERMANENT", "CONTRACT", "INTERN"]).optional(),
  internshipEndDate: optionalDate,
});

function toDbFields(input: z.infer<typeof hrEmployeeSchema>) {
  const { dateOfBirth, joiningDate, probationEndDate, roleSince, internshipEndDate, roles, applicationId: _application, ...rest } = input;
  const data: Record<string, unknown> = { ...rest };
  if (dateOfBirth !== undefined) data.dateOfBirth = dateOfBirth ? toDate(dateOfBirth) : null;
  if (joiningDate !== undefined) data.joiningDate = toDate(joiningDate);
  if (probationEndDate !== undefined) data.probationEndDate = probationEndDate ? toDate(probationEndDate) : null;
  if (roleSince !== undefined) data.roleSince = roleSince ? toDate(roleSince) : null;
  if (internshipEndDate !== undefined) data.internshipEndDate = internshipEndDate ? toDate(internshipEndDate) : null;
  if (roles !== undefined) data.roles = [...new Set<string>(["EMPLOYEE", ...roles])];
  return data;
}

function parseHrBody(body: unknown) {
  const parsed = hrEmployeeSchema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return parsed.data;
}

function uniqueError(err: unknown): never {
  if (err && typeof err === "object" && "code" in err && err.code === "P2002") {
    throw new HttpError(409, "Another employee already uses this email or machine ID");
  }
  throw err;
}

employeesRouter.post("/", requireRole("HR"), async (req, res) => {
  const user = currentUser(req);
  const input = parseHrBody(req.body);
  if (!input.email || !input.fullName || !input.joiningDate) throw new HttpError(400, "Email, full name and joining date are required");
  if (input.managerId) await assertEmployee(input.managerId);
  const hireContext = input.applicationId ? await externalHireContext(input.applicationId) : null;
  const code = await nextEmployeeCode(Number(input.joiningDate.slice(0, 4)));
  const created = await prisma.employee
    .create({
      data: {
        ...(toDbFields(input) as Prisma.EmployeeUncheckedCreateInput),
        code,
        passwordHash: await bcrypt.hash(env.DEFAULT_PASSWORD, 10),
        mustChangePassword: true,
        // Employment Eligibility Policy §7, slice 3: carried from the requisition at hire, same as external.
        ...(hireContext ? { employmentType: hireContext.requisition.employmentType } : {}),
      },
      include: withRelations,
    })
    .catch(uniqueError);
  await audit(user.id, "CREATE", "Employee", created.id, { code, ...(input.applicationId ? { applicationId: input.applicationId } : {}) });
  if (input.applicationId && hireContext) {
    const app = hireContext;
    await prisma.$transaction((tx) => hiredExternally(tx, input.applicationId!, created.id, user.id));
    await notifyApplicant(app, app.requisition.title, "HIRED");
    await closeIfFilled(app.requisitionId, user.id);
  }
  // Joiners in the first months of an open performance cycle are included in it.
  await addJoinerToOpenCycles(created.id);
  res.status(201).json({ ...present(created, user), initialPassword: env.DEFAULT_PASSWORD });
});

async function assertEmployee(id: number) {
  if (!(await prisma.employee.findUnique({ where: { id }, select: { id: true } }))) throw new HttpError(400, "Selected manager does not exist");
}

// HR changes job, department, manager, salary and other fields
employeesRouter.patch("/:id", requireRole("HR"), async (req, res) => {
  const user = currentUser(req);
  const id = Number(req.params.id);
  const input = parseHrBody(req.body);
  if (input.managerId === id) throw new HttpError(400, "An employee cannot be their own manager");
  if (input.managerId) await assertEmployee(input.managerId);
  const before = await prisma.employee.findUnique({ where: { id } });
  if (!before) throw new HttpError(404, "Employee not found");
  const data = toDbFields(input);
  const updated = await prisma.employee.update({ where: { id }, data, include: withRelations }).catch(uniqueError);
  // A new joining date changes the pro-rated leave entitlement.
  const joiningChanged = input.joiningDate !== undefined && input.joiningDate !== ymd(before.joiningDate);
  const leaveRecalculated = joiningChanged ? await recalculateEntitlements({ employeeId: id }) : null;
  await audit(user.id, "UPDATE", "Employee", id, { changes: diff(before, data), leaveRecalculated } as Prisma.InputJsonValue);
  // Leaving while still holding company items: Admin is asked to collect them.
  if (before.status === "ACTIVE" && input.status === "INACTIVE") await employeeDeactivated(id);
  // Code of Conduct §19: a new manager or department can create, or clear, a reporting-line or
  // same-department conflict with a declared relative.
  if (input.managerId !== undefined || input.departmentId !== undefined) await rescanEmployee(id);
  res.json({ ...present(updated, user), leaveRecalculated });
});

employeesRouter.post("/:id/reset-password", requireRole("HR"), async (req, res) => {
  const user = currentUser(req);
  const id = Number(req.params.id);
  await prisma.employee.update({
    where: { id },
    data: { passwordHash: await bcrypt.hash(env.DEFAULT_PASSWORD, 10), mustChangePassword: true },
  });
  await audit(user.id, "RESET_PASSWORD", "Employee", id);
  res.json({ ok: true, initialPassword: env.DEFAULT_PASSWORD });
});

// HR confirms employment once probation is due (or earlier, if HR chooses to confirm ahead of the date)
employeesRouter.post("/:id/confirm", requireRole("HR"), async (req, res) => {
  const user = currentUser(req);
  const id = Number(req.params.id);
  const decision = await confirmEmployee(id, user.id);
  await audit(user.id, "CONFIRM", "Employee", id);
  res.json({ ok: true, decision });
});

const extendProbationSchema = z.object({
  probationEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the new probation end date"),
  reason: z.string().trim().min(3, "Give the reason for extending probation"),
});

// HR extends probation with a new end date; a reason is required and kept with the decision history
employeesRouter.post("/:id/extend-probation", requireRole("HR"), async (req, res) => {
  const user = currentUser(req);
  const id = Number(req.params.id);
  const parsed = extendProbationSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  const decision = await extendProbation(id, parsed.data.probationEndDate, parsed.data.reason, user.id);
  await audit(user.id, "EXTEND_PROBATION", "Employee", id, { newProbationEndDate: parsed.data.probationEndDate, reason: parsed.data.reason });
  res.json({ ok: true, decision });
});

const probationNoteSchema = z.object({ comment: z.string().trim().min(2, "Enter a note").max(1000) });

// The employee's Line Manager leaves an optional note for HR before HR decides. Not an approval step.
employeesRouter.post("/:id/probation-note", async (req, res) => {
  const user = currentUser(req);
  const parsed = probationNoteSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  const note = await addProbationNote(Number(req.params.id), user.id, parsed.data.comment);
  res.json({ ok: true, note: { id: note.id, comment: note.comment, at: note.createdAt } });
});

// ---------------------------------------------------------------------------
// Employment Eligibility Policy, slice 1: qualification records. HR enters and verifies claims for anyone;
// an employee may also add, edit and delete their own (My profile) — never anyone else's, and never the
// "verified" field itself, which stays HR-only. The employee (and only the employee) may read their own,
// read-only unless it is their own entry. Nobody else — not Line Manager, HOD, Finance, Admin or Management
// — may see them, including the evidence file. The eligibility gate (services/hiring.ts) only ever counts
// completed + verified records, so a self-entered one never passes it alone (slice 2/3).
// ---------------------------------------------------------------------------

const QUALIFICATION_TYPES = ["BACHELORS", "HIGHER_DEGREE", "PROFESSIONAL_CERTIFICATION", "OTHER"] as const;
const QUALIFICATION_EVIDENCE_TYPES = [
  "DEGREE_CERTIFICATE", "PROVISIONAL_CERTIFICATE", "TRANSCRIPT", "COMPLETION_CERTIFICATE",
  "INSTITUTION_VERIFICATION", "PROFESSIONAL_CERTIFICATION", "OTHER",
] as const;
const qualBool = z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean());

const qualificationCreateSchema = z.object({
  type: z.enum(QUALIFICATION_TYPES),
  evidenceType: z.enum(QUALIFICATION_EVIDENCE_TYPES),
  institution: optionalText,
  subject: optionalText,
  grade: optionalText,
  completed: qualBool,
  completedAt: optionalDate,
  note: optionalText,
});
const qualificationUpdateSchema = qualificationCreateSchema.partial().extend({ verified: qualBool.optional() });

/** Self (own record only) or HR (anyone's). */
function assertSelfOrHr(user: AuthUser, employeeId: number, file: Express.Multer.File | undefined) {
  if (user.id === employeeId || hasRole(user, "HR")) return;
  removeFiles(file ? [file] : []);
  throw new HttpError(403, "You can only manage your own qualification records");
}

employeesRouter.get("/:id/qualifications", async (req, res) => {
  res.json(await listQualifications(Number(req.params.id), currentUser(req)));
});

employeesRouter.post("/:id/qualifications", qualificationUpload.single("file"), async (req, res) => {
  const user = currentUser(req);
  const employeeId = Number(req.params.id);
  assertSelfOrHr(user, employeeId, req.file);
  const parsed = qualificationCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    removeFiles(req.file ? [req.file] : []);
    throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  }
  const created = await createQualification(employeeId, parsed.data, req.file, user.id);
  res.status(201).json(created);
});

employeesRouter.patch("/:id/qualifications/:qualId", qualificationUpload.single("file"), async (req, res) => {
  const user = currentUser(req);
  const employeeId = Number(req.params.id);
  const isHr = hasRole(user, "HR");
  assertSelfOrHr(user, employeeId, req.file);
  const parsed = qualificationUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    removeFiles(req.file ? [req.file] : []);
    throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  }
  if (!isHr && parsed.data.verified !== undefined) {
    removeFiles(req.file ? [req.file] : []);
    throw new HttpError(403, "Only HR can verify a qualification record");
  }
  const updated = await updateQualification(employeeId, Number(req.params.qualId), parsed.data, req.file, user, isHr);
  res.json(updated);
});

employeesRouter.delete("/:id/qualifications/:qualId", async (req, res) => {
  const user = currentUser(req);
  const employeeId = Number(req.params.id);
  assertSelfOrHr(user, employeeId, undefined);
  await deleteQualification(employeeId, Number(req.params.qualId), user, hasRole(user, "HR"));
  res.json({ ok: true });
});

employeesRouter.get("/:id/qualifications/:qualId/document", async (req, res) => {
  const { path, name } = await qualificationDocument(Number(req.params.id), Number(req.params.qualId), currentUser(req));
  res.download(path, name);
});

// ---------------------------------------------------------------------------
// Profile photo: the employee sets their own (My profile), or HR sets it from the employee's admin page.
// Served to any authenticated user (like a name, visible across the org — not sensitive the way CNIC or
// qualification evidence is), so there is no access check beyond being signed in.
// ---------------------------------------------------------------------------

async function savePhoto(employeeId: number, file: Express.Multer.File, actorId: number) {
  const before = await prisma.employee.findUnique({ where: { id: employeeId }, select: { photoPath: true } });
  if (!before) {
    removeFiles([file]);
    throw new HttpError(404, "Employee not found");
  }
  await prisma.employee.update({ where: { id: employeeId }, data: { photoPath: relativeUploadPath(file.path), photoMimeType: file.mimetype } });
  await audit(actorId, "UPDATE", "Employee", employeeId, { photo: before.photoPath ? "replaced" : "set" } as Prisma.InputJsonValue);
  if (before.photoPath) fs.rm(absoluteUploadPath(before.photoPath), { force: true }, () => {});
}

employeesRouter.post("/me/photo", tagMaxUploadSize(2), photoUpload.single("photo"), async (req, res) => {
  const user = currentUser(req);
  if (!req.file) throw new HttpError(400, "Choose a photo to upload");
  await savePhoto(user.id, req.file, user.id);
  res.json({ ok: true });
});

employeesRouter.post("/:id/photo", requireRole("HR"), tagMaxUploadSize(2), photoUpload.single("photo"), async (req, res) => {
  const user = currentUser(req);
  if (!req.file) throw new HttpError(400, "Choose a photo to upload");
  await savePhoto(Number(req.params.id), req.file, user.id);
  res.json({ ok: true });
});

employeesRouter.get("/:id/photo", async (req, res) => {
  const e = await prisma.employee.findUnique({ where: { id: Number(req.params.id) }, select: { photoPath: true, photoMimeType: true } });
  if (!e?.photoPath) throw new HttpError(404, "No photo on file");
  res.type(e.photoMimeType ?? "image/jpeg");
  res.sendFile(absoluteUploadPath(e.photoPath));
});

// ---------------------------------------------------------------------------
// An employee's own personal documents (My profile → My documents): CV, CNIC copy, degree certificate,
// experience letter, other. The employee uploads, lists and deletes their own; HR may also see them
// (audited, VIEW_SENSITIVE) and mark one verified. Nobody else — Line Manager, HOD, Finance, Admin,
// Management — may see or list them at all, the same boundary as qualification records.
// ---------------------------------------------------------------------------

const EMPLOYEE_DOCUMENT_CATEGORIES = ["CV", "CNIC_COPY", "DEGREE_CERTIFICATE", "EXPERIENCE_LETTER", "OTHER"] as const;
const employeeDocumentSchema = z.object({
  category: z.enum(EMPLOYEE_DOCUMENT_CATEGORIES),
  title: z.string().trim().min(2, "Give the document a title").max(100),
});

employeesRouter.get("/:id/documents", async (req, res) => {
  res.json(await listDocuments(Number(req.params.id), currentUser(req)));
});

employeesRouter.post("/:id/documents", tagMaxUploadSize(5), employeeDocumentUpload.single("file"), async (req, res) => {
  const user = currentUser(req);
  const employeeId = Number(req.params.id);
  if (user.id !== employeeId) {
    removeFiles(req.file ? [req.file] : []);
    throw new HttpError(403, "You can only upload your own documents");
  }
  const parsed = employeeDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    removeFiles(req.file ? [req.file] : []);
    throw new HttpError(400, parsed.error.issues.map((i) => i.message).join("; "));
  }
  if (!req.file) throw new HttpError(400, "Choose a file to upload");
  const created = await createDocument(employeeId, parsed.data.category, parsed.data.title, req.file, user.id);
  res.status(201).json(created);
});

employeesRouter.delete("/:id/documents/:docId", async (req, res) => {
  await deleteDocument(Number(req.params.id), Number(req.params.docId), currentUser(req));
  res.json({ ok: true });
});

employeesRouter.patch("/:id/documents/:docId", requireRole("HR"), async (req, res) => {
  const verified = qualBool.optional().parse(req.body.verified);
  if (verified === undefined) throw new HttpError(400, "Specify whether the document is verified");
  const updated = await setDocumentVerified(Number(req.params.id), Number(req.params.docId), verified, currentUser(req).id);
  res.json(updated);
});

employeesRouter.get("/:id/documents/:docId/file", async (req, res) => {
  const { path, name } = await documentFile(Number(req.params.id), Number(req.params.docId), currentUser(req));
  res.download(path, name);
});

const GENDERS: Record<string, "MALE" | "FEMALE" | "OTHER"> = { male: "MALE", m: "MALE", female: "FEMALE", f: "FEMALE", other: "OTHER" };

/**
 * Starting records from the "Employee Personal Information" Google Form export (CSV or Excel).
 * Headers are matched loosely; existing emails are skipped. Each new employee gets a code like EHB-2026-001.
 */
employeesRouter.post("/import", requireRole("HR"), sheetUpload.single("file"), async (req, res) => {
  const user = currentUser(req);
  if (!req.file) throw new HttpError(400, "Choose a file to import");
  const rows = await readSheet(req.file.buffer, req.file.originalname);
  const passwordHash = await bcrypt.hash(env.DEFAULT_PASSWORD, 10);
  const created: { code: string; fullName: string; email: string }[] = [];
  const skipped: { row: number; reason: string }[] = [];
  const managerLinks: { employeeId: number; manager: string }[] = [];

  for (const [i, row] of rows.entries()) {
    const rowNo = i + 2;
    const email = pickString(row, ["workemail", "officialemail", "companyemail", "email", "emailaddress"])?.toLowerCase();
    const fullName = pickString(row, ["fullname", "name", "employeename"]);
    if (!email || !fullName) { skipped.push({ row: rowNo, reason: "Missing name or email" }); continue; }
    if (await prisma.employee.findUnique({ where: { email }, select: { id: true } })) {
      skipped.push({ row: rowNo, reason: `${email} already exists` }); continue;
    }
    const joining = parseSheetDate(pickString(row, ["joiningdate", "dateofjoining", "doj", "joindate"]) ?? null) ?? todayYmd();
    const deptName = pickString(row, ["department", "dept"]);
    const department = deptName
      ? await prisma.department.upsert({ where: { name: deptName }, create: { name: deptName }, update: {} })
      : null;
    const machineId = pickString(row, ["machineid", "biometricid", "attendanceid"]);
    if (machineId && (await prisma.employee.findUnique({ where: { machineId }, select: { id: true } }))) {
      skipped.push({ row: rowNo, reason: `Machine ID ${machineId} is already assigned` }); continue;
    }
    const dob = parseSheetDate(pickString(row, ["dateofbirth", "dob", "birthdate"]) ?? null);
    const gender = GENDERS[(pickString(row, ["gender", "sex"]) ?? "").toLowerCase()] ?? null;
    const salary = parseSheetNumber(pickString(row, ["grosssalary", "salary"]));
    const code = await nextEmployeeCode(Number(joining.slice(0, 4)));
    const emp = await prisma.employee.create({
      data: {
        code, email, fullName, passwordHash, gender, machineId,
        joiningDate: toDate(joining),
        dateOfBirth: dob ? toDate(dob) : null,
        departmentId: department?.id ?? null,
        designation: pickString(row, ["designation", "jobtitle", "position"]),
        fatherName: pickString(row, ["fathername", "fathersname", "fatherhusbandname"]),
        phone: pickString(row, ["phone", "mobile", "mobilenumber", "phonenumber", "contactnumber", "contactno"]),
        personalEmail: pickString(row, ["personalemail"]),
        address: pickString(row, ["address", "currentaddress", "residentialaddress"]),
        cnic: pickString(row, ["cnic", "cnicnumber", "cnicno", "nationalid"]),
        maritalStatus: pickString(row, ["maritalstatus"]),
        familyDetails: pickString(row, ["familydetails", "dependents"]),
        emergencyContactName: pickString(row, ["emergencycontactname", "emergencycontact"]),
        emergencyContactPhone: pickString(row, ["emergencycontactnumber", "emergencycontactphone", "emergencyphone"]),
        bankName: pickString(row, ["bankname", "bank"]),
        bankAccount: pickString(row, ["bankaccount", "accountnumber", "iban", "accountno"]),
        grossSalary: salary,
      },
    });
    created.push({ code, fullName, email });
    const manager = pickString(row, ["manageremail", "linemanageremail", "linemanager", "manager", "reportingto"]);
    if (manager) managerLinks.push({ employeeId: emp.id, manager: manager.toLowerCase() });
  }

  // Link managers after everyone exists (manager column may hold an email or an employee code).
  let managersLinked = 0;
  for (const link of managerLinks) {
    const mgr = await prisma.employee.findFirst({
      where: { OR: [{ email: link.manager }, { code: { equals: link.manager, mode: "insensitive" } }] },
      select: { id: true, roles: true },
    });
    if (!mgr || mgr.id === link.employeeId) continue;
    await prisma.employee.update({ where: { id: link.employeeId }, data: { managerId: mgr.id } });
    if (!mgr.roles.includes("LINE_MANAGER")) {
      await prisma.employee.update({ where: { id: mgr.id }, data: { roles: { push: "LINE_MANAGER" } } });
      mgr.roles.push("LINE_MANAGER");
    }
    managersLinked++;
  }

  await audit(user.id, "IMPORT", "Employee", null, { fileName: req.file.originalname, created: created.length, skipped: skipped.length });
  res.json({ rowsRead: rows.length, created, skipped, managersLinked, initialPassword: env.DEFAULT_PASSWORD });
});
