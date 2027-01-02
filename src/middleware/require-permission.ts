import type { RequestHandler } from "express";

export function requirePermission(permission: string): RequestHandler {
  return (req, res, next) => {
    if (!req.auth) {
      res.status(401).json({ success: false, message: "Authentication required" });
      return;
    }

    if (!req.auth.permissions.includes(permission)) {
      res.status(403).json({ success: false, message: "You do not have permission to perform this action" });
      return;
    }

    next();
  };
}

export function requireAnyPermission(...permissions: string[]): RequestHandler {
  return (req, res, next) => {
    if (!req.auth) {
      res.status(401).json({ success: false, message: "Authentication required" });
      return;
    }

    if (!permissions.some((permission) => req.auth!.permissions.includes(permission))) {
      res.status(403).json({ success: false, message: "You do not have permission to perform this action" });
      return;
    }

    next();
  };
}
