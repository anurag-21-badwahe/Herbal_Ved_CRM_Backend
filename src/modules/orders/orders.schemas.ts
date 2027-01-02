import { z } from "zod";

const moneySchema = z.number().finite().min(0).max(1_000_000_000)
  .refine((amount) => Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-7, "Amount must have at most two decimal places");

const jsonValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const orderStatusSchema = z.enum(["NEW", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED"]);

export const createOrderSchema = z.object({
  orderNumber: z.string().trim().min(2).max(100).optional(),
  customerId: z.string().uuid(),
  leadId: z.string().uuid().optional(),
  status: orderStatusSchema.default("NEW"),
  paymentMethod: z.enum(["COD", "PREPAID", "OTHER"]).default("COD"),
  shippingCharge: moneySchema.default(0),
  discount: moneySchema.default(0),
  shippingAddress: z.record(z.string(), jsonValueSchema),
  notes: z.string().trim().max(5000).optional().or(z.literal("")),
  items: z.array(z.object({
    productId: z.string().uuid().optional(),
    productName: z.string().trim().min(1).max(200),
    sku: z.string().trim().max(100).optional().or(z.literal("")),
    quantity: z.number().int().positive().max(100000),
    unitPrice: moneySchema
  })).min(1).max(100)
});

export const updateOrderSchema = z.object({
  status: orderStatusSchema.optional(),
  paymentMethod: z.enum(["COD", "PREPAID", "OTHER"]).optional(),
  shippingCharge: moneySchema.optional(),
  discount: moneySchema.optional(),
  shippingAddress: z.record(z.string(), jsonValueSchema).optional(),
  notes: z.string().trim().max(5000).optional().or(z.literal(""))
}).refine((data) => Object.keys(data).length > 0, "At least one field is required");

export const createPaymentSchema = z.object({
  method: z.enum(["COD", "PREPAID", "OTHER"]),
  status: z.enum(["PENDING", "PAID", "FAILED", "REFUNDED", "PARTIALLY_REFUNDED"]).default("PENDING"),
  amount: moneySchema.refine((amount) => amount > 0, "Amount must be greater than zero"),
  provider: z.string().trim().max(100).optional().or(z.literal("")),
  providerPaymentId: z.string().trim().max(200).optional().or(z.literal(""))
});

export const updatePaymentSchema = z.object({
  status: z.enum(["PENDING", "PAID", "FAILED", "REFUNDED", "PARTIALLY_REFUNDED"]).optional(),
  method: z.enum(["COD", "PREPAID", "OTHER"]).optional(),
  amount: moneySchema.refine((amount) => amount > 0, "Amount must be greater than zero").optional(),
  provider: z.string().trim().max(100).optional().or(z.literal(""))
}).refine((data) => Object.keys(data).length > 0, "At least one field is required");

export const createShipmentSchema = z.object({
  provider: z.string().trim().min(1).max(100).default("MANUAL"),
  providerShipmentId: z.string().trim().max(200).optional().or(z.literal("")),
  awbNumber: z.string().trim().max(100).optional().or(z.literal("")),
  courierName: z.string().trim().max(100).optional().or(z.literal("")),
  status: z.enum(["NOT_CREATED", "CREATED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED", "RTO", "CANCELLED", "EXCEPTION"]).default("CREATED"),
  trackingUrl: z.string().url().optional().or(z.literal(""))
});

export const updateShipmentSchema = createShipmentSchema.partial()
  .refine((data) => Object.keys(data).length > 0, "At least one field is required");
