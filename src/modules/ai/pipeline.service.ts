import {
  AIResponseMode,
  ChannelType,
  ConversationAIStatus,
  ConversationMode,
  MessageDirection,
  MessageSenderType,
  Prisma,
  type LeadCategory,
} from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { chatWithFallback, type ChatOutcome } from "@/modules/ai/chat";
import {
  buildConversationContext,
  type BuiltContext,
} from "@/modules/ai/context-builder";
import { detectIntent, type IntentResult } from "@/modules/ai/intent.service";
import {
  applyLeadExtraction,
  extractLead,
  type LeadApplyResult,
  type LeadExtraction,
} from "@/modules/ai/lead-extraction.service";
import { HANDOVER_INSTRUCTION } from "@/modules/ai/prompts";
import { providerEntry } from "@/modules/ai/ai.factory";
import { sendOutbound } from "@/modules/conversations/conversations.service";
import { notifyAdmins } from "@/modules/notifications/notifications.service";

export type ProcessOptions = {
  /** AIProvider.id override used by the admin test console. */
  providerId?: string;
  model?: string;
};

export type ProcessResult = {
  status: "replied" | "skipped" | "failed" | "handover";
  reason?: string;
  conversationId: string;
  messageId: string;
  reply: string | null;
  provider: string | null;
  model: string | null;
  latencyMs: number | null;
  usage: ChatOutcome["usage"] | null;
  usedFallback: boolean;
  intent: IntentResult | null;
  extraction: LeadExtraction | null;
  lead: LeadApplyResult | null;
  handover: boolean;
  knowledgeChunks: Array<{
    id: string;
    documentId: string;
    title: string;
    type: string;
    score: number;
    content: string;
  }>;
  error: string | null;
};

const EXACT_QUOTE_PATTERNS = [
  /\bfinal\s+(quote|quotation|price)\b/i,
  /\bexact\s+(quote|quotation|price)\b/i,
  /\bguarantee\b.{0,40}\b(deliver|ready|launch|rank|one month|1 month)\b/i,
  /\bgive me\b.{0,30}\b(final|exact)\b/i,
];

function humanRequested(intent: IntentResult, extraction: LeadExtraction | null) {
  return (
    intent.intent === "HUMAN_REQUEST" ||
    intent.handoverRequested ||
    extraction?.handoverRequested === true
  );
}

function exactQuoteRequested(message: string) {
  return EXACT_QUOTE_PATTERNS.some((pattern) => pattern.test(message));
}

function lowConfidenceComplex(
  context: BuiltContext,
  intent: IntentResult,
  message: string,
) {
  return (
    context.ai.config.autoHandoverOnLowConfidence &&
    intent.intent === "OTHER" &&
    intent.confidence < context.ai.config.handoverConfidenceThreshold &&
    !context.chunks.length &&
    message.trim().length > 80
  );
}

async function resolveOverride(
  context: BuiltContext,
  options: ProcessOptions,
) {
  if (!options.providerId && !options.model) {
    return undefined;
  }
  const row = options.providerId
    ? await prisma.aIProvider.findUnique({ where: { id: options.providerId } })
    : context.ai.primary?.row;
  if (!row) {
    return undefined;
  }
  const entry = providerEntry(context.ai.config, row, options.model);
  return entry ? { provider: entry } : undefined;
}

async function setHandover(
  context: BuiltContext,
  reason: string,
  intent: IntentResult,
) {
  await prisma.$transaction([
    prisma.conversation.update({
      where: { id: context.conversation.id },
      data: {
        mode: ConversationMode.HUMAN,
        aiStatus: ConversationAIStatus.PAUSED,
        aiError: null,
      },
    }),
    prisma.conversationEvent.create({
      data: {
        businessId: context.conversation.businessId,
        conversationId: context.conversation.id,
        type: "HANDOVER_REQUESTED",
        payload: {
          reason,
          intent: intent.intent,
          confidence: intent.confidence,
        },
      },
    }),
  ]);

  if (!context.conversation.isTest) {
    await notifyAdmins({
      businessId: context.conversation.businessId,
      kind: "HANDOVER_REQUESTED",
      title: `Handover requested — ${context.conversation.contact.name || "customer"}`,
      body: reason,
      entityType: "Conversation",
      entityId: context.conversation.id,
      conversationId: context.conversation.id,
      contactName: context.conversation.contact.name,
      channel: context.conversation.channelType,
      preview: context.currentMessage.body,
      sendTelegram: true,
    });
  }
}

function baseResult(
  context: BuiltContext,
  status: ProcessResult["status"],
): ProcessResult {
  return {
    status,
    conversationId: context.conversation.id,
    messageId: context.currentMessage.id,
    reply: null,
    provider: null,
    model: null,
    latencyMs: null,
    usage: null,
    usedFallback: false,
    intent: null,
    extraction: null,
    lead: null,
    handover: false,
    knowledgeChunks: context.chunks.map((chunk) => ({
      id: chunk.id,
      documentId: chunk.documentId,
      title: chunk.documentTitle,
      type: chunk.documentType,
      score: Number(chunk.score.toFixed(4)),
      content: chunk.content,
    })),
    error: null,
  };
}

/**
 * Channel-independent entry point. Channel adapters (later phases) and the
 * admin test console both call this function; providers are never called from
 * route handlers directly.
 */
export async function processInboundMessage(
  conversationId: string,
  messageId: string,
  options: ProcessOptions = {},
): Promise<ProcessResult> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true,
      businessId: true,
      mode: true,
      aiStatus: true,
    },
  });
  if (!conversation) {
    return {
      status: "failed",
      reason: "Conversation not found",
      conversationId,
      messageId,
      reply: null,
      provider: null,
      model: null,
      latencyMs: null,
      usage: null,
      usedFallback: false,
      intent: null,
      extraction: null,
      lead: null,
      handover: false,
      knowledgeChunks: [],
      error: "Conversation not found",
    };
  }

  // Hard handover gate: once a human owns the thread, AI never replies again.
  if (conversation.mode === ConversationMode.HUMAN) {
    console.info(`AI skipped: conversation ${conversationId} is in HUMAN mode`);
    return {
      ...emptyResult(conversationId, messageId),
      status: "skipped",
      reason: "Conversation is handled by a human",
    };
  }
  if (conversation.aiStatus !== ConversationAIStatus.ACTIVE) {
    console.info(`AI skipped: conversation ${conversationId} aiStatus=${conversation.aiStatus}`);
    return {
      ...emptyResult(conversationId, messageId),
      status: "skipped",
      reason: `AI is ${conversation.aiStatus.toLowerCase()} for this conversation`,
    };
  }

  let context: BuiltContext;
  try {
    context = await buildConversationContext(
      conversation.businessId,
      conversationId,
      messageId,
    );
  } catch (error) {
    return {
      ...emptyResult(conversationId, messageId),
      status: "skipped",
      reason: error instanceof Error ? error.message : "Could not build context",
    };
  }

  if (!context.ai.config.isEnabled) {
    console.info(`AI skipped: configuration disabled for business ${conversation.businessId}`);
    return {
      ...baseResult(context, "skipped"),
      reason: "AI is disabled for this business",
    };
  }
  if (!context.ai.primary) {
    return {
      ...baseResult(context, "skipped"),
      reason: "No supported AI provider is configured",
    };
  }
  if (!context.currentMessage.body?.trim()) {
    return {
      ...baseResult(context, "skipped"),
      reason: "Message has no text content",
    };
  }

  const result = baseResult(context, "replied");
  const latest = context.currentMessage.body;

  const intent = await detectIntent(context.ai, {
    latestMessage: latest,
    history: context.history,
    currentCategory: (context.lead?.category as LeadCategory | undefined) ?? null,
  });
  result.intent = intent;

  const handoverNow = humanRequested(intent, null);
  const messages = context.messages.map((message) => ({ ...message }));
  if (handoverNow) {
    messages[0] = {
      ...messages[0],
      content: `${messages[0].content}\n\n${HANDOVER_INSTRUCTION}`,
    };
  }

  let chat: ChatOutcome;
  try {
    chat = await chatWithFallback(
      context.ai,
      messages,
      {
        temperature: context.ai.config.temperature,
        maxTokens: context.ai.config.maxTokens,
        timeoutMs: context.ai.primary.key === "ollama" ? 90_000 : 45_000,
      },
      await resolveOverride(context, options),
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "AI provider call failed";
    console.warn("AI reply failed", error);

    await prisma.$transaction([
      prisma.conversation.update({
        where: { id: conversationId },
        data: {
          aiStatus: ConversationAIStatus.FAILED,
          aiError: message.slice(0, 2000),
        },
      }),
      prisma.conversationEvent.create({
        data: {
          businessId: conversation.businessId,
          conversationId,
          type: "AI_ERROR",
          payload: { message: message.slice(0, 1000), provider: context.ai.primary.key },
        },
      }),
    ]);

    if (!context.conversation.isTest) {
      await prisma.notification.create({
        data: {
          businessId: conversation.businessId,
          type: "SYSTEM",
          title: "AI unavailable for a conversation",
          body: message.slice(0, 500),
          entityType: "Conversation",
          entityId: conversationId,
        },
      });
    }

    return {
      ...result,
      status: "failed",
      error: message,
      provider: context.ai.primary.key,
      model: context.ai.primary.model,
      reason: "No AI message was saved",
    };
  }

  const reply = chat.text.trim();
  result.provider = chat.provider;
  result.model = chat.model;
  result.latencyMs = chat.latencyMs;
  result.usage = chat.usage ?? null;
  result.usedFallback = chat.usedFallback;
  result.reply = reply;

  const aiMetadata: Prisma.InputJsonObject = {
    provider: chat.provider,
    model: chat.model,
    usage: (chat.usage ?? null) as unknown as Prisma.InputJsonValue,
    latencyMs: chat.latencyMs,
    usedFallback: chat.usedFallback,
    responseMode: context.ai.config.responseMode,
    knowledgeChunkIds: context.chunks.map((chunk) => chunk.id),
    knowledgeChunks: context.chunks.map((chunk) => ({
      id: chunk.id,
      title: chunk.documentTitle,
      score: Number(chunk.score.toFixed(4)),
    })),
    intent: intent.intent,
    confidence: intent.confidence,
    language: intent.language,
  };

  const saved = await prisma.$transaction(async (tx) => {
    const message = await tx.message.create({
      data: {
        businessId: conversation.businessId,
        conversationId,
        channelId: context.conversation.channelId,
        direction: MessageDirection.OUTBOUND,
        senderType: MessageSenderType.AI,
        body: reply,
        aiMetadata,
      },
    });
    await tx.conversation.update({
      where: { id: conversationId },
      data: {
        lastMessageAt: new Date(),
        lastMessagePreview: reply.slice(0, 300),
        aiStatus: ConversationAIStatus.ACTIVE,
        aiError: null,
      },
    });
    await tx.conversationEvent.create({
      data: {
        businessId: conversation.businessId,
        conversationId,
        type: "AI_REPLIED",
        payload: {
          messageId: message.id,
          provider: chat.provider,
          model: chat.model,
          latencyMs: chat.latencyMs,
          usedFallback: chat.usedFallback,
          intent: intent.intent,
          confidence: intent.confidence,
          responseMode: context.ai.config.responseMode,
          knowledgeChunkIds: context.chunks.map((chunk) => chunk.id),
        },
      },
    });
    return message;
  });
  result.messageId = saved.id;

  // Deliver the AI reply through the channel-adapter boundary. A failed send is
  // stored on the Message row (FAILED + readable error) and surfaced in the
  // inbox; it is never silently treated as delivered.
  if (
    !context.conversation.isTest &&
    context.conversation.channelType === ChannelType.TELEGRAM &&
    context.ai.config.responseMode !== AIResponseMode.DRAFT
  ) {
    try {
      const delivery = await sendOutbound({
        conversationId,
        channelId: context.conversation.channelId,
        body: reply,
        messageId: saved.id,
      });
      if (delivery.status === "FAILED") {
        console.warn(
          `AI reply ${saved.id} was stored but Telegram delivery failed: ${delivery.error ?? "unknown error"}`,
        );
      }
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : "Telegram delivery failed";
      console.warn("AI reply delivery failed", detail);
      await prisma.message
        .update({
          where: { id: saved.id },
          data: { deliveryStatus: "FAILED", deliveryError: detail.slice(0, 1000) },
        })
        .catch(() => undefined);
    }
  }

  // Extraction runs after the reply so a malformed JSON never blocks delivery.
  const extraction = await extractLead(context.ai, {
    conversation: {
      id: context.conversation.id,
      businessId: context.conversation.businessId,
      channelId: context.conversation.channelId,
      isTest: context.conversation.isTest,
      channelType: context.conversation.channelType,
      contact: context.conversation.contact,
    },
    history: context.history,
    latestMessage: latest,
    currentCategory: context.lead?.category ?? null,
  });
  result.extraction = extraction;

  if (extraction) {
    try {
      result.lead = await applyLeadExtraction(
        {
          conversation: {
            id: context.conversation.id,
            businessId: context.conversation.businessId,
            channelId: context.conversation.channelId,
            isTest: context.conversation.isTest,
            channelType: context.conversation.channelType,
            contact: context.conversation.contact,
          },
          history: context.history,
          latestMessage: latest,
          currentCategory: context.lead?.category ?? null,
        },
        extraction,
      );
    } catch (error) {
      console.warn("Lead upsert failed", error);
    }
  }

  const reasons: string[] = [];
  if (humanRequested(intent, extraction)) {
    reasons.push("Customer asked for a human");
  }
  if (exactQuoteRequested(latest)) {
    reasons.push("Customer asked for an exact quotation or guarantee");
  }
  if (lowConfidenceComplex(context, intent, latest)) {
    reasons.push("Low-confidence complex question with no grounding");
  }

  if (reasons.length) {
    await setHandover(context, reasons.join("; "), intent);
    result.handover = true;
    result.status = "handover";
  }

  return result;
}

function emptyResult(conversationId: string, messageId: string): ProcessResult {
  return {
    status: "skipped",
    conversationId,
    messageId,
    reply: null,
    provider: null,
    model: null,
    latencyMs: null,
    usage: null,
    usedFallback: false,
    intent: null,
    extraction: null,
    lead: null,
    handover: false,
    knowledgeChunks: [],
    error: null,
  };
}
