import fs from "node:fs";
import { prisma } from "../lib/prisma.js";
import { audit, diff } from "../lib/audit.js";
import { absoluteUploadPath, relativeUploadPath } from "../lib/upload.js";
import { HttpError } from "../middleware/error.js";
import { hasRole, type AuthUser } from "../middleware/auth.js";
import type { EmployeeDocumentCategory, Prisma } from "../generated/prisma/client.js";

/**
 * An employee's own personal documents (My profile → My documents): the employee uploads, lists and
 * deletes their own; HR may also see them (audited, VIEW_SENSITIVE) and verify one. Nobody else — Line
 * Manager, HOD, Finance, Admin, Management — may see or list them, the same boundary as qualification
 * records and the CNIC / family-details fields in modules/employees.ts.
 */
export const canSeeDocuments = (viewer: AuthUser, employeeId: number) => viewer.id === employeeId || hasRole(viewer, "HR");

function assertAccess(viewer: AuthUser, employeeId: number) {
  if (!canSeeDocuments(viewer, employeeId)) throw new HttpError(403, "You do not have access to this employee's documents");
}

const include = {
  uploadedBy: { select: { fullName: true } },
  verifiedBy: { select: { fullName: true } },
} satisfies Prisma.EmployeeDocumentInclude;

type Row = Prisma.EmployeeDocumentGetPayload<{ include: typeof include }>;

function present(d: Row) {
  return {
    id: d.id,
    employeeId: d.employeeId,
    category: d.category,
    title: d.title,
    fileName: d.fileName,
    mimeType: d.mimeType,
    size: d.size,
    uploadedBy: d.uploadedBy.fullName,
    uploadedById: d.uploadedById,
    verifiedAt: d.verifiedAt,
    verifiedBy: d.verifiedBy?.fullName ?? null,
    verified: !!d.verifiedAt,
    createdAt: d.createdAt,
  };
}

export async function listDocuments(employeeId: number, viewer: AuthUser) {
  assertAccess(viewer, employeeId);
  if (!(await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true } }))) {
    throw new HttpError(404, "Employee not found");
  }
  const rows = await prisma.employeeDocument.findMany({ where: { employeeId }, include, orderBy: { createdAt: "desc" } });
  if (viewer.id !== employeeId && hasRole(viewer, "HR")) {
    await audit(viewer.id, "VIEW_SENSITIVE", "EmployeeDocument", employeeId, { employeeId });
  }
  return rows.map(present);
}

/** Only the employee themselves ever uploads their own documents (never HR, on their behalf). */
export async function createDocument(employeeId: number, category: EmployeeDocumentCategory, title: string, file: Express.Multer.File, actorId: number) {
  if (!(await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true } }))) {
    throw new HttpError(404, "Employee not found");
  }
  const created = await prisma.employeeDocument.create({
    data: { employeeId, category, title, path: relativeUploadPath(file.path), fileName: file.originalname, mimeType: file.mimetype, size: file.size, uploadedById: actorId },
    include,
  });
  await audit(actorId, "CREATE", "EmployeeDocument", created.id, { employeeId, category, title, fileName: file.originalname, size: file.size } as Prisma.InputJsonValue);
  return present(created);
}

/** Self deletes their own, only while HR has not yet verified it; HR un-verifies first to allow a redo. */
export async function deleteDocument(employeeId: number, id: number, actor: AuthUser) {
  const before = await prisma.employeeDocument.findUnique({ where: { id } });
  if (!before || before.employeeId !== employeeId) throw new HttpError(404, "Document not found");
  if (before.uploadedById !== actor.id) throw new HttpError(403, "You can only delete your own documents");
  if (before.verifiedAt) throw new HttpError(403, "A verified document can only be removed once HR un-verifies it");
  await prisma.employeeDocument.delete({ where: { id } });
  await audit(actor.id, "DELETE", "EmployeeDocument", id, { employeeId, category: before.category, title: before.title, fileName: before.fileName } as Prisma.InputJsonValue);
  fs.rm(absoluteUploadPath(before.path), { force: true }, () => {});
}

/** HR only: mark a document verified, or undo that. */
export async function setDocumentVerified(employeeId: number, id: number, verified: boolean, actorId: number) {
  const before = await prisma.employeeDocument.findUnique({ where: { id } });
  if (!before || before.employeeId !== employeeId) throw new HttpError(404, "Document not found");
  const updated = await prisma.employeeDocument.update({
    where: { id },
    data: verified ? { verifiedAt: new Date(), verifiedBy: { connect: { id: actorId } } } : { verifiedAt: null, verifiedBy: { disconnect: true } },
    include,
  });
  await audit(actorId, "UPDATE", "EmployeeDocument", id, { employeeId, changes: diff({ verifiedAt: before.verifiedAt }, { verifiedAt: updated.verifiedAt }) } as Prisma.InputJsonValue);
  return present(updated);
}

export async function documentFile(employeeId: number, id: number, viewer: AuthUser) {
  const d = await prisma.employeeDocument.findUnique({ where: { id } });
  if (!d || d.employeeId !== employeeId) throw new HttpError(404, "Document not found");
  assertAccess(viewer, employeeId);
  if (viewer.id !== employeeId) await audit(viewer.id, "VIEW_SENSITIVE", "EmployeeDocument", id, { employeeId, download: true });
  return { path: absoluteUploadPath(d.path), name: d.fileName };
}
