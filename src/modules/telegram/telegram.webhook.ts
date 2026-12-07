import {
  ChannelType,
  MessageContentType,
  MessageDirection,
  MessageSenderType,
  Prisma,
} from "@prisma/client";

import { isUniqueConstraintError } from "@/lib/prisma-errors";
import { prisma } from "@/lib/prisma";
import { processInboundMessage } from "@/modules/ai/pipeline.service";
import {
  getOrCreateOpenConversation,
  ingestInboundMessage,
  sendOutbound,
} from "@/modules/conversations/conversations.service";
import { findOrCreateByIdentity } from "@/modules/contacts/contacts.service";
import type { NormalizedInboundMessage } from "@/modules/messaging/normalized";
import {
  consumeTelegramAdminLinkCode,
  getTelegramConfig,
} from "@/modules/telegram/telegram.config";
import {
  telegramAdapter,
  telegramUpdateSchema,
  type TelegramUpdate,
} from "@/modules/telegram/telegram.adapter";
import {
  sendTelegramText,
  sendTelegramTyping,
  telegramErrorText,
} from "@/modules/telegram/telegram.client";

type HeaderMap = Record<string, string | string[] | undefined>;

export type AcceptWebhookResult =
  | {
      ok: true;
      status: 200;
      eventId: string | null;
      duplicate: boolean;
    }
  | {
      ok: false;
      status: 400 | 401 | 404 | 503;
      error: string;
    };

function safeHeaders(headers: HeaderMap) {
  return {
    "content-type": headers["content-type"] ?? null,
    "user-agent": headers["user-agent"] ?? null,
    "x-telegram-bot-api-secret-token": headers["x-telegram-bot-api-secret-token"]
      ? "present"
      : "missing",
  };
}

/**
 * Verifies the Telegram secret-token header, parses the update and durably
 * records it before returning. The unique `(channelType, externalEventId)` key
 * makes Telegram's retries idempotent.
 */
export async function acceptTelegramWebhook(args: {
  businessId: string;
  rawBody: string;
  headers: HeaderMap;
}): Promise<AcceptWebhookResult> {
  const config = await getTelegramConfig(args.businessId);
  if (!config) {
    return {
      ok: false,
      status: 404,
      error: "Telegram is not configured for this business",
    };
  }

  const signatureValid = telegramAdapter.verifySignature({
    headers: args.headers,
    rawBody: Buffer.from(args.rawBody, "utf8"),
    config: {
      businessId: args.businessId,
      channelId: config.channelId,
      credentials: {
        botToken: config.botToken,
        webhookSecret: config.webhookSecret,
      },
      settings: { adminChatIds: config.adminChatIds },
    },
  });

  if (!signatureValid) {
    return {
      ok: false,
      status: 401,
      error: "Invalid Telegram webhook secret token",
    };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(args.rawBody);
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON payload" };
  }

  const parsed = telegramUpdateSchema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, status: 400, error: "Invalid Telegram update payload" };
  }

  const externalEventId = `telegram:${args.businessId}:${parsed.data.update_id}`;

  try {
    const event = await prisma.webhookEvent.create({
      data: {
        businessId: args.businessId,
        channelType: ChannelType.TELEGRAM,
        externalEventId,
        payload: parsed.data as Prisma.InputJsonValue,
        headers: safeHeaders(args.headers) as Prisma.InputJsonValue,
      },
    });
    return { ok: true, status: 200, eventId: event.id, duplicate: false };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: true, status: 200, eventId: null, duplicate: true };
    }
    throw error;
  }
}

function contentTypeFor(type: NormalizedInboundMessage["type"]) {
  switch (type) {
    case "IMAGE":
      return MessageContentType.IMAGE;
    case "AUDIO":
      return MessageContentType.AUDIO;
    case "VIDEO":
      return MessageContentType.VIDEO;
    case "DOCUMENT":
      return MessageContentType.DOCUMENT;
    case "LOCATION":
      return MessageContentType.LOCATION;
    case "STICKER":
      return MessageContentType.STICKER;
    default:
      return MessageContentType.TEXT;
  }
}

async function replyToChat(businessId: string, chatId: string, text: string) {
  const config = await getTelegramConfig(businessId);
  if (!config) {
    return;
  }
  try {
    await sendTelegramText(
      { channelId: config.channelId, botToken: config.botToken },
      chatId,
      text,
    );
  } catch (error) {
    console.warn("Telegram chat reply failed", telegramErrorText(error));
  }
}

async function sendWelcome(args: {
  businessId: string;
  conversationId: string;
  channelId: string;
  chatId: string;
}) {
  const [business, services] = await Promise.all([
    prisma.business.findUnique({
      where: { id: args.businessId },
      select: { name: true, description: true },
    }),
    prisma.service.findMany({
      where: { businessId: args.businessId, isActive: true, deletedAt: null },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      take: 12,
      select: { name: true },
    }),
  ]);

  const lines = [`Hi! Welcome to ${business?.name ?? "our business"}.`];
  if (business?.description) {
    lines.push(business.description.trim());
  }
  if (services.length) {
    lines.push("We can help with:");
    for (const service of services) {
      lines.push(`• ${service.name}`);
    }
  }
  lines.push("Send me a message to get started, or type /human to talk to our team.");

  const body = lines.join("\n");
  const message = await prisma.message.create({
    data: {
      businessId: args.businessId,
      conversationId: args.conversationId,
      channelId: args.channelId,
      direction: MessageDirection.OUTBOUND,
      senderType: MessageSenderType.AI,
      contentType: MessageContentType.TEXT,
      body,
      providerMetadata: { kind: "WELCOME" } as Prisma.InputJsonValue,
    },
  });

  await prisma.conversation.update({
    where: { id: args.conversationId },
    data: {
      lastMessageAt: message.createdAt,
      lastMessagePreview: body.slice(0, 300),
    },
  });

  try {
    const delivery = await sendOutbound({
      conversationId: args.conversationId,
      channelId: args.channelId,
      body,
      messageId: message.id,
    });
    await prisma.conversationEvent.create({
      data: {
        businessId: args.businessId,
        conversationId: args.conversationId,
        type: "AI_REPLIED",
        payload: {
          messageId: message.id,
          welcome: true,
          deliveryStatus: delivery.status,
        } as Prisma.InputJsonValue,
      },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Welcome send failed";
    await prisma.message.update({
      where: { id: message.id },
      data: { deliveryStatus: "FAILED", deliveryError: detail.slice(0, 1000) },
    });
  }
}

/**
 * The heavy part of the webhook. Called from the BullMQ worker when Redis is
 * configured, or after the HTTP response via Next.js `after()` otherwise.
 */
export async function processTelegramWebhookEvent(eventId: string) {
  const event = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
  if (!event || !event.businessId) {
    return;
  }
  if (event.status === "PROCESSED") {
    return;
  }

  await prisma.webhookEvent.update({
    where: { id: eventId },
    data: { status: "PROCESSING", error: null },
  });

  try {
    const update = telegramUpdateSchema.parse(event.payload);
    await handleTelegramUpdate(event.businessId, update);
    await prisma.webhookEvent.update({
      where: { id: eventId },
      data: {
        status: "PROCESSED",
        processedAt: new Date(),
        error: null,
      },
    });
  } catch (error) {
    const detail =
      error instanceof Error ? error.message.slice(0, 2000) : "Unknown error";
    await prisma.webhookEvent.update({
      where: { id: eventId },
      data: { status: "FAILED", processedAt: new Date(), error: detail },
    });
    throw error;
  }
}

async function handleTelegramUpdate(businessId: string, update: TelegramUpdate) {
  // Edited/deleted message updates are logged by WebhookEvent and ignored.
  if (!update.message) {
    return;
  }
  const message = update.message;
  if (message.from?.is_bot) {
    return;
  }

  const config = await getTelegramConfig(businessId);
  if (!config) {
    return;
  }

  const chatId = String(message.chat.id);
  const text = (message.text ?? message.caption ?? "").trim();

  const linkMatch = /^\/link(?:@[\w_]+)?(?:\s+(.+))?\s*$/i.exec(text);
  if (linkMatch) {
    const code = linkMatch[1]?.trim();
    if (!code) {
      await replyToChat(businessId, chatId, "Usage: /link <code>");
      return;
    }
    const linked = await consumeTelegramAdminLinkCode(businessId, code, chatId);
    await replyToChat(
      businessId,
      chatId,
      linked
        ? "Linked. You will receive admin notifications for this workspace here."
        : "That link code is invalid or expired. Generate a new code in Integrations.",
    );
    return;
  }

  const parsed = telegramAdapter.parseIncoming(update, businessId);
  const normalized = parsed[0];
  if (!normalized) {
    return;
  }

  const isWelcome = /^\/start(?:@[\w_]+)?$/i.test(text);
  if (/^\/human(?:@[\w_]+)?$/i.test(text)) {
    // Route the command through the same handover flag the AI pipeline uses.
    normalized.body = "I want to talk to a human";
  }

  const contact = await findOrCreateByIdentity(
    prisma,
    businessId,
    ChannelType.TELEGRAM,
    normalized.sender.externalId,
    {
      channelId: config.channelId,
      displayName: normalized.sender.name,
      username: normalized.sender.username,
      profileJson: {
        firstName: message.from?.first_name ?? null,
        lastName: message.from?.last_name ?? null,
        username: message.from?.username ?? null,
        languageCode: message.from?.language_code ?? null,
        chatType: message.chat.type ?? null,
      } as Prisma.InputJsonValue,
    },
  );

  await prisma.contactIdentity.updateMany({
    where: {
      businessId,
      channel: ChannelType.TELEGRAM,
      externalId: normalized.sender.externalId,
    },
    data: {
      username: normalized.sender.username ?? null,
      profileJson: {
        firstName: message.from?.first_name ?? null,
        lastName: message.from?.last_name ?? null,
        username: message.from?.username ?? null,
        languageCode: message.from?.language_code ?? null,
        chatType: message.chat.type ?? null,
      } as Prisma.InputJsonValue,
    },
  });

  const conversation = await getOrCreateOpenConversation({
    businessId,
    contactId: contact.id,
    channelId: config.channelId,
    externalThreadId: normalized.externalConversationId,
  });

  const inbound = await ingestInboundMessage(businessId, conversation.id, {
    externalMessageId: normalized.externalMessageId,
    body: normalized.body || "[message]",
    contentType: contentTypeFor(normalized.type),
    replyToExternalId: normalized.replyToExternalId,
    providerMetadata: {
      telegram: {
        updateId: update.update_id,
        chatId: normalized.externalConversationId,
        messageId: message.message_id,
        from: message.from
          ? {
              id: message.from.id,
              firstName: message.from.first_name ?? null,
              lastName: message.from.last_name ?? null,
              username: message.from.username ?? null,
            }
          : null,
        media: normalized.media ?? null,
        location: normalized.location ?? null,
      },
    } satisfies Record<string, unknown>,
  });

  if (!inbound) {
    return; // duplicate message id inside the same channel
  }

  if (isWelcome) {
    await sendWelcome({
      businessId,
      conversationId: conversation.id,
      channelId: config.channelId,
      chatId,
    });
    return;
  }

  await sendTelegramTyping(
    { channelId: config.channelId, botToken: config.botToken },
    chatId,
  );

  await processInboundMessage(conversation.id, inbound.id);
}
