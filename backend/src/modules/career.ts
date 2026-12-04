// Promotion & Increment Policy: the eligibility picture, open requests and decision history for one employee
// (HR, Management, their Line Manager and HOD), and the employee's own outcome-only list. Raising, HR's step and
// Management's decision go through the generic request engine (POST /requests/increment | /requests/promotion).
import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { audit } from "../lib/audit.js";
import { HttpError } from "../middleware/error.js";
import { currentUser, hasRole, requireAuth } from "../middleware/auth.js";
import { canRaiseFor, canSeeCareer, careerOverview, myCareerDecisions } from "../services/career.js";

export const careerRouter = Router();
careerRouter.use(requireAuth);

// The active designation names, for a promotion's proposed designation (the full list with counts is HR-only).
careerRouter.get("/designations", async (_req, res) => {
  const rows = await prisma.designation.findMany({ where: { active: true }, select: { name: true }, orderBy: { name: "asc" } });
  res.json(rows.map((r) => r.name));
});

careerRouter.get("/mine", async (req, res) => {
  res.json(await myCareerDecisions(currentUser(req).id));
});

careerRouter.get("/employee/:id", async (req, res) => {
  const user = currentUser(req);
  const id = Number(req.params.id);
  const subject = await prisma.employee.findUnique({ where: { id }, select: { id: true, managerId: true, department: { select: { hodId: true } } } });
  if (!subject) throw new HttpError(404, "Employee not found");
  if (!canSeeCareer(user, subject)) throw new HttpError(403, "You do not have access to this employee's increment and promotion history");
  const overview = await careerOverview(id);
  if (hasRole(user, "HR", "MANAGEMENT")) await audit(user.id, "VIEW_SENSITIVE", "CareerHistory", id, {});
  res.json({ ...overview, canRaise: canRaiseFor(user, subject), raiserIsHr: hasRole(user, "HR") });
});
