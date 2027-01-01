import { Router } from "express";
import { prisma } from "../../lib/prisma.js";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Herbal Ved CRM API is running",
    timestamp: new Date().toISOString()
  });
});

healthRouter.get("/db", async (_req, res, next) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      success: true,
      database: "connected"
    });
  } catch (error) {
    next(error);
  }
});
