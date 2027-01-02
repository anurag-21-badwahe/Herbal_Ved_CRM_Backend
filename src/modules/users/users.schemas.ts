import { z } from "zod";

const roleNameSchema = z.enum(["TELECALLER", "MANAGER"]);

export const createUserSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  phone: z.string().trim().min(7).max(20).optional().or(z.literal("")),
  password: z.string().min(12).max(200),
  role: roleNameSchema.default("TELECALLER")
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().min(7).max(20).optional().or(z.literal("")),
  role: roleNameSchema.optional()
}).refine((data) => Object.keys(data).length > 0, "At least one field is required");

export const updateUserStatusSchema = z.object({
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"])
});
