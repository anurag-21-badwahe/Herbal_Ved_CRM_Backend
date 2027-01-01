import type { ErrorRequestHandler } from "express";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  logger.error({ err: error, path: req.path, method: req.method }, "Request failed");

  const statusCode =
    typeof error === "object" && error !== null && "statusCode" in error &&
    typeof error.statusCode === "number"
      ? error.statusCode
      : 500;

  res.status(statusCode).json({
    success: false,
    message: statusCode === 500 && env.NODE_ENV === "production"
      ? "Internal server error"
      : error instanceof Error ? error.message : "Unknown error"
  });
};
