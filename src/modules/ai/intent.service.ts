import { LeadCategory } from "@prisma/client";
import { z } from "zod";

import type { AIChatMessage } from "@/modules/ai/ai.types";
import { chatWithFallback } from "@/modules/ai/chat";
import type { AIContext } from "@/modules/ai/ai.factory";
import { parseJsonObject, truncate } from "@/modules/ai/json";
import { INTENT_SYSTEM_PROMPT } from "@/modules/ai/prompts";

export const INTENT_VALUES = [
  "SERVICE_INQUIRY",
  "PRICING",
  "SUPPORT",
  "HUMAN_REQUEST",
  "GREETING",
  "OTHER",
] as const;

export const intentResultSchema = z.object({
  serviceCategory: z.nativeEnum(LeadCategory).catch(LeadCategory.OTHER),
  intent: z.enum(INTENT_VALUES).catch("OTHER"),
  confidence: z.coerce.number().min(0).max(1).catch(0.3),
  language: z.string().min(2).max(10).catch("en"),
  reason: z.string().max(200).optional(),
  handoverRequested: z.boolean().catch(false),
});

export type IntentResult = z.infer<typeof intentResultSchema>;

export type IntentInput = {
  latestMessage: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  currentCategory: LeadCategory | null;
};

const HUMAN_PATTERNS = [
  /\b(talk|speak|chat)\s+(to|with)\s+(a\s+|an\s+|the\s+)?(human|person|agent|someone|representative|team member)\b/i,
  /\b(real|actual)\s+(human|person|agent)\b/i,
  /\b(call me|phone me|contact me)\b/i,
  /\b(insaan|bande|banda|kisi)\s+(se|say)\b/i,
  /\b(baat\s+karni|baat\s+krni)\b/i,
  /\b(agent|representative)\s+(se|say)\b/i,
  /(انسان|بندے|شخص)\s+سے\s+بات/i,
];

const GREETING_PATTERNS = [
  /^(hi|hello|hey|salam|assalam|asalam|aoa|good (morning|afternoon|evening))[\s!.,?]*$/i,
  /^(السلام علیکم|سلام)[\s!.,?]*$/,
];

const QUOTE_PATTERNS = [
  /\b(price|pricing|cost|quote|quotation|rate|charges|budget|how much)\b/i,
  /\b(qeemat|qimat|kitna|kitne|rate kya)\b/i,
  /(قیمت|ریٹ|کتنے)/,
];

export function ruleIntent(message: string): IntentResult | null {
  const text = message.trim();
  if (!text) {
    return null;
  }
  if (HUMAN_PATTERNS.some((pattern) => pattern.test(text))) {
    return {
      serviceCategory: LeadCategory.OTHER,
      intent: "HUMAN_REQUEST",
      confidence: 1,
      language: "en",
      reason: "Explicit human request matched a rule",
      handoverRequested: true,
    };
  }
  if (GREETING_PATTERNS.some((pattern) => pattern.test(text))) {
    return {
      serviceCategory: LeadCategory.OTHER,
      intent: "GREETING",
      confidence: 0.9,
      language: "en",
      reason: "Greeting-only message",
      handoverRequested: false,
    };
  }
  return null;
}

function quoteHint(message: string) {
  return QUOTE_PATTERNS.some((pattern) => pattern.test(message));
}

export async function detectIntent(
  context: AIContext,
  input: IntentInput,
): Promise<IntentResult> {
  const rule = ruleIntent(input.latestMessage);
  if (rule) {
    return rule;
  }

  const transcript = input.history
    .slice(-8)
    .map((message) =>
      `${message.role === "user" ? "Customer" : "Assistant"}: ${truncate(message.content, 500)}`,
    )
    .join("\n");

  const messages: AIChatMessage[] = [
    { role: "system", content: INTENT_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        `Established category so far: ${input.currentCategory ?? "none"}`,
        `Quote signal present: ${quoteHint(input.latestMessage) ? "yes" : "no"}`,
        `Recent conversation:\n${transcript || "(no earlier messages)"}`,
        `Latest customer message:\n"${truncate(input.latestMessage, 2000)}"`,
      ].join("\n\n"),
    },
  ];

  try {
    const result = await chatWithFallback(context, messages, {
      temperature: 0,
      maxTokens: 250,
      jsonMode: true,
      timeoutMs: 25_000,
    });
    const parsed = parseJsonObject<unknown>(result.text);
    const validated = intentResultSchema.safeParse(parsed);
    if (validated.success) {
      return validated.data;
    }
  } catch (error) {
    console.warn("Intent classification failed; using fallback", error);
  }

  return {
    serviceCategory: input.currentCategory ?? LeadCategory.OTHER,
    intent: quoteHint(input.latestMessage) ? "PRICING" : "OTHER",
    confidence: 0.3,
    language: "en",
    reason: "Classification unavailable",
    handoverRequested: false,
  };
}
