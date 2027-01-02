import { randomUUID } from "node:crypto";
import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { getPathParam, parseDateRange, parsePagination } from "../../lib/crm.js";
import { authenticate } from "../../middleware/authenticate.js";
import { requireAnyPermission, requirePermission } from "../../middleware/require-permission.js";
import {
  orderStatusSchema,
  createOrderSchema, createPaymentSchema, createShipmentSchema,
  updateOrderSchema, updatePaymentSchema, updateShipmentSchema
} from "./orders.schemas.js";

export const ordersRouter = Router();

const orderSelect = {
  id: true, orderNumber: true, customerId: true, leadId: true, createdById: true,
  status: true, paymentMethod: true, subtotal: true, shippingCharge: true, discount: true, total: true,
  shippingAddress: true, notes: true, createdAt: true, updatedAt: true,
  customer: { select: { id: true, name: true, phone: true, email: true } },
  lead: { select: { id: true, name: true, phone: true } },
  items: true,
  payments: { orderBy: { createdAt: "desc" as const } },
  shipments: { orderBy: { createdAt: "desc" as const } }
} as const;

function orderScope(userId: string, canReadAll: boolean) {
  return canReadAll ? {} : { createdById: userId };
}

function cents(amount: number): number {
  return Math.round(amount * 100);
}

function dollars(amount: number): number {
  return amount / 100;
}

function ensureSafeMoney(amount: number): boolean {
  return Number.isSafeInteger(amount);
}

async function getReadableOrder(orderId: string, userId: string, canReadAll: boolean) {
  return prisma.order.findFirst({
    where: { id: orderId, ...orderScope(userId, canReadAll) },
    select: { id: true, subtotal: true, shippingCharge: true, discount: true }
  });
}

ordersRouter.use(authenticate);
ordersRouter.use(requireAnyPermission("orders:read:all", "orders:read:own", "orders:write"));

ordersRouter.get("/", async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query.page, req.query.limit);
    const range = parseDateRange(req.query.from, req.query.to);
    const orderStatus = req.query.status === undefined
      ? undefined
      : orderStatusSchema.safeParse(req.query.status);
    if (orderStatus && !orderStatus.success) {
      res.status(400).json({ success: false, message: "Invalid order status filter" });
      return;
    }
    const where = {
      ...orderScope(req.auth!.id, req.auth!.permissions.includes("orders:read:all")),
      createdAt: { gte: range.from, lt: range.toExclusive },
      ...(orderStatus?.success ? { status: orderStatus.data } : {}),
      ...(typeof req.query.customerId === "string" ? { customerId: req.query.customerId } : {})
    };
    const [orders, total] = await prisma.$transaction([
      prisma.order.findMany({ where, select: orderSelect, orderBy: { createdAt: "desc" }, skip, take: limit }),
      prisma.order.count({ where })
    ]);
    res.status(200).json({ success: true, data: { orders, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
  } catch (error) { next(error); }
});

ordersRouter.post("/", requirePermission("orders:write"), async (req, res, next) => {
  try {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid order details", errors: parsed.error.flatten() });
      return;
    }
    const input = parsed.data;
    const subtotalCents = input.items.reduce(
      (sum, item) => sum + cents(item.unitPrice) * item.quantity,
      0
    );
    const shippingCents = cents(input.shippingCharge);
    const discountCents = cents(input.discount);
    const totalCents = subtotalCents + shippingCents - discountCents;
    if (![subtotalCents, totalCents].every(ensureSafeMoney) || totalCents < 0) {
      res.status(400).json({ success: false, message: "Order totals are invalid or exceed the supported range" });
      return;
    }

    const customer = await prisma.customer.findUnique({ where: { id: input.customerId }, select: { id: true } });
    if (!customer) {
      res.status(404).json({ success: false, message: "Customer not found" });
      return;
    }
    if (input.leadId) {
      const lead = await prisma.lead.findFirst({
        where: {
          id: input.leadId,
          ...(!req.auth!.permissions.includes("leads:read:all")
            ? { OR: [{ assignedToId: req.auth!.id }, { createdById: req.auth!.id }] }
            : {})
        },
        select: { id: true, customerId: true }
      });
      if (!lead) {
        res.status(404).json({ success: false, message: "Lead not found" });
        return;
      }
      if (lead.customerId && lead.customerId !== input.customerId) {
        res.status(400).json({ success: false, message: "Order customer does not match the lead's linked customer" });
        return;
      }
    }

    const productIds = [...new Set(input.items.flatMap((item) => item.productId ? [item.productId] : []))];
    if (productIds.length) {
      const products = await prisma.product.findMany({
        where: { id: { in: productIds }, isActive: true },
        select: { id: true, name: true, sku: true, price: true }
      });
      if (products.length !== productIds.length) {
        res.status(400).json({ success: false, message: "Every referenced product must exist and be active" });
        return;
      }
      const productsById = new Map(products.map((product) => [product.id, product]));
      const mismatchedItem = input.items.find((item) => {
        if (!item.productId) return false;
        const product = productsById.get(item.productId);
        return !product || item.productName !== product.name ||
          cents(item.unitPrice) !== cents(product.price.toNumber()) ||
          Boolean(item.sku && item.sku !== product.sku);
      });
      if (mismatchedItem) {
        res.status(400).json({ success: false, message: "Product name, SKU and unit price must match the active catalog product" });
        return;
      }
    }

    const order = await prisma.$transaction(async (tx) => {
      if (input.leadId) {
        const linkedLead = await tx.lead.findUnique({
          where: { id: input.leadId },
          select: { customerId: true }
        });
        if (linkedLead?.customerId && linkedLead.customerId !== input.customerId) {
          throw Object.assign(new Error("Order customer does not match the lead's linked customer"), { statusCode: 400 });
        }
        await tx.lead.updateMany({
          where: { id: input.leadId, customerId: null },
          data: { customerId: input.customerId }
        });
      }
      return tx.order.create({
        data: {
          orderNumber: input.orderNumber ?? `HV-${randomUUID().slice(0, 12).toUpperCase()}`,
          customerId: input.customerId,
          leadId: input.leadId,
          createdById: req.auth!.id,
          status: input.status,
          paymentMethod: input.paymentMethod,
          subtotal: dollars(subtotalCents),
          shippingCharge: dollars(shippingCents),
          discount: dollars(discountCents),
          total: dollars(totalCents),
          shippingAddress: input.shippingAddress,
          notes: input.notes || null,
          items: {
            create: input.items.map((item) => {
              const lineTotalCents = cents(item.unitPrice) * item.quantity;
              return {
                productId: item.productId,
                productName: item.productName,
                sku: item.sku || null,
                quantity: item.quantity,
                unitPrice: dollars(cents(item.unitPrice)),
                lineTotal: dollars(lineTotalCents)
              };
            })
          }
        },
        select: orderSelect
      });
    });
    res.status(201).json({ success: true, data: { order } });
  } catch (error) { next(error); }
});

ordersRouter.get("/:id", async (req, res, next) => {
  try {
    const id = getPathParam(req, "id");
    const order = await prisma.order.findFirst({
      where: { id, ...orderScope(req.auth!.id, req.auth!.permissions.includes("orders:read:all")) },
      select: orderSelect
    });
    if (!order) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }
    res.status(200).json({ success: true, data: { order } });
  } catch (error) { next(error); }
});

ordersRouter.patch("/:id", requirePermission("orders:write"), async (req, res, next) => {
  try {
    const id = getPathParam(req, "id");
    const parsed = updateOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid order details", errors: parsed.error.flatten() });
      return;
    }
    const input = parsed.data;
    const existing = await getReadableOrder(
      id, req.auth!.id, req.auth!.permissions.includes("orders:read:all")
    );
    if (!existing) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }
    const shippingCents = input.shippingCharge === undefined ? cents(existing.shippingCharge.toNumber()) : cents(input.shippingCharge);
    const discountCents = input.discount === undefined ? cents(existing.discount.toNumber()) : cents(input.discount);
    const totalCents = cents(existing.subtotal.toNumber()) + shippingCents - discountCents;
    if (!ensureSafeMoney(totalCents) || totalCents < 0) {
      res.status(400).json({ success: false, message: "Discount cannot exceed the order subtotal and shipping charge" });
      return;
    }
    const order = await prisma.order.update({
      where: { id: existing.id },
      data: {
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.paymentMethod !== undefined ? { paymentMethod: input.paymentMethod } : {}),
        ...(input.shippingCharge !== undefined ? { shippingCharge: dollars(shippingCents) } : {}),
        ...(input.discount !== undefined ? { discount: dollars(discountCents) } : {}),
        ...((input.shippingCharge !== undefined || input.discount !== undefined) ? { total: dollars(totalCents) } : {}),
        ...(input.shippingAddress !== undefined ? { shippingAddress: input.shippingAddress } : {}),
        ...(input.notes !== undefined ? { notes: input.notes || null } : {})
      },
      select: orderSelect
    });
    res.status(200).json({ success: true, data: { order } });
  } catch (error) { next(error); }
});

ordersRouter.post("/:id/payments", requirePermission("orders:write"), async (req, res, next) => {
  try {
    const id = getPathParam(req, "id");
    const parsed = createPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid payment details", errors: parsed.error.flatten() });
      return;
    }
    const order = await getReadableOrder(
      id, req.auth!.id, req.auth!.permissions.includes("orders:read:all")
    );
    if (!order) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }
    const input = parsed.data;
    const payment = await prisma.payment.create({
      data: {
        orderId: order.id,
        method: input.method,
        status: input.status,
        amount: dollars(cents(input.amount)),
        provider: input.provider || null,
        providerPaymentId: input.providerPaymentId || null,
        paidAt: input.status === "PAID" ? new Date() : null
      }
    });
    res.status(201).json({ success: true, data: { payment } });
  } catch (error) { next(error); }
});

ordersRouter.patch("/:id/payments/:paymentId", requirePermission("orders:write"), async (req, res, next) => {
  try {
    const id = getPathParam(req, "id");
    const paymentId = getPathParam(req, "paymentId");
    const parsed = updatePaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid payment details", errors: parsed.error.flatten() });
      return;
    }
    const order = await getReadableOrder(
      id, req.auth!.id, req.auth!.permissions.includes("orders:read:all")
    );
    if (!order) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }
    const payment = await prisma.payment.findFirst({ where: { id: paymentId, orderId: order.id } });
    if (!payment) {
      res.status(404).json({ success: false, message: "Payment not found" });
      return;
    }
    const input = parsed.data;
    const updated = await prisma.payment.update({
      where: { id: payment.id },
      data: {
        ...(input.status !== undefined ? { status: input.status, paidAt: input.status === "PAID" ? new Date() : null } : {}),
        ...(input.method !== undefined ? { method: input.method } : {}),
        ...(input.amount !== undefined ? { amount: dollars(cents(input.amount)) } : {}),
        ...(input.provider !== undefined ? { provider: input.provider || null } : {})
      }
    });
    res.status(200).json({ success: true, data: { payment: updated } });
  } catch (error) { next(error); }
});

ordersRouter.post("/:id/shipments", requirePermission("orders:write"), async (req, res, next) => {
  try {
    const id = getPathParam(req, "id");
    const parsed = createShipmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid shipment details", errors: parsed.error.flatten() });
      return;
    }
    const order = await getReadableOrder(
      id, req.auth!.id, req.auth!.permissions.includes("orders:read:all")
    );
    if (!order) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }
    const input = parsed.data;
    const shipment = await prisma.shipment.create({
      data: {
        orderId: order.id,
        provider: input.provider,
        providerShipmentId: input.providerShipmentId || null,
        awbNumber: input.awbNumber || null,
        courierName: input.courierName || null,
        status: input.status,
        trackingUrl: input.trackingUrl || null,
        shippedAt: ["PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"].includes(input.status) ? new Date() : null,
        deliveredAt: input.status === "DELIVERED" ? new Date() : null
      }
    });
    res.status(201).json({ success: true, data: { shipment } });
  } catch (error) { next(error); }
});

ordersRouter.patch("/:id/shipments/:shipmentId", requirePermission("orders:write"), async (req, res, next) => {
  try {
    const id = getPathParam(req, "id");
    const shipmentId = getPathParam(req, "shipmentId");
    const parsed = updateShipmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid shipment details", errors: parsed.error.flatten() });
      return;
    }
    const order = await getReadableOrder(
      id, req.auth!.id, req.auth!.permissions.includes("orders:read:all")
    );
    if (!order) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }
    const shipment = await prisma.shipment.findFirst({
      where: { id: shipmentId, orderId: order.id },
      select: { id: true, shippedAt: true, deliveredAt: true }
    });
    if (!shipment) {
      res.status(404).json({ success: false, message: "Shipment not found" });
      return;
    }
    const input = parsed.data;
    const now = new Date();
    const updated = await prisma.shipment.update({
      where: { id: shipment.id },
      data: {
        ...(input.provider !== undefined ? { provider: input.provider } : {}),
        ...(input.providerShipmentId !== undefined ? { providerShipmentId: input.providerShipmentId || null } : {}),
        ...(input.awbNumber !== undefined ? { awbNumber: input.awbNumber || null } : {}),
        ...(input.courierName !== undefined ? { courierName: input.courierName || null } : {}),
        ...(input.status !== undefined ? {
          status: input.status,
          ...(["PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"].includes(input.status)
            ? { shippedAt: shipment.shippedAt ?? now } : {}),
          ...(input.status === "DELIVERED" ? { deliveredAt: shipment.deliveredAt ?? now } : {})
        } : {}),
        ...(input.trackingUrl !== undefined ? { trackingUrl: input.trackingUrl || null } : {})
      }
    });
    res.status(200).json({ success: true, data: { shipment: updated } });
  } catch (error) { next(error); }
});
