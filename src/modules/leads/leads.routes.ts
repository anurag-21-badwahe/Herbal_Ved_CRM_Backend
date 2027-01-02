import { Router, type Request } from "express";
import { prisma } from "../../lib/prisma.js";
import { getPathParam, parsePagination } from "../../lib/crm.js";
import { authenticate } from "../../middleware/authenticate.js";
import { requireAnyPermission, requirePermission } from "../../middleware/require-permission.js";
import { assignLeadSchema, createLeadSchema, importLeadsSchema, leadSourceSchema, leadStatusSchema, updateLeadSchema } from "./leads.schemas.js";

export const leadsRouter = Router();

const leadSelect = {
  id: true, name: true, phone: true, alternatePhone: true, email: true, city: true, state: true,
  source: true, status: true, interestedIn: true, remarks: true, assignedToId: true,
  createdById: true, customerId: true, createdAt: true, updatedAt: true,
  assignedTo: { select: { id: true, name: true, email: true } }
} as const;

const leadDetailsSelect = {
  ...leadSelect,
  assignments: {
    select: {
      id: true, note: true, createdAt: true,
      assignedTo: { select: { id: true, name: true, email: true } },
      assignedBy: { select: { id: true, name: true, email: true } }
    },
    orderBy: { createdAt: "desc" as const }
  },
  calls: {
    select: { id: true, direction: true, status: true, disposition: true, durationSeconds: true, remarks: true, createdAt: true, agent: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" as const },
    take: 20
  },
  followUps: {
    select: { id: true, title: true, scheduledAt: true, status: true, completedAt: true, assignedTo: { select: { id: true, name: true } } },
    orderBy: { scheduledAt: "asc" as const },
    take: 20
  }
} as const;

function visibleLeadWhere(req: Request) {
  if (req.auth!.permissions.includes("leads:read:all")) return {};
  return { OR: [{ assignedToId: req.auth!.id }, { createdById: req.auth!.id }] };
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ",") {
      row.push(field.trim());
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field.trim());
      field = "";
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }

  if (quoted) throw Object.assign(new Error("CSV contains an unterminated quoted field"), { statusCode: 400 });
  row.push(field.trim());
  if (row.some((value) => value !== "")) rows.push(row);
  if (rows.length < 2) throw Object.assign(new Error("CSV must contain a header and at least one lead"), { statusCode: 400 });

  const canonicalHeaders: Record<string, string> = {
    alternatephone: "alternatePhone",
    interestedin: "interestedIn",
    assignedtoid: "assignedToId"
  };
  const headers = rows[0].map((header) => {
    const normalized = header.toLowerCase();
    return canonicalHeaders[normalized] ?? normalized;
  });
  if (!headers.includes("name") || !headers.includes("phone")) {
    throw Object.assign(new Error("CSV must include name and phone columns"), { statusCode: 400 });
  }
  if (rows.length - 1 > 500) throw Object.assign(new Error("A maximum of 500 leads can be imported at once"), { statusCode: 400 });
  if (new Set(headers).size !== headers.length) {
    throw Object.assign(new Error("CSV headers must be unique"), { statusCode: 400 });
  }
  if (rows.slice(1).some((values) => values.length !== headers.length)) {
    throw Object.assign(new Error("Every CSV row must have the same number of columns as the header"), { statusCode: 400 });
  }

  return rows.slice(1).map((values) =>
    Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]))
  );
}

function csvRowsToLeads(text: string) {
  const rows = parseCsv(text);
  const parsed = rows.map((row, index) => {
    const result = createLeadSchema.safeParse({
      ...row,
      assignedToId: row.assignedToId || undefined
    });
    return { rowNumber: index + 2, result };
  });
  const errors = parsed.flatMap(({ rowNumber, result }) =>
    result.success ? [] : [{ row: rowNumber, errors: result.error.flatten().fieldErrors }]
  );
  if (errors.length) {
    const description = errors.map(({ row: rowNumber, errors: rowErrors }) =>
      `row ${rowNumber}: ${Object.keys(rowErrors).join(", ")}`
    ).join("; ");
    throw Object.assign(new Error(`CSV contains invalid lead rows (${description})`), { statusCode: 400 });
  }
  return parsed.map(({ result }) => result.success ? result.data : undefined).filter((lead) => lead !== undefined);
}

async function createImportedLeads(
  leads: ReturnType<typeof createLeadSchema.parse>[],
  userId: string
) {
  const assigneeIds = [...new Set(leads.flatMap((lead) => lead.assignedToId ? [lead.assignedToId] : []))];
  if (assigneeIds.length) {
    const assignees = await prisma.user.findMany({
      where: { id: { in: assigneeIds }, status: "ACTIVE", role: { name: { in: ["TELECALLER", "MANAGER"] } } },
      select: { id: true }
    });
    if (assignees.length !== assigneeIds.length) {
      throw Object.assign(new Error("Every assignee must be an active telecaller or manager"), { statusCode: 400 });
    }
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.lead.createManyAndReturn({
      data: leads.map((lead) => ({
          ...lead,
          status: lead.assignedToId ? "ASSIGNED" : lead.status,
          alternatePhone: lead.alternatePhone || null,
          email: lead.email || null,
          city: lead.city || null,
          state: lead.state || null,
          interestedIn: lead.interestedIn || null,
          remarks: lead.remarks || null,
          createdById: userId
      })),
      select: { id: true, assignedToId: true }
    });
    const assignments = created.flatMap((lead) =>
      lead.assignedToId
        ? [{ leadId: lead.id, assignedToId: lead.assignedToId, assignedById: userId }]
        : []
    );
    if (assignments.length) await tx.leadAssignment.createMany({ data: assignments });

    const details = await tx.lead.findMany({
      where: { id: { in: created.map((lead) => lead.id) } },
      select: leadSelect
    });
    const detailsById = new Map(details.map((lead) => [lead.id, lead]));
    return created.flatMap((lead) => {
      const detail = detailsById.get(lead.id);
      return detail ? [detail] : [];
    });
  }, { timeout: 30_000 });
}

leadsRouter.use(authenticate);
leadsRouter.use(requireAnyPermission("leads:read:all", "leads:read:assigned", "leads:write"));

leadsRouter.post("/", requirePermission("leads:write"), async (req, res, next) => {
  try {
    const parsed = createLeadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid lead details", errors: parsed.error.flatten() });
      return;
    }
    if (parsed.data.assignedToId && !req.auth!.permissions.includes("leads:assign")) {
      res.status(403).json({ success: false, message: "You do not have permission to assign leads" });
      return;
    }
    const [lead] = await createImportedLeads([parsed.data], req.auth!.id);
    res.status(201).json({ success: true, data: { lead } });
  } catch (error) { next(error); }
});

leadsRouter.post("/import", requirePermission("leads:write"), async (req, res, next) => {
  try {
    let leads: ReturnType<typeof createLeadSchema.parse>[];
    if (typeof req.body === "string") {
      leads = csvRowsToLeads(req.body);
    } else {
      const parsed = importLeadsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ success: false, message: "Provide 1–500 valid leads", errors: parsed.error.flatten() });
        return;
      }
      leads = parsed.data.leads;
    }
    if (leads.some((lead) => lead.assignedToId) && !req.auth!.permissions.includes("leads:assign")) {
      res.status(403).json({ success: false, message: "You do not have permission to assign leads" });
      return;
    }
    const created = await createImportedLeads(leads, req.auth!.id);
    res.status(201).json({ success: true, data: { imported: created.length, leads: created } });
  } catch (error) { next(error); }
});

leadsRouter.get("/", async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query.page, req.query.limit);
    const status = req.query.status === undefined ? undefined : leadStatusSchema.safeParse(req.query.status);
    const source = req.query.source === undefined ? undefined : leadSourceSchema.safeParse(req.query.source);
    if ((status && !status.success) || (source && !source.success)) {
      res.status(400).json({ success: false, message: "Invalid lead status or source filter" });
      return;
    }
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const where = {
      AND: [
        visibleLeadWhere(req),
        {
          ...(status?.success ? { status: status.data } : {}),
          ...(source?.success ? { source: source.data } : {}),
          ...(typeof req.query.assignedToId === "string" ? { assignedToId: req.query.assignedToId } : {}),
          ...(search ? { OR: [
            { name: { contains: search, mode: "insensitive" as const } },
            { phone: { contains: search } },
            { email: { contains: search, mode: "insensitive" as const } }
          ] } : {})
        }
      ]
    };
    const [leads, total] = await prisma.$transaction([
      prisma.lead.findMany({ where, select: leadSelect, orderBy: { createdAt: "desc" }, skip, take: limit }),
      prisma.lead.count({ where })
    ]);
    res.status(200).json({ success: true, data: { leads, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
  } catch (error) { next(error); }
});

leadsRouter.get("/:id", async (req, res, next) => {
  try {
    const lead = await prisma.lead.findFirst({
      where: { id: getPathParam(req, "id"), ...visibleLeadWhere(req) },
      select: leadDetailsSelect
    });
    if (!lead) {
      res.status(404).json({ success: false, message: "Lead not found" });
      return;
    }
    res.status(200).json({ success: true, data: { lead } });
  } catch (error) { next(error); }
});

leadsRouter.patch("/:id/assignment", requirePermission("leads:assign"), async (req, res, next) => {
  try {
    const parsed = assignLeadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid assignment", errors: parsed.error.flatten() });
      return;
    }
    const { assignedToId, note } = parsed.data;
    const leadId = getPathParam(req, "id");
    if (assignedToId) {
      const assignee = await prisma.user.findFirst({
        where: { id: assignedToId, status: "ACTIVE", role: { name: { in: ["TELECALLER", "MANAGER"] } } },
        select: { id: true }
      });
      if (!assignee) {
        res.status(400).json({ success: false, message: "Assignee must be an active telecaller or manager" });
        return;
      }
    }
    const lead = await prisma.$transaction(async (tx) => {
      const current = await tx.lead.findUnique({ where: { id: leadId }, select: { status: true } });
      if (!current) {
        throw Object.assign(new Error("Lead not found"), { statusCode: 404 });
      }
      const updated = await tx.lead.update({
        where: { id: leadId },
        data: {
          assignedToId,
          ...(assignedToId
            ? { status: "ASSIGNED" as const }
            : current.status === "ASSIGNED" ? { status: "NEW" as const } : {})
        },
        select: leadDetailsSelect
      });
      if (assignedToId) {
        await tx.leadAssignment.create({
          data: { leadId: updated.id, assignedToId, assignedById: req.auth!.id, note }
        });
      }
      return updated;
    });
    res.status(200).json({ success: true, data: { lead } });
  } catch (error) { next(error); }
});

leadsRouter.patch("/:id", requirePermission("leads:write"), async (req, res, next) => {
  try {
    const parsed = updateLeadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid lead details", errors: parsed.error.flatten() });
      return;
    }
    const ownScope = req.auth!.permissions.includes("leads:read:all")
      ? {}
      : { OR: [{ assignedToId: req.auth!.id }, { createdById: req.auth!.id }] };
    const updated = await prisma.lead.updateMany({
      where: { id: getPathParam(req, "id"), ...ownScope },
      data: {
        ...parsed.data,
        ...(parsed.data.alternatePhone !== undefined ? { alternatePhone: parsed.data.alternatePhone || null } : {}),
        ...(parsed.data.email !== undefined ? { email: parsed.data.email || null } : {}),
        ...(parsed.data.city !== undefined ? { city: parsed.data.city || null } : {}),
        ...(parsed.data.state !== undefined ? { state: parsed.data.state || null } : {}),
        ...(parsed.data.interestedIn !== undefined ? { interestedIn: parsed.data.interestedIn || null } : {}),
        ...(parsed.data.remarks !== undefined ? { remarks: parsed.data.remarks || null } : {})
      }
    });
    if (!updated.count) {
      res.status(404).json({ success: false, message: "Lead not found" });
      return;
    }
    const lead = await prisma.lead.findUnique({ where: { id: getPathParam(req, "id") }, select: leadSelect });
    res.status(200).json({ success: true, data: { lead } });
  } catch (error) { next(error); }
});
