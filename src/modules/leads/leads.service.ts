import { Prisma, type UserRole } from "@prisma/client";

import { HttpError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import type {
  CreateLeadInput,
  LeadListQuery,
  UpdateLeadInput,
} from "@/modules/leads/leads.schemas";

const EXPORT_LIMIT = 10_000;

function normaliseDate(value: string | undefined, endOfDay = false) {
  if (!value) {
    return undefined;
  }
  return new Date(
    endOfDay ? `${value}T23:59:59.999Z` : `${value}T00:00:00.000Z`,
  );
}

function whereFor(businessId: string, query: Partial<LeadListQuery>) {
  const { category, status, channel, assignedTo, dateFrom, dateTo, search } =
    query;
  return {
    businessId,
    deletedAt: null,
    isTest: false,
    ...(category ? { category } : {}),
    ...(status ? { status } : {}),
    ...(channel ? { sourceChannel: channel } : {}),
    ...(assignedTo ? { assignedAgentId: assignedTo } : {}),
    ...(dateFrom || dateTo
      ? {
          createdAt: {
            ...(dateFrom ? { gte: normaliseDate(dateFrom) } : {}),
            ...(dateTo ? { lte: normaliseDate(dateTo, true) } : {}),
          },
        }
      : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search } },
            { email: { contains: search } },
            { phone: { contains: search } },
            { projectType: { contains: search } },
            { description: { contains: search } },
          ],
        }
      : {}),
  };
}

async function requireLead(businessId: string, id: string) {
  const lead = await prisma.lead.findFirst({
    where: { id, businessId, deletedAt: null },
  });
  if (!lead) {
    throw new HttpError(404, "Lead not found");
  }
  return lead;
}

async function assertAssignee(businessId: string, assignedAgentId: string | null) {
  if (!assignedAgentId) {
    return;
  }
  const membership = await prisma.businessMembership.findFirst({
    where: { businessId, userId: assignedAgentId, isActive: true },
    select: { userId: true },
  });
  if (!membership) {
    throw new HttpError(422, "That agent is not a member of this business");
  }
}

function toInputData(input: Partial<CreateLeadInput & UpdateLeadInput>) {
  return {
    ...(input.contactId !== undefined
      ? { contactId: input.contactId || null }
      : {}),
    ...(input.conversationId !== undefined
      ? { conversationId: input.conversationId || null }
      : {}),
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.email !== undefined ? { email: input.email || null } : {}),
    ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
    ...(input.category !== undefined ? { category: input.category } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.priority !== undefined ? { priority: input.priority } : {}),
    ...(input.projectType !== undefined
      ? { projectType: input.projectType || null }
      : {}),
    ...(input.description !== undefined
      ? { description: input.description || null }
      : {}),
    ...(input.budget !== undefined
      ? { budget: input.budget ? new Prisma.Decimal(input.budget) : null }
      : {}),
    ...(input.budgetCurrency !== undefined
      ? { budgetCurrency: input.budgetCurrency || null }
      : {}),
    ...(input.expectedDeliveryDate !== undefined
      ? { expectedDeliveryDate: normaliseDate(input.expectedDeliveryDate) }
      : {}),
    ...(input.sourceChannel !== undefined
      ? { sourceChannel: input.sourceChannel }
      : {}),
    ...(input.assignedAgentId !== undefined
      ? { assignedAgentId: input.assignedAgentId || null }
      : {}),
  };
}

export async function listLeads(businessId: string, query: LeadListQuery) {
  const { cursor, limit } = query;
  const where = whereFor(businessId, query);
  const records = await prisma.lead.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      contactId: true,
      conversationId: true,
      name: true,
      email: true,
      phone: true,
      category: true,
      status: true,
      priority: true,
      projectType: true,
      description: true,
      budget: true,
      budgetCurrency: true,
      expectedDeliveryDate: true,
      sourceChannel: true,
      assignedAgentId: true,
      createdAt: true,
      updatedAt: true,
      assignedAgent: { select: { id: true, name: true } },
    },
  });

  const hasMore = records.length > limit;
  const page = hasMore ? records.slice(0, limit) : records;
  return {
    data: page.map(({ budget, ...lead }) => ({
      ...lead,
      budget: budget ? budget.toString() : null,
    })),
    page: {
      nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
      hasMore,
      limit,
    },
  };
}

export async function getLead(businessId: string, id: string) {
  const lead = await requireLead(businessId, id);
  return { ...lead, budget: lead.budget ? lead.budget.toString() : null };
}

export async function createLead(
  businessId: string,
  userId: string,
  input: CreateLeadInput,
) {
  await assertAssignee(businessId, input.assignedAgentId ?? null);
  const lead = await prisma.$transaction(async (tx) => {
    const created = await tx.lead.create({
      data: {
        businessId,
        ...toInputData(input),
        status: input.status ?? "NEW",
        category: input.category ?? "OTHER",
        priority: input.priority ?? "MEDIUM",
      },
    });

    if (created.conversationId) {
      await tx.conversationEvent.create({
        data: {
          businessId,
          conversationId: created.conversationId,
          type: "LEAD_CREATED",
          actorUserId: userId,
          actorType: "AGENT",
          payload: { leadId: created.id, category: created.category } as Prisma.InputJsonValue,
        },
      });
    }
    return created;
  });
  return { ...lead, budget: lead.budget ? lead.budget.toString() : null };
}

export async function updateLead(
  businessId: string,
  id: string,
  userId: string,
  role: UserRole,
  input: UpdateLeadInput,
) {
  const lead = await requireLead(businessId, id);
  if (role === "AGENT" && lead.assignedAgentId !== userId) {
    throw new HttpError(403, "You can only edit leads assigned to you");
  }
  await assertAssignee(businessId, input.assignedAgentId ?? null);

  const updated = await prisma.$transaction(async (tx) => {
    const data: Prisma.LeadUpdateInput = toInputData(input);
    if (input.status === "WON") {
      data.wonAt = new Date();
    } else if (input.status) {
      data.wonAt = null;
    }
    const result = await tx.lead.update({ where: { id }, data });

    if (input.status !== undefined && input.status !== lead.status) {
      if (result.conversationId) {
        await tx.conversationEvent.create({
          data: {
            businessId,
            conversationId: result.conversationId,
            type: "NOTE_ADDED",
            actorUserId: userId,
            actorType: "AGENT",
            payload: {
              kind: "LEAD_STATUS_CHANGED",
              leadId: id,
              from: lead.status,
              to: input.status,
            } as Prisma.InputJsonValue,
          },
        });
      }
    }
    return result;
  });

  return { ...updated, budget: updated.budget ? updated.budget.toString() : null };
}

/** ADMIN-only. Soft delete preserves the audit trail (schema has deletedAt). */
export async function deleteLead(
  businessId: string,
  id: string,
  role: UserRole,
) {
  if (role !== "ADMIN") {
    throw new HttpError(403, "Only administrators can delete leads");
  }
  await requireLead(businessId, id);
  await prisma.lead.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

function csvCell(value: unknown) {
  if (value === null || value === undefined) {
    return "";
  }
  const text = value instanceof Date ? value.toISOString() : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function exportLeadsCsv(
  businessId: string,
  query: LeadListQuery,
) {
  const rows = await prisma.lead.findMany({
    where: whereFor(businessId, query),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: EXPORT_LIMIT + 1,
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      category: true,
      projectType: true,
      description: true,
      budget: true,
      budgetCurrency: true,
      expectedDeliveryDate: true,
      sourceChannel: true,
      status: true,
      assignedAgent: { select: { name: true } },
      createdAt: true,
    },
  });

  if (rows.length > EXPORT_LIMIT) {
    throw new HttpError(
      422,
      "Too many leads match this filter; narrow the date range before exporting",
    );
  }

  const header = [
    "id",
    "name",
    "email",
    "phone",
    "category",
    "projectType",
    "description",
    "budget",
    "currency",
    "expectedDeliveryDate",
    "channel",
    "status",
    "assignedTo",
    "createdAt",
  ];

  const lines = rows.map((row) =>
    [
      row.id,
      row.name,
      row.email,
      row.phone,
      row.category,
      row.projectType,
      row.description,
      row.budget ? row.budget.toString() : null,
      row.budgetCurrency,
      row.expectedDeliveryDate?.toISOString().slice(0, 10) ?? null,
      row.sourceChannel,
      row.status,
      row.assignedAgent?.name ?? null,
      row.createdAt,
    ]
      .map(csvCell)
      .join(","),
  );

  return [header.join(","), ...lines].join("\r\n") + "\r\n";
}
