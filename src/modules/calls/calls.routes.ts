import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { parseDateRange, parsePagination } from "../../lib/crm.js";
import { authenticate } from "../../middleware/authenticate.js";
import { requireAnyPermission, requirePermission } from "../../middleware/require-permission.js";
import { createCallSchema } from "./calls.schemas.js";

export const callsRouter = Router();

const callSelect = {
  id: true, direction: true, status: true, disposition: true, fromNumber: true, toNumber: true,
  startedAt: true, answeredAt: true, endedAt: true, durationSeconds: true, remarks: true,
  leadId: true, agentId: true, createdAt: true,
  lead: { select: { id: true, name: true, phone: true } },
  agent: { select: { id: true, name: true, email: true } }
} as const;

callsRouter.use(authenticate);
callsRouter.use(requireAnyPermission("calls:read:all", "calls:read:own", "calls:write"));

callsRouter.get("/", async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query.page, req.query.limit);
    const range = parseDateRange(req.query.from, req.query.to);
    const where = {
      ...(!req.auth!.permissions.includes("calls:read:all") ? { agentId: req.auth!.id } : {}),
      ...(typeof req.query.leadId === "string" ? { leadId: req.query.leadId } : {}),
      createdAt: { gte: range.from, lt: range.toExclusive }
    };
    const [calls, total] = await prisma.$transaction([
      prisma.call.findMany({ where, select: callSelect, orderBy: { createdAt: "desc" }, skip, take: limit }),
      prisma.call.count({ where })
    ]);
    res.status(200).json({ success: true, data: { calls, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
  } catch (error) { next(error); }
});

callsRouter.post("/", requirePermission("calls:write"), async (req, res, next) => {
  try {
    const parsed = createCallSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid call details", errors: parsed.error.flatten() });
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
      select: { id: true }
    });
    if (!lead) {
      res.status(404).json({ success: false, message: "Lead not found" });
      return;
    }

    const call = await prisma.$transaction(async (tx) => {
      const created = await tx.call.create({
        data: {
          leadId: input.leadId,
          agentId: req.auth!.id,
          direction: input.direction,
          status: input.status,
          disposition: input.disposition,
          fromNumber: input.fromNumber || null,
          toNumber: input.toNumber || null,
          startedAt: input.startedAt ? new Date(input.startedAt) : null,
          answeredAt: input.answeredAt ? new Date(input.answeredAt) : null,
          endedAt: input.endedAt ? new Date(input.endedAt) : null,
          durationSeconds: input.durationSeconds,
          remarks: input.remarks || null
        },
        select: callSelect
      });
      if (input.nextCallAt && input.followUpTitle) {
        await tx.followUp.create({
          data: {
            title: input.followUpTitle,
            scheduledAt: new Date(input.nextCallAt),
            leadId: input.leadId,
            assignedToId: req.auth!.id,
            createdById: req.auth!.id
          }
        });
        await tx.lead.update({ where: { id: input.leadId }, data: { status: "FOLLOW_UP" } });
      } else if (input.disposition === "INTERESTED" || input.disposition === "NOT_INTERESTED" || input.disposition === "CONVERTED") {
        await tx.lead.update({
          where: { id: input.leadId },
          data: { status: input.disposition }
        });
      }
      return created;
    });
    res.status(201).json({ success: true, data: { call } });
  } catch (error) { next(error); }
});
