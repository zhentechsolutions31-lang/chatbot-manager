import {
  ChannelType,
  ConversationMode,
  ConversationStatus,
  MessageContentType,
} from "@prisma/client";
import { z } from "zod";

import { optionalBoolean, optionalNumber } from "@/lib/route";

export const createConversationSchema = z.object({
  contactId: z.string().trim().min(1),
  channelId: z.string().trim().min(1),
  status: z.nativeEnum(ConversationStatus).default(ConversationStatus.OPEN),
  mode: z.nativeEnum(ConversationMode).default(ConversationMode.AI),
  subject: z.string().trim().max(200).optional(),
});

export const inboundMessageSchema = z.object({
  externalMessageId: z.string().trim().min(1).max(190),
  body: z.string().trim().min(1).max(10000),
  contentType: z.nativeEnum(MessageContentType).default(MessageContentType.TEXT),
  mediaUrl: z
    .string()
    .trim()
    .refine((value) => value === "" || /^https?:\/\//i.test(value), {
      message: "Enter a valid http(s) URL",
    })
    .optional(),
  replyToExternalId: z.string().trim().max(190).optional(),
  providerMetadata: z.record(z.string(), z.unknown()).optional(),
});

export const conversationListQuerySchema = z.object({
  channel: z.nativeEnum(ChannelType).optional(),
  status: z.nativeEnum(ConversationStatus).optional(),
  mode: z.nativeEnum(ConversationMode).optional(),
  assignedTo: z.string().trim().min(1).optional(),
  unanswered: z.preprocess(optionalBoolean, z.boolean().optional()),
  search: z.string().trim().max(120).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.preprocess(
    optionalNumber,
    z.number().int().min(1).max(100).default(25),
  ),
});

export const conversationDetailQuerySchema = z.object({
  before: z.string().min(1).optional(),
  limit: z.preprocess(
    optionalNumber,
    z.number().int().min(1).max(100).default(50),
  ),
});

export const updateConversationSchema = z
  .object({
    status: z.nativeEnum(ConversationStatus).optional(),
    mode: z.nativeEnum(ConversationMode).optional(),
    assignedTo: z.string().trim().min(1).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export const agentMessageSchema = z.object({
  body: z.string().trim().min(1, "Message cannot be empty").max(10000),
  contentType: z.nativeEnum(MessageContentType).default(MessageContentType.TEXT),
  mediaUrl: z
    .string()
    .trim()
    .refine((value) => value === "" || /^https?:\/\//i.test(value), {
      message: "Enter a valid http(s) URL",
    })
    .optional(),
});

export type CreateConversationInput = z.input<typeof createConversationSchema>;
export type InboundMessageInput = z.input<typeof inboundMessageSchema>;
export type ConversationListQuery = z.infer<typeof conversationListQuerySchema>;
export type ConversationDetailQuery = z.infer<
  typeof conversationDetailQuerySchema
>;
export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;
export type AgentMessageInput = z.input<typeof agentMessageSchema>;
