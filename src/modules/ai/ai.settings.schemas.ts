import { AIResponseMode, AIProviderType } from "@prisma/client";
import { z } from "zod";

const nullableId = z
  .string()
  .trim()
  .max(64)
  .nullish()
  .transform((value) => (value ? value : null));

export const aiSettingsSchema = z.object({
  isEnabled: z.boolean(),
  providerId: z.string().trim().min(1, "Choose a primary provider"),
  fallbackProviderId: nullableId,
  embeddingProviderId: nullableId,
  responseMode: z.nativeEnum(AIResponseMode),
  chatModel: z.string().trim().min(1, "Model is required").max(160),
  embeddingModel: z.string().trim().min(1, "Embedding model is required").max(160),
  systemPrompt: z.string().trim().max(20_000).optional(),
  personality: z.string().trim().max(200).optional(),
  temperature: z.coerce.number().min(0).max(1),
  maxTokens: z.coerce.number().int().min(50).max(4000),
  historyLimit: z.coerce.number().int().min(0).max(100),
  topKChunks: z.coerce.number().int().min(1).max(20),
  minSimilarity: z.coerce.number().min(0).max(1),
  autoHandoverOnLowConfidence: z.boolean(),
  handoverConfidenceThreshold: z.coerce.number().min(0).max(1),
  providerModels: z.record(z.string(), z.string().trim().max(160)).optional(),
  /** Write-only keys keyed by AIProvider.id. `null` removes a stored key. */
  apiKeys: z.record(z.string(), z.string().max(500).nullable()).optional(),
});

export const updateAISettingsSchema = aiSettingsSchema.partial();

export const aiProviderTestSchema = z.object({
  providerId: z.string().trim().min(1),
  model: z.string().trim().max(160).optional(),
});

export const aiTestMessageSchema = z.object({
  message: z.string().trim().min(1, "Type a message").max(5000),
  conversationId: z.string().trim().min(1).nullish(),
  providerId: z.string().trim().min(1).nullish(),
  model: z.string().trim().max(160).nullish(),
});

export type AISettingsInput = z.infer<typeof aiSettingsSchema>;
export type UpdateAISettingsInput = z.infer<typeof updateAISettingsSchema>;

export const EMBEDDING_PROVIDER_TYPES = new Set<AIProviderType>([
  AIProviderType.OLLAMA,
  AIProviderType.GEMINI,
]);
