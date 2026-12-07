import type { ChannelType } from "@prisma/client";

/** Normalized inbound shape shared by every channel adapter (doc 07 §1.2). */
export type NormalizedInboundMessage = {
  businessId: string;
  channel: ChannelType;
  externalMessageId: string;
  externalConversationId: string;
  sender: {
    externalId: string;
    name?: string;
    username?: string;
    phone?: string;
  };
  type:
    | "TEXT"
    | "IMAGE"
    | "AUDIO"
    | "VIDEO"
    | "DOCUMENT"
    | "LOCATION"
    | "STICKER"
    | "UNKNOWN";
  body?: string;
  media?: {
    platformMediaId?: string;
    url?: string;
    mimeType?: string;
    fileName?: string;
  };
  location?: { latitude: number; longitude: number };
  replyToExternalId?: string;
  timestamp: string;
  raw: unknown;
};

/** Outbound mirror image handed to an adapter (doc 07 §1.2). */
export type OutboundMessage = {
  businessId: string;
  channel: ChannelType;
  externalConversationId: string;
  type: "TEXT" | "IMAGE" | "DOCUMENT" | "TEMPLATE";
  body?: string;
  mediaUrl?: string;
  caption?: string;
  template?: {
    name: string;
    language: string;
    components?: unknown[];
  };
};

/** Decrypted, per-call channel configuration. Adapters stay stateless. */
export type ChannelConfig = {
  businessId: string;
  channelId: string;
  /** Decrypted credentials, e.g. `{ botToken, webhookSecret }`. */
  credentials: Record<string, string>;
  /** Non-secret settings, e.g. `{ botUsername, adminChatIds }`. */
  settings: Record<string, unknown>;
};

export type SendResult = {
  externalMessageId: string;
  status: "SENT" | "FAILED";
  error?: string;
};
