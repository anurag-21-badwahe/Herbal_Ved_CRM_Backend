import { Router } from "express";
import argon2 from "argon2";
import { getPathParam } from "../../lib/crm.js";
import { prisma } from "../../lib/prisma.js";
import { authenticate } from "../../middleware/authenticate.js";
import { requirePermission } from "../../middleware/require-permission.js";
import { createUserSchema, updateUserSchema, updateUserStatusSchema } from "./users.schemas.js";

export const usersRouter = Router();
usersRouter.use(authenticate);

const publicUserSelect = {
  id: true, name: true, email: true, phone: true, status: true,
  lastLoginAt: true, createdAt: true,
  role: { select: { id: true, name: true } }
} as const;

usersRouter.post("/", requirePermission("users:write"), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid user details", errors: parsed.error.flatten() });
      return;
    }
    const input = parsed.data;
    const role = await prisma.role.findUnique({ where: { name: input.role } });
    if (!role) {
      res.status(500).json({ success: false, message: `Role ${input.role} is not configured. Run the database seed.` });
      return;
    }

    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    const user = await prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        phone: input.phone || null,
        passwordHash,
        roleId: role.id
      },
      select: publicUserSelect
    });
    res.status(201).json({ success: true, data: { user } });
  } catch (error) { next(error); }
});

usersRouter.get("/", requirePermission("users:read"), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const where = search ? {
      OR: [
        { name: { contains: search, mode: "insensitive" as const } },
        { email: { contains: search, mode: "insensitive" as const } },
        { phone: { contains: search } }
      ]
    } : {};

    const [users, total] = await prisma.$transaction([
      prisma.user.findMany({ where, select: publicUserSelect, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
      prisma.user.count({ where })
    ]);
    res.status(200).json({ success: true, data: { users, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
  } catch (error) { next(error); }
});

usersRouter.get("/:id", requirePermission("users:read"), async (req, res, next) => {
  try {
    const id = getPathParam(req, "id");
    const user = await prisma.user.findUnique({ where: { id }, select: publicUserSelect });
    if (!user) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }
    res.status(200).json({ success: true, data: { user } });
  } catch (error) { next(error); }
});

usersRouter.patch("/:id", requirePermission("users:write"), async (req, res, next) => {
  try {
    const id = getPathParam(req, "id");
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid user details", errors: parsed.error.flatten() });
      return;
    }
    const input = parsed.data;
    if (id === req.auth!.id && input.role) {
      res.status(400).json({ success: false, message: "You cannot change your own role" });
      return;
    }
    const role = input.role ? await prisma.role.findUnique({ where: { name: input.role } }) : null;
    if (input.role && !role) {
      res.status(500).json({ success: false, message: `Role ${input.role} is not configured. Run the database seed.` });
      return;
    }
    const user = await prisma.user.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
        ...(role ? { roleId: role.id } : {})
      },
      select: publicUserSelect
    });
    res.status(200).json({ success: true, data: { user } });
  } catch (error) { next(error); }
});

usersRouter.patch("/:id/status", requirePermission("users:deactivate"), async (req, res, next) => {
  try {
    const id = getPathParam(req, "id");
    const parsed = updateUserStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Status must be ACTIVE, INACTIVE or SUSPENDED" });
      return;
    }
    if (id === req.auth!.id && parsed.data.status !== "ACTIVE") {
      res.status(400).json({ success: false, message: "You cannot deactivate your own account" });
      return;
    }
    const user = await prisma.user.update({
      where: { id },
      data: { status: parsed.data.status },
      select: publicUserSelect
    });
    if (parsed.data.status !== "ACTIVE") {
      await prisma.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() }
      });
    }
    res.status(200).json({ success: true, data: { user } });
  } catch (error) { next(error); }
});
