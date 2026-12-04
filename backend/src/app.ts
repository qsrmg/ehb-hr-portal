import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import { healthRouter } from "./routes/health.js";
import { authRouter } from "./modules/auth.js";
import { employeesRouter } from "./modules/employees.js";
import { departmentsRouter } from "./modules/departments.js";
import { designationsRouter } from "./modules/designations.js";
import { dashboardRouter } from "./modules/dashboard.js";
import { financeRouter } from "./modules/finance.js";
import { attendanceRouter } from "./modules/attendance.js";
import { leaveRouter } from "./modules/leave.js";
import { requestsRouter } from "./modules/requests.js";
import { payrollRouter } from "./modules/payroll.js";
import { documentsRouter } from "./modules/documents.js";
import { adminRouter } from "./modules/admin.js";
import { expensesRouter } from "./modules/expenses.js";
import { travelRouter } from "./modules/travel.js";
import { loansRouter } from "./modules/loans.js";
import { assetsRouter } from "./modules/assets.js";
import { exitsRouter } from "./modules/exits.js";
import { performanceRouter } from "./modules/performance.js";
import { hiringRouter } from "./modules/hiring.js";
import { activityRouter } from "./modules/activity.js";
import { tasksRouter } from "./modules/tasks.js";
import { policiesRouter } from "./modules/policies.js";
import { relativesRouter } from "./modules/relatives.js";
import { careerRouter } from "./modules/career.js";
import { errorHandler, notFound } from "./middleware/error.js";

export const app = express();

// Trusts one reverse-proxy hop (e.g. Render, or any load balancer in front of this app) so req.ip reflects
// the real client address from X-Forwarded-For — needed for the login rate limiter to key by real IP.
app.set("trust proxy", 1);

app.use(helmet());
app.use(cors({ origin: env.CORS_ORIGIN, credentials: true, exposedHeaders: ["Content-Disposition"] }));
app.use(express.json());
if (env.NODE_ENV !== "test") app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));

app.use("/api/health", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/employees", employeesRouter);
app.use("/api/departments", departmentsRouter);
app.use("/api/designations", designationsRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/finance", financeRouter);
app.use("/api/attendance", attendanceRouter);
app.use("/api/leave", leaveRouter);
app.use("/api/requests", requestsRouter);
app.use("/api/career", careerRouter);
app.use("/api/payroll", payrollRouter);
app.use("/api/documents", documentsRouter);
app.use("/api/expenses", expensesRouter);
app.use("/api/travel", travelRouter);
app.use("/api/loans", loansRouter);
app.use("/api/assets", assetsRouter);
app.use("/api/exits", exitsRouter);
app.use("/api/performance", performanceRouter);
app.use("/api/hiring", hiringRouter);
app.use("/api/activity", activityRouter);
app.use("/api/tasks", tasksRouter);
app.use("/api/policies", policiesRouter);
app.use("/api/relatives", relativesRouter);
app.use("/api", adminRouter);

app.use(notFound);
app.use(errorHandler);
