import {
  AIProviderType,
  Prisma,
  type AIProvider as AIProviderRow,
} from "@prisma/client";

import { encryptSecret } from "@/lib/crypto";
import { HttpError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import {
  effectiveApiKey,
  modelForProvider,
  providerEntry,
  providerKey,
  providerKeyHint,
  type ProviderKey,
} from "@/modules/ai/ai.factory";
import { DEFAULT_SYSTEM_PROMPT } from "@/modules/ai/prompts";
import {
  EMBEDDING_PROVIDER_TYPES,
  type UpdateAISettingsInput,
} from "@/modules/ai/ai.settings.schemas";

export async function ensureConfiguration(businessId: string) {
  const existing = await prisma.aIConfiguration.findUnique({
    where: { businessId },
  });
  if (existing) {
    return existing;
  }

  const provider =
    (await prisma.aIProvider.findFirst({
      where: { type: AIProviderType.OLLAMA },
    })) ?? (await prisma.aIProvider.findFirst());
  if (!provider) {
    throw new HttpError(400, "No AI provider rows exist; run the database seed");
  }

  return prisma.aIConfiguration.create({
    data: {
      businessId,
      providerId: provider.id,
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
      chatModel: process.env.OLLAMA_MODEL || "qwen2.5:3b",
      embeddingModel: process.env.OLLAMA_EMBEDDING_MODEL || "nomic-embed-text",
    },
  });
}

function supportsEmbeddings(row: AIProviderRow) {
  return EMBEDDING_PROVIDER_TYPES.has(row.type);
}

function serializeProvider(config: Awaited<ReturnType<typeof ensureConfiguration>>, row: AIProviderRow) {
  const key = providerKey(row.type);
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    baseUrl: row.type === AIProviderType.OLLAMA ? row.baseUrl : null,
    isActive: row.isActive,
    model: modelForProvider(config, row),
    supportsEmbeddings: supportsEmbeddings(row),
    hasApiKey: key === "ollama" ? true : Boolean(effectiveApiKey(row)),
    keyHint: providerKeyHint(row),
    envKey:
      key === "groq"
        ? "GROQ_API_KEY"
        : key === "gemini"
          ? "GEMINI_API_KEY"
          : key === "openrouter"
            ? "OPENROUTER_API_KEY"
            : key === "grok"
              ? "XAI_API_KEY"
              : null,
  };
}

export async function getAISettings(businessId: string) {
  const config = await ensureConfiguration(businessId);
  const providers = await prisma.aIProvider.findMany({
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });

  return {
    config: {
      ...config,
      providerModels:
        config.providerModels && typeof config.providerModels === "object"
          ? config.providerModels
          : {},
    },
    providers: providers.map((row) => serializeProvider(config, row)),
  };
}

export async function updateAISettings(
  businessId: string,
  input: UpdateAISettingsInput,
) {
  await ensureConfiguration(businessId);
  const providers = await prisma.aIProvider.findMany();
  const byId = new Map(providers.map((row) => [row.id, row]));

  const requiredIds = [
    input.providerId,
    input.fallbackProviderId,
    input.embeddingProviderId,
  ].filter((id): id is string => Boolean(id));
  for (const id of requiredIds) {
    if (!byId.has(id)) {
      throw new HttpError(400, "Unknown AI provider selected");
    }
  }
  if (
    input.providerId &&
    input.fallbackProviderId &&
    input.providerId === input.fallbackProviderId
  ) {
    throw new HttpError(400, "Fallback provider must differ from the primary provider");
  }
  if (
    input.embeddingProviderId &&
    !supportsEmbeddings(byId.get(input.embeddingProviderId)!)
  ) {
    throw new HttpError(400, "The selected embedding provider does not support embeddings");
  }
  if (input.providerModels) {
    for (const key of Object.keys(input.providerModels)) {
      if (!byId.has(key)) {
        throw new HttpError(400, "Unknown provider in model overrides");
      }
    }
  }

  if (input.apiKeys) {
    for (const [providerId, value] of Object.entries(input.apiKeys)) {
      if (!byId.has(providerId)) {
        throw new HttpError(400, "Unknown provider for API key");
      }
      await prisma.aIProvider.update({
        where: { id: providerId },
        data: {
          apiKeyCipher:
            value === null
              ? Prisma.DbNull
              : value.trim()
                ? encryptSecret(value.trim())
                : undefined,
        },
      });
    }
  }

  await prisma.aIConfiguration.update({
    where: { businessId },
    data: {
      ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
      ...(input.providerId ? { providerId: input.providerId } : {}),
      ...(input.fallbackProviderId !== undefined
        ? { fallbackProviderId: input.fallbackProviderId }
        : {}),
      ...(input.embeddingProviderId !== undefined
        ? { embeddingProviderId: input.embeddingProviderId }
        : {}),
      ...(input.responseMode ? { responseMode: input.responseMode } : {}),
      ...(input.chatModel ? { chatModel: input.chatModel } : {}),
      ...(input.embeddingModel ? { embeddingModel: input.embeddingModel } : {}),
      ...(input.systemPrompt !== undefined
        ? { systemPrompt: input.systemPrompt || DEFAULT_SYSTEM_PROMPT }
        : {}),
      ...(input.personality !== undefined
        ? { personality: input.personality || null }
        : {}),
      ...(input.temperature !== undefined
        ? { temperature: input.temperature }
        : {}),
      ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
      ...(input.historyLimit !== undefined
        ? { historyLimit: input.historyLimit }
        : {}),
      ...(input.topKChunks !== undefined ? { topKChunks: input.topKChunks } : {}),
      ...(input.minSimilarity !== undefined
        ? { minSimilarity: input.minSimilarity }
        : {}),
      ...(input.autoHandoverOnLowConfidence !== undefined
        ? { autoHandoverOnLowConfidence: input.autoHandoverOnLowConfidence }
        : {}),
      ...(input.handoverConfidenceThreshold !== undefined
        ? { handoverConfidenceThreshold: input.handoverConfidenceThreshold }
        : {}),
      ...(input.providerModels !== undefined
        ? { providerModels: input.providerModels }
        : {}),
    },
  });

  return getAISettings(businessId);
}

export type ProviderTestResult = {
  providerId: string;
  providerKey: ProviderKey;
  ok: boolean;
  health: { ok: boolean; latencyMs?: number; detail?: string };
  chat: {
    ok: boolean;
    text?: string;
    model?: string;
    latencyMs?: number;
    error?: string;
  };
};

export async function testProviderConnection(
  businessId: string,
  providerId: string,
  model?: string,
): Promise<ProviderTestResult> {
  const config = await ensureConfiguration(businessId);
  const row = await prisma.aIProvider.findUnique({ where: { id: providerId } });
  if (!row) {
    throw new HttpError(404, "AI provider not found");
  }
  const key = providerKey(row.type);
  if (!key) {
    throw new HttpError(400, "This provider type is not supported by the AI engine");
  }

  const entry = providerEntry(config, row, model);
  if (!entry) {
    throw new HttpError(400, "Provider is not supported");
  }

  const health = await entry.client.healthCheck();
  if (!health.ok) {
    return {
      providerId,
      providerKey: key,
      ok: false,
      health,
      chat: { ok: false, error: "Health check failed" },
    };
  }

  try {
    const chat = await entry.client.chat(
      [{ role: "user", content: "Reply with the word: ready" }],
      {
        model: entry.model,
        temperature: 0,
        maxTokens: 8,
        timeoutMs: key === "ollama" ? 60_000 : 25_000,
      },
    );
    return {
      providerId,
      providerKey: key,
      ok: true,
      health,
      chat: {
        ok: true,
        text: chat.text,
        model: chat.model,
        latencyMs: chat.latencyMs,
      },
    };
  } catch (error) {
    return {
      providerId,
      providerKey: key,
      ok: false,
      health,
      chat: {
        ok: false,
        error: error instanceof Error ? error.message : "Chat test failed",
      },
    };
  }
}
