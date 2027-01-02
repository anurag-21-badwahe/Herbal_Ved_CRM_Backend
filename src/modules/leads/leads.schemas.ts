import { z } from "zod";

export const leadSourceSchema = z.enum([
  "WEBSITE", "INSTAGRAM", "FACEBOOK", "WHATSAPP", "REFERRAL", "MANUAL", "OTHER"
]);
export const leadStatusSchema = z.enum([
  "NEW", "ASSIGNED", "CONTACTED", "INTERESTED", "FOLLOW_UP", "NOT_INTERESTED", "CONVERTED", "LOST"
]);

export const createLeadSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(7).max(20),
  alternatePhone: z.string().trim().max(20).optional().or(z.literal("")),
  email: z.string().trim().email().transform((value) => value.toLowerCase()).optional().or(z.literal("")),
  city: z.string().trim().max(100).optional().or(z.literal("")),
  state: z.string().trim().max(100).optional().or(z.literal("")),
  source: leadSourceSchema.default("MANUAL"),
  status: leadStatusSchema.default("NEW"),
  interestedIn: z.string().trim().max(200).optional().or(z.literal("")),
  remarks: z.string().trim().max(5000).optional().or(z.literal("")),
  assignedToId: z.string().uuid().optional()
});

export const updateLeadSchema = createLeadSchema.omit({ assignedToId: true }).partial()
  .refine((data) => Object.keys(data).length > 0, "At least one field is required");

export const assignLeadSchema = z.object({
  assignedToId: z.string().uuid().nullable(),
  note: z.string().trim().max(1000).optional()
});

export const importLeadsSchema = z.object({
  leads: z.array(createLeadSchema).min(1).max(500)
});
