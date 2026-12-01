import { Router } from "express";
import { prisma } from "../lib/prisma.js";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", database: "connected" });
  } catch (err) {
    console.error("[health] database check failed:", err);
    res.status(503).json({ status: "degraded", database: "disconnected", message: "Service unavailable" });
  }
});
