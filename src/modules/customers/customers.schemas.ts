import { z } from "zod";

export const customerInputSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(7).max(20),
  alternatePhone: z.string().trim().max(20).optional().or(z.literal("")),
  email: z.string().trim().email().transform((value) => value.toLowerCase()).optional().or(z.literal("")),
  addressLine1: z.string().trim().max(200).optional().or(z.literal("")),
  addressLine2: z.string().trim().max(200).optional().or(z.literal("")),
  city: z.string().trim().max(100).optional().or(z.literal("")),
  state: z.string().trim().max(100).optional().or(z.literal("")),
  pincode: z.string().trim().max(20).optional().or(z.literal("")),
  notes: z.string().trim().max(5000).optional().or(z.literal(""))
});

export const updateCustomerSchema = customerInputSchema.partial()
  .refine((data) => Object.keys(data).length > 0, "At least one field is required");
