import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { parseDateRange } from "../../lib/crm.js";
import { authenticate } from "../../middleware/authenticate.js";
import { requirePermission } from "../../middleware/require-permission.js";

export const dashboardRouter = Router();

dashboardRouter.use(authenticate);
dashboardRouter.get("/summary", requirePermission("reports:read"), async (req, res, next) => {
  try {
    const range = parseDateRange(req.query.from, req.query.to);
    const period = { gte: range.from, lt: range.toExclusive };
    const [
      leadsCreated,
      leadsConverted,
      orders,
      paidPayments,
      callsTotal,
      callsAnswered,
      callsConverted,
      callsByEmployee,
      conversionsByEmployee,
      ordersByEmployee,
      employees
    ] = await Promise.all([
      prisma.lead.count({ where: { createdAt: period } }),
      prisma.lead.count({ where: { status: "CONVERTED", updatedAt: period } }),
      prisma.order.aggregate({
        where: { createdAt: period, status: { notIn: ["CANCELLED", "RETURNED"] } },
        _count: { _all: true },
        _sum: { total: true }
      }),
      prisma.payment.aggregate({
        where: { paidAt: period, status: "PAID" },
        _sum: { amount: true }
      }),
      prisma.call.count({ where: { createdAt: period } }),
      prisma.call.count({ where: { createdAt: period, answeredAt: { not: null } } }),
      prisma.call.count({ where: { createdAt: period, disposition: "CONVERTED" } }),
      prisma.call.groupBy({
        by: ["agentId"],
        where: { createdAt: period },
        _count: { _all: true }
      }),
      prisma.lead.groupBy({
        by: ["assignedToId"],
        where: { status: "CONVERTED", updatedAt: period, assignedToId: { not: null } },
        _count: { _all: true }
      }),
      prisma.order.groupBy({
        by: ["createdById"],
        where: { createdAt: period, status: { notIn: ["CANCELLED", "RETURNED"] } },
        _count: { _all: true },
        _sum: { total: true }
      }),
      prisma.user.findMany({
        where: { status: "ACTIVE", role: { name: { in: ["TELECALLER", "MANAGER"] } } },
        select: { id: true, name: true, email: true, role: { select: { name: true } } },
        orderBy: { name: "asc" }
      })
    ]);

    const callsByUser = new Map(callsByEmployee.map((item) => [item.agentId, item._count._all]));
    const conversionsByUser = new Map(
      conversionsByEmployee.flatMap((item) => item.assignedToId ? [[item.assignedToId, item._count._all] as const] : [])
    );
    const ordersByUser = new Map(ordersByEmployee.map((item) => [
      item.createdById,
      { count: item._count._all, sales: item._sum.total?.toNumber() ?? 0 }
    ]));

    res.status(200).json({
      success: true,
      data: {
        period: {
          from: range.from.toISOString().slice(0, 10),
          to: new Date(range.toExclusive.getTime() - 1).toISOString().slice(0, 10)
        },
        leads: {
          created: leadsCreated,
          converted: leadsConverted,
          conversionRate: leadsCreated ? Number(((leadsConverted / leadsCreated) * 100).toFixed(2)) : 0
        },
        sales: {
          orders: orders._count._all,
          orderValue: orders._sum.total?.toNumber() ?? 0,
          paidRevenue: paidPayments._sum.amount?.toNumber() ?? 0
        },
        calls: { total: callsTotal, answered: callsAnswered, converted: callsConverted },
        employees: employees.map((employee) => ({
          ...employee,
          calls: callsByUser.get(employee.id) ?? 0,
          convertedLeads: conversionsByUser.get(employee.id) ?? 0,
          orders: ordersByUser.get(employee.id)?.count ?? 0,
          sales: ordersByUser.get(employee.id)?.sales ?? 0
        }))
      }
    });
  } catch (error) { next(error); }
});
