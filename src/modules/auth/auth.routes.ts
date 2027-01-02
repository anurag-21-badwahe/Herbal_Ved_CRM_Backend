import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../../config/env.js";
import { loginSchema } from "./auth.schemas.js";
import { clearRefreshCookie, REFRESH_COOKIE_NAME, setRefreshCookie } from "./auth.cookies.js";
import { getCurrentUser, login, logout, refreshSession } from "./auth.service.js";
import { authenticate } from "../../middleware/authenticate.js";

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many login attempts. Please try again later." }
});

function validateCookieRequestOrigin(req: import("express").Request, res: import("express").Response): boolean {
  const origin = req.headers.origin;
  if (origin && origin !== env.FRONTEND_URL) {
    res.status(403).json({ success: false, message: "Request origin is not allowed" });
    return false;
  }
  return true;
}

function parseLogin(body: unknown) {
  const result = loginSchema.safeParse(body);
  if (!result.success) {
    throw Object.assign(new Error("Please provide a valid email and password"), { statusCode: 400 });
  }
  return result.data;
}

authRouter.post("/login", loginLimiter, async (req, res, next) => {
  try {
    const session = await login(parseLogin(req.body));
    setRefreshCookie(res, session.refreshToken);
    res.status(200).json({ success: true, data: { accessToken: session.accessToken, user: session.user } });
  } catch (error) { next(error); }
});

authRouter.post("/refresh", async (req, res, next) => {
  if (!validateCookieRequestOrigin(req, res)) return;
  const token = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  if (!token) {
    clearRefreshCookie(res);
    res.status(401).json({ success: false, message: "Refresh token is missing" });
    return;
  }

  try {
    const session = await refreshSession(token);
    if (!session) {
      clearRefreshCookie(res);
      res.status(401).json({ success: false, message: "Session expired. Please log in again" });
      return;
    }
    setRefreshCookie(res, session.refreshToken);
    res.status(200).json({ success: true, data: { accessToken: session.accessToken } });
  } catch (error) {
    next(error);
  }
});

authRouter.post("/logout", async (req, res, next) => {
  if (!validateCookieRequestOrigin(req, res)) return;
  try {
    await logout(req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined);
    clearRefreshCookie(res);
    res.status(200).json({ success: true, message: "Logged out successfully" });
  } catch (error) { next(error); }
});

authRouter.get("/me", authenticate, async (req, res, next) => {
  try {
    const user = await getCurrentUser(req.auth!.id);
    if (!user) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }
    res.status(200).json({ success: true, data: { user } });
  } catch (error) { next(error); }
});
