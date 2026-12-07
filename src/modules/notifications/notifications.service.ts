import {
  ChannelType,
  NotificationType,
  type Notification,
} from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { getTelegramConfig } from "@/modules/telegram/telegram.config";
import {
  sendTelegramText,
  telegramErrorText,
} from "@/modules/telegram/telegram.client";

export type AdminNotificationKind =
  | "LEAD_CREATED"
  | "LEAD_QUALIFIED"
  | "HANDOVER_REQUESTED"
  | "AI_ERROR"
  | "CHANNEL_ERROR";

export type AdminNotificationEvent = {
  businessId: string;
  kind: AdminNotificationKind;
  title: string;
  body?: string | null;
  entityType?: "Lead" | "Conversation" | "Channel" | string;
  entityId?: string | null;
  conversationId?: string | null;
  contactName?: string | null;
  channel?: ChannelType | null;
  category?: string | null;
  preview?: string | null;
  isTest?: boolean;
  /**
   * Telegram delivery is opt-in per event. In-app rows are always created so
   * the Phase 7 bell has a durable record even if Telegram is not connected.
   */
  sendTelegram?: boolean;
};

export type AdminNotificationResult = {
  notification: Notification | null;
  telegramSent: number;
  telegramError: string | null;
};

function notificationType(kind: AdminNotificationKind): NotificationType {
  if (kind === "LEAD_CREATED" || kind === "LEAD_QUALIFIED") {
    return NotificationType.NEW_LEAD;
  }
  if (kind === "HANDOVER_REQUESTED") {
    return NotificationType.TAKEOVER_REQUESTED;
  }
  if (kind === "CHANNEL_ERROR") {
    return NotificationType.CHANNEL_ERROR;
  }
  return NotificationType.SYSTEM;
}

function channelLabel(channel: ChannelType) {
  if (channel === ChannelType.FACEBOOK) return "Messenger";
  if (channel === ChannelType.TELEGRAM) return "Telegram";
  if (channel === ChannelType.WHATSAPP) return "WhatsApp";
  return "Website";
}

function categoryLabel(category: string) {
  return category
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function appBaseUrl() {
  return (
    process.env.TELEGRAM_WEBHOOK_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    process.env.NEXTAUTH_URL ||
    ""
  ).replace(/\/+$/, "");
}

function telegramText(event: AdminNotificationEvent) {
  const lines = [event.title];

  if (event.category) {
    lines.push(`Category: ${categoryLabel(event.category)}`);
  }
  if (event.contactName) {
    lines.push(`Customer: ${event.contactName}`);
  }
  if (event.channel) {
    lines.push(`Channel: ${channelLabel(event.channel)}`);
  }
  if (event.preview) {
    lines.push(`Preview: ${event.preview.replace(/\s+/g, " ").slice(0, 220)}`);
  }
  if (event.body) {
    lines.push(event.body.replace(/\s+/g, " ").slice(0, 500));
  }

  const base = appBaseUrl();
  if (event.conversationId && base) {
    lines.push(`Open inbox: ${base}/inbox/${event.conversationId}`);
  }

  return lines.join("\n");
}

/**
 * Creates the in-app notification and, when requested and configured, pushes
 * the same event to every linked admin Telegram chat.
 *
 * Telegram is best-effort: a platform failure must never fail lead extraction or
 * the AI handover path. The in-app row remains the source of truth.
 */
export async function notifyAdmins(
  event: AdminNotificationEvent,
): Promise<AdminNotificationResult> {
  if (event.isTest) {
    return { notification: null, telegramSent: 0, telegramError: null };
  }

  let notification: Notification | null = null;
  try {
    notification = await prisma.notification.create({
      data: {
        businessId: event.businessId,
        type: notificationType(event.kind),
        title: event.title,
        body: event.body || event.preview || null,
        entityType: event.entityType ?? null,
        entityId: event.entityId ?? null,
      },
    });
  } catch (error) {
    console.error("Could not create in-app notification", error);
  }

  if (!event.sendTelegram) {
    return { notification, telegramSent: 0, telegramError: null };
  }

  let telegramSent = 0;
  let telegramError: string | null = null;

  try {
    const config = await getTelegramConfig(event.businessId);
    if (!config || config.adminChatIds.length === 0) {
      return {
        notification,
        telegramSent: 0,
        telegramError: config ? "No admin Telegram chat is linked" : null,
      };
    }

    const text = telegramText(event);
    for (const chatId of config.adminChatIds) {
      try {
        await sendTelegramText(
          { channelId: config.channelId, botToken: config.botToken },
          chatId,
          text,
        );
        telegramSent += 1;
      } catch (error) {
        const detail = telegramErrorText(error);
        telegramError = telegramError ? `${telegramError}; ${detail}` : detail;
        console.warn(`Admin Telegram notification to ${chatId} failed: ${detail}`);
      }
    }
  } catch (error) {
    telegramError = telegramErrorText(error);
    console.warn("Admin Telegram notification failed", telegramError);
  }

  return { notification, telegramSent, telegramError };
}
