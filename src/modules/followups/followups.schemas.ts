import { z } from "zod";

export const followUpStatusSchema = z.enum(["PENDING", "COMPLETED", "CANCELLED", "OVERDUE"]);

export const createFollowUpSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(5000).optional().or(z.literal("")),
  scheduledAt: z.string().datetime({ offset: true }),
  leadId: z.string().uuid(),
  assignedToId: z.string().uuid().optional()
});

export const updateFollowUpSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(5000).optional().or(z.literal("")),
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  status: z.enum(["PENDING", "COMPLETED", "CANCELLED"]).optional()
}).refine((data) => Object.keys(data).length > 0, "At least one field is required");
