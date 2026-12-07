import { timingSafeEqual } from "node:crypto";

import { z } from "zod";

import type { ChannelAdapter } from "@/modules/messaging/channel-adapter";
import type {
  ChannelConfig,
  NormalizedInboundMessage,
  OutboundMessage,
  SendResult,
} from "@/modules/messaging/normalized";
import {
  sendTelegramText,
  telegramErrorText,
} from "@/modules/telegram/telegram.client";

const telegramFileSchema = z
  .object({
    file_id: z.string(),
    file_name: z.string().optional(),
    mime_type: z.string().optional(),
    duration: z.number().optional(),
    file_size: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    emoji: z.string().optional(),
  })
  .passthrough();

export const telegramMessageSchema = z
  .object({
    message_id: z.number(),
    date: z.number().optional(),
    chat: z.object({
      id: z.union([z.number(), z.string()]),
      type: z.string().optional(),
    }),
    from: z
      .object({
        id: z.number(),
        is_bot: z.boolean().optional(),
        first_name: z.string().optional(),
        last_name: z.string().optional(),
        username: z.string().optional(),
        language_code: z.string().optional(),
      })
      .passthrough()
      .optional(),
    text: z.string().optional(),
    caption: z.string().optional(),
    photo: z.array(telegramFileSchema).optional(),
    document: telegramFileSchema.optional(),
    voice: telegramFileSchema.optional(),
    audio: telegramFileSchema.optional(),
    video: telegramFileSchema.optional(),
    video_note: telegramFileSchema.optional(),
    sticker: telegramFileSchema.optional(),
    location: z
      .object({ latitude: z.number(), longitude: z.number() })
      .passthrough()
      .optional(),
    reply_to_message: z.object({ message_id: z.number() }).passthrough().optional(),
  })
  .passthrough();

/** Tolerant: only `update_id` and `message` matter; everything else is ignored. */
export const telegramUpdateSchema = z
  .object({
    update_id: z.number(),
    message: telegramMessageSchema.optional(),
    edited_message: telegramMessageSchema.optional(),
    callback_query: z.unknown().optional(),
    channel_post: z.unknown().optional(),
    my_chat_member: z.unknown().optional(),
  })
  .passthrough();

export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;
export type TelegramMessage = z.infer<typeof telegramMessageSchema>;

function displayName(message: TelegramMessage) {
  const from = message.from;
  const full = [from?.first_name, from?.last_name].filter(Boolean).join(" ").trim();
  return full || from?.username || null;
}

function mediaType(message: TelegramMessage) {
  if (message.photo?.length) {
    return { type: "IMAGE" as const, file: message.photo[message.photo.length - 1] };
  }
  if (message.voice) {
    return { type: "AUDIO" as const, file: message.voice };
  }
  if (message.audio) {
    return { type: "AUDIO" as const, file: message.audio };
  }
  if (message.video || message.video_note) {
    return { type: "VIDEO" as const, file: message.video ?? message.video_note };
  }
  if (message.document) {
    return { type: "DOCUMENT" as const, file: message.document };
  }
  if (message.sticker) {
    return { type: "STICKER" as const, file: message.sticker };
  }
  return null;
}

function placeholder(type: string) {
  if (type === "IMAGE") return "[photo]";
  if (type === "AUDIO") return "[voice message]";
  if (type === "VIDEO") return "[video]";
  if (type === "DOCUMENT") return "[document]";
  if (type === "STICKER") return "[sticker]";
  return "[unsupported message]";
}

export const telegramAdapter: ChannelAdapter = {
  channel: "TELEGRAM",

  verifySignature({ headers, config }) {
    const received = headers["x-telegram-bot-api-secret-token"];
    const value = Array.isArray(received) ? received[0] : received;
    const expected = config.credentials.webhookSecret;
    if (!value || !expected) {
      return false;
    }
    const left = Buffer.from(value);
    const right = Buffer.from(expected);
    return left.length === right.length && timingSafeEqual(left, right);
  },

  parseIncoming(payload, businessId) {
    const parsed = telegramUpdateSchema.safeParse(payload);
    if (!parsed.success || !parsed.data.message) {
      return [];
    }
    const message = parsed.data.message;
    const chatId = String(message.chat.id);
    const from = message.from;
    const senderId = String(from?.id ?? message.chat.id);
    const media = mediaType(message);
    const text = message.text?.trim();
    const caption = message.caption?.trim();

    let type: NormalizedInboundMessage["type"] = "UNKNOWN";
    let body = text || caption || undefined;
    if (text) {
      type = "TEXT";
    } else if (message.location) {
      type = "LOCATION";
      body = caption || "[location]";
    } else if (media) {
      type = media.type;
      body = caption || placeholder(media.type);
    } else if (!body) {
      body = placeholder("UNKNOWN");
    }

    return [
      {
        businessId,
        channel: "TELEGRAM",
        externalMessageId: `telegram:${chatId}:${message.message_id}`,
        externalConversationId: chatId,
        sender: {
          externalId: senderId,
          name: displayName(message) ?? undefined,
          username: from?.username,
        },
        type,
        body,
        media: media
          ? {
              platformMediaId: media.file?.file_id,
              mimeType: media.file?.mime_type,
              fileName: media.file?.file_name,
            }
          : undefined,
        location: message.location
          ? {
              latitude: message.location.latitude,
              longitude: message.location.longitude,
            }
          : undefined,
        replyToExternalId: message.reply_to_message
          ? `telegram:${chatId}:${message.reply_to_message.message_id}`
          : undefined,
        timestamp: message.date
          ? new Date(message.date * 1000).toISOString()
          : new Date().toISOString(),
        raw: payload,
      },
    ];
  },

  async sendText(message: OutboundMessage, config: ChannelConfig): Promise<SendResult> {
    const token = config.credentials.botToken;
    if (!token) {
      return { externalMessageId: "", status: "FAILED", error: "Bot token is missing" };
    }
    try {
      const ids = await sendTelegramText(
        { channelId: config.channelId, botToken: token },
        message.externalConversationId,
        message.body ?? "",
      );
      // Namespace with the chat id: Telegram message ids are only unique inside
      // a chat, while Message.externalMessageId is unique per channel row.
      return {
        externalMessageId: ids[0]
          ? `telegram:${message.externalConversationId}:${ids[0]}`
          : "",
        status: "SENT",
      };
    } catch (error) {
      return {
        externalMessageId: "",
        status: "FAILED",
        error: telegramErrorText(error),
      };
    }
  },

  async testConnection(config) {
    const token = config.credentials.botToken;
    if (!token) {
      return { ok: false, detail: "Bot token is missing" };
    }
    try {
      const { telegramClient } = await import("@/modules/telegram/telegram.client");
      const me = await telegramClient({
        channelId: config.channelId,
        botToken: token,
      }).getMe();
      return { ok: true, detail: `@${me.username}` };
    } catch (error) {
      return { ok: false, detail: telegramErrorText(error) };
    }
  },
};
