import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { getPathParam, parsePagination } from "../../lib/crm.js";
import { authenticate } from "../../middleware/authenticate.js";
import { requireAnyPermission, requirePermission } from "../../middleware/require-permission.js";
import { customerInputSchema, updateCustomerSchema } from "./customers.schemas.js";

export const customersRouter = Router();

const customerSelect = {
  id: true, name: true, phone: true, alternatePhone: true, email: true, addressLine1: true,
  addressLine2: true, city: true, state: true, pincode: true, notes: true,
  createdAt: true, updatedAt: true
} as const;

function visibleCustomerWhere(userId: string, canReadAll: boolean) {
  return canReadAll ? {} : {
    OR: [
      { orders: { some: { createdById: userId } } },
      { leads: { some: { assignedToId: userId } } }
    ]
  };
}

customersRouter.use(authenticate);
customersRouter.use(requireAnyPermission("orders:read:all", "orders:read:own", "orders:write"));

customersRouter.get("/", async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query.page, req.query.limit);
    const where = visibleCustomerWhere(req.auth!.id, req.auth!.permissions.includes("orders:read:all"));
    const [customers, total] = await prisma.$transaction([
      prisma.customer.findMany({ where, select: customerSelect, orderBy: { createdAt: "desc" }, skip, take: limit }),
      prisma.customer.count({ where })
    ]);
    res.status(200).json({ success: true, data: { customers, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
  } catch (error) { next(error); }
});

customersRouter.post("/", requirePermission("orders:write"), async (req, res, next) => {
  try {
    const parsed = customerInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid customer details", errors: parsed.error.flatten() });
      return;
    }
    const input = parsed.data;
    const customer = await prisma.customer.create({
      data: {
        ...input,
        alternatePhone: input.alternatePhone || null,
        email: input.email || null,
        addressLine1: input.addressLine1 || null,
        addressLine2: input.addressLine2 || null,
        city: input.city || null,
        state: input.state || null,
        pincode: input.pincode || null,
        notes: input.notes || null
      },
      select: customerSelect
    });
    res.status(201).json({ success: true, data: { customer } });
  } catch (error) { next(error); }
});

customersRouter.get("/:id", async (req, res, next) => {
  try {
    const customer = await prisma.customer.findFirst({
      where: { id: getPathParam(req, "id"), ...visibleCustomerWhere(req.auth!.id, req.auth!.permissions.includes("orders:read:all")) },
      select: customerSelect
    });
    if (!customer) {
      res.status(404).json({ success: false, message: "Customer not found" });
      return;
    }
    res.status(200).json({ success: true, data: { customer } });
  } catch (error) { next(error); }
});

customersRouter.patch("/:id", requirePermission("orders:write"), async (req, res, next) => {
  try {
    const parsed = updateCustomerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid customer details", errors: parsed.error.flatten() });
      return;
    }
    const scope = visibleCustomerWhere(req.auth!.id, req.auth!.permissions.includes("orders:read:all"));
    const existing = await prisma.customer.findFirst({ where: { id: getPathParam(req, "id"), ...scope }, select: { id: true } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Customer not found" });
      return;
    }
    const input = parsed.data;
    const customer = await prisma.customer.update({
      where: { id: existing.id },
      data: {
        ...input,
        ...(input.alternatePhone !== undefined ? { alternatePhone: input.alternatePhone || null } : {}),
        ...(input.email !== undefined ? { email: input.email || null } : {}),
        ...(input.addressLine1 !== undefined ? { addressLine1: input.addressLine1 || null } : {}),
        ...(input.addressLine2 !== undefined ? { addressLine2: input.addressLine2 || null } : {}),
        ...(input.city !== undefined ? { city: input.city || null } : {}),
        ...(input.state !== undefined ? { state: input.state || null } : {}),
        ...(input.pincode !== undefined ? { pincode: input.pincode || null } : {}),
        ...(input.notes !== undefined ? { notes: input.notes || null } : {})
      },
      select: customerSelect
    });
    res.status(200).json({ success: true, data: { customer } });
  } catch (error) { next(error); }
});
