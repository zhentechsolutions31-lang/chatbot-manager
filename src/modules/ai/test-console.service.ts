import {
  ChannelType,
  ConversationAIStatus,
  ConversationMode,
  ConversationStatus,
  MessageContentType,
  MessageDirection,
  MessageSenderType,
} from "@prisma/client";

import { HttpError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import {
  processInboundMessage,
  type ProcessResult,
} from "@/modules/ai/pipeline.service";

export type TestMessageInput = {
  message: string;
  conversationId?: string | null;
  providerId?: string | null;
  model?: string | null;
};

export type TestConsoleSession = {
  conversationId: string;
  contactId: string;
  channelId: string;
};

async function requireTestBusinessChannel(businessId: string) {
  const website = await prisma.channel.findFirst({
    where: { businessId, type: ChannelType.WEBSITE },
    select: { id: true },
  });
  if (website) {
    return website.id;
  }
  const anyChannel = await prisma.channel.findFirst({
    where: { businessId },
    orderBy: { type: "asc" },
    select: { id: true },
  });
  if (!anyChannel) {
    throw new HttpError(
      400,
      "This business has no channel rows; run the database seed before using the AI test console",
    );
  }
  return anyChannel.id;
}

/**
 * Test data is a real Contact/Conversation/Lead row flagged `isTest`, so the
 * exact production pipeline runs while inbox, overview and lead queries exclude
 * it. Business scoping is always enforced here.
 */
export async function createTestSession(
  businessId: string,
  userId: string,
): Promise<TestConsoleSession> {
  const channelId = await requireTestBusinessChannel(businessId);

  const contact = await prisma.contact.create({
    data: {
      businessId,
      name: "AI Test Customer",
      isTest: true,
      notes: `AI test console sandbox created by user ${userId}`,
      lastSeenAt: new Date(),
    },
    select: { id: true },
  });

  const conversation = await prisma.conversation.create({
    data: {
      businessId,
      contactId: contact.id,
      channelId,
      status: ConversationStatus.OPEN,
      mode: ConversationMode.AI,
      aiStatus: ConversationAIStatus.ACTIVE,
      isTest: true,
      subject: `AI test console · ${userId}`,
      events: {
        create: {
          businessId,
          type: "CREATED",
          actorType: "SYSTEM",
          payload: { source: "ai-test-console" },
        },
      },
    },
    select: { id: true },
  });

  return { conversationId: conversation.id, contactId: contact.id, channelId };
}

async function ensureSession(
  businessId: string,
  userId: string,
  conversationId?: string | null,
): Promise<TestConsoleSession> {
  if (!conversationId) {
    return createTestSession(businessId, userId);
  }

  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, businessId, isTest: true },
    select: { id: true, contactId: true, channelId: true },
  });
  if (!conversation) {
    throw new HttpError(404, "Test conversation not found for this business");
  }
  return {
    conversationId: conversation.id,
    contactId: conversation.contactId,
    channelId: conversation.channelId,
  };
}

export type TestConsoleResult = ProcessResult & {
  session: TestConsoleSession;
  userMessageId: string;
};

export async function runTestMessage(
  businessId: string,
  userId: string,
  input: TestMessageInput,
): Promise<TestConsoleResult> {
  const session = await ensureSession(
    businessId,
    userId,
    input.conversationId ?? null,
  );

  // A provider override must belong to a row that exists; keys are never echoed.
  if (input.providerId) {
    const provider = await prisma.aIProvider.findUnique({
      where: { id: input.providerId },
      select: { id: true },
    });
    if (!provider) {
      throw new HttpError(404, "AI provider not found");
    }
  }

  const userMessage = await prisma.$transaction(async (tx) => {
    const message = await tx.message.create({
      data: {
        businessId,
        conversationId: session.conversationId,
        channelId: session.channelId,
        direction: MessageDirection.INBOUND,
        senderType: MessageSenderType.CONTACT,
        contentType: MessageContentType.TEXT,
        body: input.message,
        externalMessageId: `test-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      },
    });
    await tx.conversation.update({
      where: { id: session.conversationId },
      data: {
        lastMessageAt: message.createdAt,
        lastMessagePreview: input.message.slice(0, 300),
        unreadCount: { increment: 1 },
        // A new test session starts clean; a previous handover test may have
        // paused AI, so an explicit new session is created by the console.
      },
    });
    await tx.conversationEvent.create({
      data: {
        businessId,
        conversationId: session.conversationId,
        type: "MESSAGE_RECEIVED",
        actorType: "CONTACT",
        payload: { messageId: message.id, source: "ai-test-console" },
      },
    });
    await tx.contact.update({
      where: { id: session.contactId },
      data: { lastSeenAt: message.createdAt },
    });
    return message;
  });

  const result = await processInboundMessage(session.conversationId, userMessage.id, {
    providerId: input.providerId ?? undefined,
    model: input.model ?? undefined,
  });

  return { ...result, session, userMessageId: userMessage.id };
}

export async function resetTestConversation(
  businessId: string,
  userId: string,
) {
  const sessions = await prisma.conversation.findMany({
    where: {
      businessId,
      isTest: true,
      subject: `AI test console · ${userId}`,
      status: { in: [ConversationStatus.OPEN, ConversationStatus.PENDING] },
    },
    select: { id: true },
  });
  if (sessions.length) {
    await prisma.conversation.updateMany({
      where: { businessId, id: { in: sessions.map((row) => row.id) } },
      data: { status: ConversationStatus.RESOLVED },
    });
  }
  return createTestSession(businessId, userId);
}
