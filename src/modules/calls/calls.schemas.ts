import { z } from "zod";

export const createCallSchema = z.object({
  leadId: z.string().uuid(),
  direction: z.enum(["INBOUND", "OUTBOUND"]),
  status: z.enum(["INITIATED", "RINGING", "ANSWERED", "MISSED", "BUSY", "FAILED", "COMPLETED"]).default("COMPLETED"),
  disposition: z.enum([
    "INTERESTED", "FOLLOW_UP", "NOT_INTERESTED", "WRONG_NUMBER", "NO_ANSWER", "BUSY", "CONVERTED", "OTHER"
  ]).optional(),
  fromNumber: z.string().trim().max(20).optional().or(z.literal("")),
  toNumber: z.string().trim().max(20).optional().or(z.literal("")),
  startedAt: z.string().datetime({ offset: true }).optional(),
  answeredAt: z.string().datetime({ offset: true }).optional(),
  endedAt: z.string().datetime({ offset: true }).optional(),
  durationSeconds: z.number().int().min(0).max(86400).default(0),
  remarks: z.string().trim().max(5000).optional().or(z.literal("")),
  nextCallAt: z.string().datetime({ offset: true }).optional(),
  followUpTitle: z.string().trim().min(2).max(200).optional()
}).refine((data) => !data.nextCallAt || data.disposition === "FOLLOW_UP", {
  message: "A next-call date requires the FOLLOW_UP disposition",
  path: ["nextCallAt"]
}).refine((data) => !data.nextCallAt || Boolean(data.followUpTitle), {
  message: "A follow-up title is required when scheduling the next call",
  path: ["followUpTitle"]
});
