import type { ErrorRequestHandler } from "express";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  logger.error({ err: error, path: req.path, method: req.method }, "Request failed");

  const knownStatusCode =
    typeof error === "object" && error !== null && "statusCode" in error &&
    typeof error.statusCode === "number"
      ? error.statusCode
      : undefined;
  const prismaCode = typeof error === "object" && error !== null && "code" in error
    ? error.code
    : undefined;
  const statusCode = knownStatusCode ?? (prismaCode === "P2002" ? 409 : prismaCode === "P2025" ? 404 : 500);
  const safeMessage = prismaCode === "P2002"
    ? "A record with this value already exists"
    : prismaCode === "P2025"
      ? "Requested record was not found"
      : statusCode === 500 && env.NODE_ENV === "production"
        ? "Internal server error"
        : error instanceof Error ? error.message : "Unknown error";

  res.status(statusCode).json({
    success: false,
    message: safeMessage
  });
};
