import type { RequestHandler } from "express";
import { prisma } from "../lib/prisma.js";
import { verifyAccessToken } from "../modules/auth/auth.tokens.js";

export const authenticate: RequestHandler = async (req, res, next) => {
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return;
  }

  try {
    const userId = verifyAccessToken(authorization.slice(7));
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        role: {
          select: {
            name: true,
            permissions: { select: { permission: { select: { key: true } } } }
          }
        }
      }
    });

    if (!user || user.status !== "ACTIVE") {
      res.status(401).json({ success: false, message: "Account is unavailable" });
      return;
    }

    req.auth = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role.name,
      permissions: user.role.permissions.map((item) => item.permission.key)
    };
    next();
  } catch {
    res.status(401).json({ success: false, message: "Invalid or expired access token" });
  }
};
