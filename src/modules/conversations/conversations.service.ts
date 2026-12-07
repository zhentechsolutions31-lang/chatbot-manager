import {
  ChannelType,
  Prisma,
  type Conversation,
  type ConversationEvent,
  type Message,
} from "@prisma/client";

import { HttpError } from "@/lib/http";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import { prisma } from "@/lib/prisma";
import { telegramAdapter } from "@/modules/telegram/telegram.adapter";
import { getTelegramConfig } from "@/modules/telegram/telegram.config";
import type {
  AgentMessageInput,
  ConversationDetailQuery,
  ConversationListQuery,
  CreateConversationInput,
  InboundMessageInput,
  UpdateConversationInput,
} from "@/modules/conversations/conversations.schemas";

function preview(body: string | null | undefined) {
  return (body || "[media]").slice(0, 300);
}

async function requireConversation(businessId: string, id: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id, businessId },
    select: { id: true, contactId: true, channelId: true, mode: true, status: true },
  });
  if (!conversation) {
    throw new HttpError(404, "Conversation not found");
  }
  return conversation;
}

/** Conversation IDs whose latest message is INBOUND — derived, never stored as a flag. */
async function unansweredConversationIds(businessId: string) {
  const rows = await prisma.$queryRaw<Array<{ conversationId: string }>>(Prisma.sql`
    SELECT conversationId
    FROM (
      SELECT conversationId,
             direction,
             ROW_NUMBER() OVER (
               PARTITION BY conversationId ORDER BY m.createdAt DESC, m.id DESC
             ) AS rn
      FROM Message m
      JOIN Conversation c ON c.id = m.conversationId
      WHERE m.businessId = ${businessId}
        AND c.businessId = ${businessId}
        AND c.isTest = false
    ) ranked
    WHERE rn = 1 AND direction = 'INBOUND'
  `);
  return rows.map((row) => row.conversationId);
}

async function assertConversationParticipants(
  businessId: string,
  contactId: string,
  channelId: string,
) {
  const [contact, channel] = await Promise.all([
    prisma.contact.findFirst({
      where: { id: contactId, businessId, deletedAt: null },
      select: { id: true },
    }),
    prisma.channel.findFirst({
      where: { id: channelId, businessId },
      select: { id: true },
    }),
  ]);
  if (!contact) {
    throw new HttpError(404, "Contact not found for this business");
  }
  if (!channel) {
    throw new HttpError(404, "Channel not found for this business");
  }
}

/** Creates a new thread. Such a thread is never silently reopened. */
export async function createConversation(
  businessId: string,
  input: CreateConversationInput,
) {
  await assertConversationParticipants(businessId, input.contactId, input.channelId);
  return prisma.conversation.create({
    data: {
      businessId,
      contactId: input.contactId,
      channelId: input.channelId,
      status: input.status ?? "OPEN",
      mode: input.mode ?? "AI",
      subject: input.subject || null,
      events: {
        create: {
          businessId,
          type: "CREATED",
          actorType: "AGENT",
          payload: { channelId: input.channelId } as Prisma.InputJsonValue,
        },
      },
    },
  });
}

/**
 * Finds the active thread for a contact/channel or creates one. Intended for
 * inbound channel adapters in Phase 4+ and the dev sample generator; it never
 * reopens a resolved thread.
 */
export async function getOrCreateOpenConversation(args: {
  businessId: string;
  contactId: string;
  channelId: string;
  externalThreadId?: string | null;
}) {
  if (args.externalThreadId) {
    const byThread = await prisma.conversation.findFirst({
      where: {
        businessId: args.businessId,
        channelId: args.channelId,
        externalThreadId: args.externalThreadId,
        status: { in: ["OPEN", "PENDING"] },
      },
      orderBy: { lastMessageAt: "desc" },
    });
    if (byThread) {
      return byThread;
    }
  }

  const existing = await prisma.conversation.findFirst({
    where: {
      businessId: args.businessId,
      contactId: args.contactId,
      channelId: args.channelId,
      status: { in: ["OPEN", "PENDING"] },
    },
    orderBy: { lastMessageAt: "desc" },
  });
  if (existing) {
    if (args.externalThreadId && !existing.externalThreadId) {
      return prisma.conversation.update({
        where: { id: existing.id },
        data: { externalThreadId: args.externalThreadId },
      });
    }
    return existing;
  }

  const created = await createConversation(args.businessId, {
    contactId: args.contactId,
    channelId: args.channelId,
    status: "OPEN",
    mode: "AI",
  });
  if (args.externalThreadId) {
    return prisma.conversation.update({
      where: { id: created.id },
      data: { externalThreadId: args.externalThreadId },
    });
  }
  return created;
}

/** Deduped inbound insert + conversation rollup, used by adapters/dev fixtures. */
export async function ingestInboundMessage(
  businessId: string,
  conversationId: string,
  input: InboundMessageInput,
) {
  const conversation = await requireConversation(businessId, conversationId);
  try {
    return await prisma.$transaction(async (tx) => {
      const message = await tx.message.create({
        data: {
          businessId,
          conversationId,
          channelId: conversation.channelId,
          direction: "INBOUND",
          senderType: "CONTACT",
          contentType: input.contentType,
          body: input.body,
          mediaUrl: input.mediaUrl || null,
          externalMessageId: input.externalMessageId,
          replyToExternalId: input.replyToExternalId || null,
          providerMetadata: (input.providerMetadata ?? undefined) as
            | Prisma.InputJsonValue
            | undefined,
        },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: {
          lastMessageAt: message.createdAt,
          lastMessagePreview: preview(input.body),
          unreadCount: { increment: 1 },
          status: "OPEN",
        },
      });
      await tx.conversationEvent.create({
        data: {
          businessId,
          conversationId,
          type: "MESSAGE_RECEIVED",
          actorType: "CONTACT",
          payload: { messageId: message.id } as Prisma.InputJsonValue,
        },
      });
      await tx.contact.update({
        where: { id: conversation.contactId },
        data: { lastSeenAt: message.createdAt },
      });
      return message;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return null; // duplicate webhook delivery — already ingested
    }
    throw error;
  }
}

export async function listConversations(
  businessId: string,
  query: ConversationListQuery,
) {
  const { channel, status, mode, assignedTo, unanswered, search, cursor, limit } =
    query;

  let unansweredIds: string[] | undefined;
  if (unanswered === true || unanswered === false) {
    const ids = await unansweredConversationIds(businessId);
    unansweredIds = unanswered ? ids : undefined;
    if (unanswered === false) {
      // "Answered" means the latest message is outbound, or there is no message.
      const all = await prisma.conversation.findMany({
        where: { businessId, isTest: false },
        select: { id: true },
      });
      const excluded = new Set(ids);
      unansweredIds = all
        .map((item) => item.id)
        .filter((id) => !excluded.has(id));
    }
  }

  if (assignedTo === "unassigned") {
    // handled below via assignedToId: null
  } else if (assignedTo === "me") {
    // replaced by the caller with the session user id
  }

  const assignedFilter =
    assignedTo === "unassigned"
      ? { assignedToId: null }
      : assignedTo && assignedTo !== "me"
        ? { assignedToId: assignedTo }
        : {};

  const records = await prisma.conversation.findMany({
    where: {
      businessId,
      isTest: false,
      ...(channel ? { channelRel: { type: channel } } : {}),
      ...(status ? { status } : {}),
      ...(mode ? { mode } : {}),
      ...assignedFilter,
      ...(unansweredIds !== undefined
        ? unansweredIds.length
          ? { id: { in: unansweredIds } }
          : { id: { in: [] } }
        : {}),
      ...(search
        ? {
            OR: [
              { contact: { name: { contains: search } } },
              { contact: { phone: { contains: search } } },
              { contact: { email: { contains: search } } },
              { lastMessagePreview: { contains: search } },
              { messages: { some: { body: { contains: search } } } },
            ],
          }
        : {}),
    },
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      status: true,
      mode: true,
      assignedToId: true,
      unreadCount: true,
      lastMessageAt: true,
      lastMessagePreview: true,
      channelRel: { select: { type: true, name: true } },
      contact: {
        select: {
          id: true,
          name: true,
          phone: true,
          email: true,
          avatarUrl: true,
        },
      },
      assignedTo: { select: { id: true, name: true } },
    },
  });

  const hasMore = records.length > limit;
  const page = hasMore ? records.slice(0, limit) : records;

  return {
    data: page.map(({ channelRel, ...conversation }) => ({
      ...conversation,
      channel: channelRel.type,
      channelName: channelRel.name,
    })),
    page: {
      nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
      hasMore,
      limit,
    },
  };
}

export async function getConversation(
  businessId: string,
  id: string,
  query: ConversationDetailQuery,
) {
  const conversation = await prisma.conversation.findFirst({
    where: { id, businessId },
    include: {
      channelRel: { select: { id: true, type: true, name: true } },
      contact: { select: { id: true, name: true, email: true, phone: true } },
      assignedTo: { select: { id: true, name: true } },
    },
  });
  if (!conversation) {
    throw new HttpError(404, "Conversation not found");
  }

  const [messageRows, identities, leads, events] = await Promise.all([
    prisma.message.findMany({
      where: { businessId, conversationId: id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.limit + 1,
      ...(query.before ? { cursor: { id: query.before }, skip: 1 } : {}),
      select: {
        id: true,
        direction: true,
        senderType: true,
        sentByUserId: true,
        contentType: true,
        body: true,
        mediaUrl: true,
        externalMessageId: true,
        deliveryStatus: true,
        deliveryError: true,
        providerMetadata: true,
        isRead: true,
        createdAt: true,
      },
    }),
    prisma.contactIdentity.findMany({
      where: { businessId, contactId: conversation.contactId },
      select: {
        channel: true,
        externalId: true,
        username: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.lead.findMany({
      where: { businessId, contactId: conversation.contactId, deletedAt: null },
      select: { id: true, category: true, status: true, name: true },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
    prisma.conversationEvent.findMany({
      where: { businessId, conversationId: id },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        type: true,
        actorType: true,
        payload: true,
        createdAt: true,
      },
    }),
  ]);

  const hasMore = messageRows.length > query.limit;
  const page = hasMore ? messageRows.slice(0, query.limit) : messageRows;
  const senderIds = [
    ...new Set(
      page
        .map((message) => message.sentByUserId)
        .filter((value): value is string => Boolean(value)),
    ),
  ];
  const senders = senderIds.length
    ? await prisma.user.findMany({
        where: { id: { in: senderIds } },
        select: { id: true, name: true },
      })
    : [];
  const senderNames = new Map(senders.map((sender) => [sender.id, sender.name]));

  const { channelRel, ...conversationFields } = conversation;
  return {
    ...conversationFields,
    channel: channelRel.type,
    channelName: channelRel.name,
    channelId: channelRel.id,
    contact: { ...conversation.contact, identities, leads },
    messages: page
      .reverse()
      .map((message) => ({
        ...message,
        senderName: message.sentByUserId
          ? senderNames.get(message.sentByUserId) ?? "Agent"
          : null,
      })),
    events: events.reverse(),
    page: {
      before: hasMore ? page[0]?.id ?? null : null,
      hasMore,
      limit: query.limit,
    },
  };
}

/**
 * Channel adapters in Phase 4+ will implement actual delivery behind this
 * interface. Phase 2 stores internally created replies only; no fake external
 * message IDs are invented.
 */
export interface OutboundSendRequest {
  conversationId: string;
  channelId: string;
  body: string;
  /** Optional existing Message row to update with the adapter result. */
  messageId?: string;
}

export interface OutboundSendResult {
  externalMessageId: string | null;
  status: "SENT" | "FAILED" | "SKIPPED";
  error?: string;
}

/**
 * Channel-adapter boundary. Telegram is live in Phase 4; other channels remain
 * internal-only until their phase, so they return SKIPPED rather than inventing
 * a delivery result.
 */
export async function sendOutbound(
  request: OutboundSendRequest,
): Promise<OutboundSendResult> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: request.conversationId },
    include: {
      channelRel: { select: { id: true, type: true } },
      contact: {
        select: {
          identities: {
            where: { channel: ChannelType.TELEGRAM },
            select: { externalId: true },
            take: 1,
          },
        },
      },
    },
  });

  if (!conversation) {
    return { externalMessageId: null, status: "FAILED", error: "Conversation not found" };
  }

  if (conversation.channelRel.type !== ChannelType.TELEGRAM) {
    return { externalMessageId: null, status: "SKIPPED" };
  }

  const config = await getTelegramConfig(conversation.businessId);
  if (!config) {
    return {
      externalMessageId: null,
      status: "FAILED",
      error: "Telegram is not configured for this business",
    };
  }

  const externalConversationId =
    conversation.externalThreadId ??
    conversation.contact.identities[0]?.externalId;
  if (!externalConversationId) {
    return {
      externalMessageId: null,
      status: "FAILED",
      error: "No Telegram chat id is linked to this conversation",
    };
  }

  const result = await telegramAdapter.sendText(
    {
      businessId: conversation.businessId,
      channel: ChannelType.TELEGRAM,
      externalConversationId,
      type: "TEXT",
      body: request.body,
    },
    {
      businessId: conversation.businessId,
      channelId: conversation.channelRel.id,
      credentials: {
        botToken: config.botToken,
        webhookSecret: config.webhookSecret,
      },
      settings: {},
    },
  );

  if (request.messageId) {
    const telegramMessageId = result.externalMessageId
      ? result.externalMessageId.split(":").pop()
      : null;
    await prisma.message.update({
      where: { id: request.messageId },
      data: {
        externalMessageId: result.externalMessageId || null,
        deliveryStatus: result.status === "SENT" ? "SENT" : "FAILED",
        deliveryError: result.status === "SENT" ? null : result.error ?? "Send failed",
        providerMetadata:
          result.status === "SENT"
            ? ({ telegramMessageId } as Prisma.InputJsonValue)
            : ({ error: result.error ?? "Send failed" } as Prisma.InputJsonValue),
      },
    });
  }

  return {
    externalMessageId: result.externalMessageId || null,
    status: result.status,
    ...(result.error ? { error: result.error } : {}),
  };
}

export async function postAgentMessage(
  businessId: string,
  conversationId: string,
  userId: string,
  input: AgentMessageInput,
) {
  const conversation = await requireConversation(businessId, conversationId);

  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: {
        businessId,
        conversationId,
        channelId: conversation.channelId,
        direction: "OUTBOUND",
        senderType: "AGENT",
        sentByUserId: userId,
        contentType: input.contentType,
        body: input.body,
        mediaUrl: input.mediaUrl || null,
      },
    });

    await tx.conversation.update({
      where: { id: conversationId },
      data: {
        lastMessageAt: created.createdAt,
        lastMessagePreview: preview(input.body),
        unreadCount: 0,
        mode: "HUMAN",
      },
    });

    const auditPayload: Prisma.InputJsonValue = {
      kind: "AGENT_REPLY",
      messageId: created.id,
    };

    const events: Array<{
      businessId: string;
      conversationId: string;
      type: "TAKEN_OVER" | "NOTE_ADDED";
      actorUserId: string;
      actorType: "AGENT";
      payload: Prisma.InputJsonValue;
    }> = [
      {
        businessId,
        conversationId,
        type: "NOTE_ADDED",
        actorUserId: userId,
        actorType: "AGENT",
        payload: auditPayload,
      },
    ];

    if (conversation.mode === "AI") {
      events.push({
        businessId,
        conversationId,
        type: "TAKEN_OVER",
        actorUserId: userId,
        actorType: "AGENT",
        payload: { reason: "agent reply", messageId: created.id },
      });
    }

    await tx.conversationEvent.createMany({ data: events });
    return created;
  });

  // Delivery is best-effort at the HTTP layer: a platform refusal is stored on
  // the message (FAILED + readable error) and surfaced in the inbox, never
  // silently reported as a successful send.
  try {
    await sendOutbound({
      conversationId,
      channelId: conversation.channelId,
      body: input.body,
      messageId: message.id,
    });
  } catch (error) {
    await prisma.message.update({
      where: { id: message.id },
      data: {
        deliveryStatus: "FAILED",
        deliveryError:
          error instanceof Error ? error.message.slice(0, 1000) : "Send failed",
      },
    });
  }

  return prisma.message.findUniqueOrThrow({ where: { id: message.id } });
}

export async function setStatus(
  businessId: string,
  conversationId: string,
  userId: string,
  status: Conversation["status"],
) {
  const conversation = await requireConversation(businessId, conversationId);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.conversation.update({
      where: { id: conversationId },
      data: {
        status,
        resolvedAt: status === "RESOLVED" ? new Date() : null,
        ...(status === "RESOLVED" ? { unreadCount: 0 } : {}),
      },
    });
    await tx.conversationEvent.create({
      data: {
        businessId,
        conversationId,
        type: "STATUS_CHANGED",
        actorUserId: userId,
        actorType: "AGENT",
        payload: { from: conversation.status, to: status },
      },
    });
    return updated;
  });
}

export async function setMode(
  businessId: string,
  conversationId: string,
  userId: string,
  mode: Conversation["mode"],
) {
  const conversation = await requireConversation(businessId, conversationId);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.conversation.update({
      where: { id: conversationId },
      data: { mode },
    });
    await tx.conversationEvent.create({
      data: {
        businessId,
        conversationId,
        type: mode === "HUMAN" ? "TAKEN_OVER" : "RELEASED_TO_AI",
        actorUserId: userId,
        actorType: "AGENT",
        payload: { from: conversation.mode, to: mode },
      },
    });
    return updated;
  });
}

export async function assignConversation(
  businessId: string,
  conversationId: string,
  actorId: string,
  assignedTo: string | null,
) {
  await requireConversation(businessId, conversationId);

  if (assignedTo) {
    const membership = await prisma.businessMembership.findFirst({
      where: { businessId, userId: assignedTo, isActive: true },
      select: { userId: true },
    });
    if (!membership) {
      throw new HttpError(422, "That agent is not a member of this business");
    }
  }

  return prisma.$transaction(async (tx) => {
    await tx.conversationAssignment.updateMany({
      where: { conversationId, unassignedAt: null },
      data: { unassignedAt: new Date() },
    });
    if (assignedTo) {
      await tx.conversationAssignment.create({
        data: {
          businessId,
          conversationId,
          assignedToId: assignedTo,
          assignedById: actorId,
        },
      });
    }
    await tx.conversation.update({
      where: { id: conversationId },
      data: { assignedToId: assignedTo },
    });
    await tx.conversationEvent.create({
      data: {
        businessId,
        conversationId,
        type: assignedTo ? "ASSIGNED" : "UNASSIGNED",
        actorUserId: actorId,
        actorType: "AGENT",
        payload: { to: assignedTo },
      },
    });
    return tx.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { id: true, assignedToId: true, status: true, mode: true },
    });
  });
}

export async function updateConversation(
  businessId: string,
  conversationId: string,
  actorId: string,
  input: UpdateConversationInput,
) {
  if (input.status !== undefined) {
    await setStatus(businessId, conversationId, actorId, input.status);
  }
  if (input.mode !== undefined) {
    await setMode(businessId, conversationId, actorId, input.mode);
  }
  if (input.assignedTo !== undefined) {
    const assignedTo =
      input.assignedTo === "me"
        ? actorId
        : input.assignedTo === "unassigned"
          ? null
          : input.assignedTo;
    await assignConversation(businessId, conversationId, actorId, assignedTo);
  }
  return getConversation(businessId, conversationId, { limit: 50 });
}

export async function markConversationRead(
  businessId: string,
  conversationId: string,
) {
  await requireConversation(businessId, conversationId);
  await prisma.$transaction([
    prisma.message.updateMany({
      where: { businessId, conversationId, direction: "INBOUND", isRead: false },
      data: { isRead: true, readAt: new Date() },
    }),
    prisma.conversation.update({
      where: { id: conversationId },
      data: { unreadCount: 0 },
    }),
  ]);
}

export async function getOverview(businessId: string) {
  const [totalConversations, totalContacts, newLeads, activeConversations] =
    await Promise.all([
      prisma.conversation.count({ where: { businessId, isTest: false } }),
      prisma.contact.count({ where: { businessId, deletedAt: null, isTest: false } }),
      prisma.lead.count({
        where: { businessId, status: "NEW", deletedAt: null, isTest: false },
      }),
      prisma.conversation.count({
        where: { businessId, status: { in: ["OPEN", "PENDING"] }, isTest: false },
      }),
    ]);

  const [unanswered, grouped, channels] = await Promise.all([
    unansweredConversationIds(businessId),
    prisma.conversation.groupBy({
      by: ["channelId"],
      where: { businessId, isTest: false },
      _count: { _all: true },
    }),
    prisma.channel.findMany({
      where: { businessId },
      select: { id: true, type: true },
    }),
  ]);

  const channelTypes = new Map(channels.map((channel) => [channel.id, channel.type]));
  const byChannel = Object.fromEntries(
    grouped.map((group) => [
      channelTypes.get(group.channelId) ?? "UNKNOWN",
      group._count._all,
    ]),
  );

  return {
    totalConversations,
    totalContacts,
    newLeads,
    activeConversations,
    unanswered: unanswered.length,
    byChannel,
  };
}

export type { Conversation, ConversationEvent, Message };
