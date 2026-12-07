import type { ChannelType } from "@prisma/client";

import type {
  ChannelConfig,
  NormalizedInboundMessage,
  OutboundMessage,
  SendResult,
} from "@/modules/messaging/normalized";

export interface ChannelAdapter {
  readonly channel: ChannelType;

  /** Verify an incoming webhook request. HMAC checks must use the raw body. */
  verifySignature(request: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer;
    config: ChannelConfig;
  }): boolean;

  /** Convert one raw platform event into 0..n normalized messages. */
  parseIncoming(payload: unknown, businessId: string): NormalizedInboundMessage[];

  /** Send a text message. Throws on transport failure; returns FAILED on platform refusal. */
  sendText(message: OutboundMessage, config: ChannelConfig): Promise<SendResult>;

  sendMedia?(
    message: OutboundMessage,
    config: ChannelConfig,
  ): Promise<SendResult>;

  sendTemplate?(
    message: OutboundMessage,
    config: ChannelConfig,
  ): Promise<SendResult>;

  testConnection(config: ChannelConfig): Promise<{ ok: boolean; detail?: string }>;
}
