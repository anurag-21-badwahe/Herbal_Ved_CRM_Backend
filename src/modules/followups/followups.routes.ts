import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { getPathParam, parsePagination } from "../../lib/crm.js";
import { authenticate } from "../../middleware/authenticate.js";
import { requireAnyPermission, requirePermission } from "../../middleware/require-permission.js";
import { createFollowUpSchema, followUpStatusSchema, updateFollowUpSchema } from "./followups.schemas.js";

export const followUpsRouter = Router();

const followUpSelect = {
  id: true, title: true, description: true, scheduledAt: true, status: true, completedAt: true,
  leadId: true, assignedToId: true, createdById: true, createdAt: true,
  lead: { select: { id: true, name: true, phone: true, status: true } },
  assignedTo: { select: { id: true, name: true, email: true } }
} as const;

function visibleFollowUpWhere(userId: string, canReadAll: boolean) {
  return canReadAll ? {} : { assignedToId: userId };
}

followUpsRouter.use(authenticate);
followUpsRouter.use(requireAnyPermission(
  "followups:read:all", "followups:read:own", "followups:write"
));

followUpsRouter.get("/reminders", async (req, res, next) => {
  try {
    const now = new Date();
    const where = {
      ...visibleFollowUpWhere(req.auth!.id, req.auth!.permissions.includes("followups:read:all")),
      status: "PENDING" as const,
      scheduledAt: { lte: now }
    };
    const reminders = await prisma.followUp.findMany({
      where,
      select: followUpSelect,
      orderBy: { scheduledAt: "asc" },
      take: 100
    });
    res.status(200).json({
      success: true,
      data: { reminders: reminders.map((reminder) => ({ ...reminder, status: "OVERDUE" })) }
    });
  } catch (error) { next(error); }
});

followUpsRouter.get("/", async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query.page, req.query.limit);
    const parsedStatus = req.query.status === undefined ? undefined : followUpStatusSchema.safeParse(req.query.status);
    if (parsedStatus && !parsedStatus.success) {
      res.status(400).json({ success: false, message: "Invalid follow-up status filter" });
      return;
    }
    const status = parsedStatus?.success ? parsedStatus.data : undefined;
    const where = {
      ...visibleFollowUpWhere(req.auth!.id, req.auth!.permissions.includes("followups:read:all")),
      ...(status === "OVERDUE"
        ? { status: "PENDING" as const, scheduledAt: { lte: new Date() } }
        : status ? { status } : {}),
      ...(typeof req.query.leadId === "string" ? { leadId: req.query.leadId } : {})
    };
    const [followUps, total] = await prisma.$transaction([
      prisma.followUp.findMany({ where, select: followUpSelect, orderBy: { scheduledAt: "asc" }, skip, take: limit }),
      prisma.followUp.count({ where })
    ]);
    res.status(200).json({ success: true, data: { followUps, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
  } catch (error) { next(error); }
});

followUpsRouter.post("/", requirePermission("followups:write"), async (req, res, next) => {
  try {
    const parsed = createFollowUpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid follow-up details", errors: parsed.error.flatten() });
      return;
    }
    const input = parsed.data;
    const lead = await prisma.lead.findFirst({
      where: {
        id: input.leadId,
        ...(!req.auth!.permissions.includes("leads:read:all")
          ? { OR: [{ assignedToId: req.auth!.id }, { createdById: req.auth!.id }] }
          : {})
      },
      select: { id: true, assignedToId: true }
    });
    if (!lead) {
      res.status(404).json({ success: false, message: "Lead not found" });
      return;
    }
    const assignedToId = input.assignedToId ?? lead.assignedToId ?? req.auth!.id;
    if (!req.auth!.permissions.includes("followups:read:all") && assignedToId !== req.auth!.id) {
      res.status(403).json({ success: false, message: "You can only assign follow-ups to yourself" });
      return;
    }
    const assignee = await prisma.user.findFirst({
      where: { id: assignedToId, status: "ACTIVE" },
      select: { id: true }
    });
    if (!assignee) {
      res.status(400).json({ success: false, message: "Follow-up assignee must be active" });
      return;
    }
    const followUp = await prisma.followUp.create({
      data: {
        title: input.title,
        description: input.description || null,
        scheduledAt: new Date(input.scheduledAt),
        leadId: input.leadId,
        assignedToId,
        createdById: req.auth!.id
      },
      select: followUpSelect
    });
    res.status(201).json({ success: true, data: { followUp } });
  } catch (error) { next(error); }
});

followUpsRouter.patch("/:id", requirePermission("followups:write"), async (req, res, next) => {
  try {
    const parsed = updateFollowUpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid follow-up details", errors: parsed.error.flatten() });
      return;
    }
    const scope = visibleFollowUpWhere(req.auth!.id, req.auth!.permissions.includes("followups:read:all"));
    const existing = await prisma.followUp.findFirst({ where: { id: getPathParam(req, "id"), ...scope }, select: { id: true } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Follow-up not found" });
      return;
    }
    const input = parsed.data;
    const followUp = await prisma.followUp.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description || null } : {}),
        ...(input.scheduledAt !== undefined ? { scheduledAt: new Date(input.scheduledAt) } : {}),
        ...(input.status !== undefined ? {
          status: input.status,
          completedAt: input.status === "COMPLETED" ? new Date() : null
        } : {})
      },
      select: followUpSelect
    });
    res.status(200).json({ success: true, data: { followUp } });
  } catch (error) { next(error); }
});
