import {
  AIProviderType,
  type AIConfiguration,
  type AIProvider as AIProviderRow,
} from "@prisma/client";

import { decryptSecret, maskSecret } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { GeminiProvider } from "@/modules/ai/providers/gemini.provider";
import { GrokProvider } from "@/modules/ai/providers/grok.provider";
import { GroqProvider } from "@/modules/ai/providers/groq.provider";
import { OllamaProvider } from "@/modules/ai/providers/ollama.provider";
import { OpenRouterProvider } from "@/modules/ai/providers/openrouter.provider";
import type { AIProvider } from "@/modules/ai/ai.types";

/** Stable engine ids, independent of the Prisma enum names. */
export type ProviderKey = "ollama" | "groq" | "gemini" | "openrouter" | "grok";

const PROVIDER_KEY: Partial<Record<AIProviderType, ProviderKey>> = {
  [AIProviderType.OLLAMA]: "ollama",
  [AIProviderType.GROQ]: "groq",
  [AIProviderType.GEMINI]: "gemini",
  [AIProviderType.OPENROUTER]: "openrouter",
  [AIProviderType.GROK]: "grok",
};

const PROVIDER_ENV: Record<ProviderKey, string | null> = {
  ollama: null,
  groq: "GROQ_API_KEY",
  gemini: "GEMINI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  grok: "XAI_API_KEY",
};

const PROVIDER_FALLBACK_MODEL: Record<ProviderKey, string> = {
  ollama: "qwen2.5:3b",
  groq: "llama-3.1-8b-instant",
  gemini: "gemini-2.0-flash",
  openrouter: "meta-llama/llama-3.1-8b-instruct:free",
  grok: "grok-2-latest",
};

export function providerKey(type: AIProviderType): ProviderKey | null {
  return PROVIDER_KEY[type] ?? null;
}

export function providerEnvName(type: AIProviderType): string | null {
  const key = providerKey(type);
  return key ? PROVIDER_ENV[key] : null;
}

function providerModels(config: AIConfiguration): Record<string, string> {
  const raw = config.providerModels;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" && value.trim()) {
      result[key] = value.trim();
    }
  }
  return result;
}

export function modelForProvider(
  config: AIConfiguration,
  row: AIProviderRow,
): string {
  const overrides = providerModels(config);
  if (overrides[row.id]) {
    return overrides[row.id];
  }
  if (row.id === config.providerId && config.chatModel) {
    return config.chatModel;
  }
  const key = providerKey(row.type);
  if (!key) {
    return config.chatModel;
  }
  const envName =
    key === "groq"
      ? "GROQ_MODEL"
      : key === "gemini"
        ? "GEMINI_MODEL"
        : key === "openrouter"
          ? "OPENROUTER_MODEL"
          : key === "grok"
            ? "XAI_MODEL"
            : "OLLAMA_MODEL";
  return process.env[envName] || PROVIDER_FALLBACK_MODEL[key];
}

export function storedApiKey(row: AIProviderRow): string | null {
  return decryptSecret(row.apiKeyCipher);
}

export function effectiveApiKey(row: AIProviderRow): string | null {
  const stored = storedApiKey(row);
  if (stored) {
    return stored;
  }
  const envName = providerEnvName(row.type);
  if (!envName) {
    return null;
  }
  return process.env[envName]?.trim() || null;
}

export function providerKeyHint(row: AIProviderRow) {
  const stored = storedApiKey(row);
  if (stored) {
    return maskSecret(stored);
  }
  const envName = providerEnvName(row.type);
  if (envName && process.env[envName]?.trim()) {
    return `from ${envName}`;
  }
  return null;
}

export function buildProvider(
  row: AIProviderRow,
  options: { model?: string } = {},
): AIProvider {
  const model = options.model || modelForProviderPlaceholder(row);
  switch (row.type) {
    case AIProviderType.OLLAMA:
      return new OllamaProvider({
        baseUrl:
          row.baseUrl ||
          process.env.OLLAMA_BASE_URL ||
          "http://127.0.0.1:11434",
        defaultModel: model,
      });
    case AIProviderType.GROQ:
      return new GroqProvider({
        apiKey: effectiveApiKey(row) ?? undefined,
        defaultModel: model,
      });
    case AIProviderType.GEMINI:
      return new GeminiProvider({
        apiKey: effectiveApiKey(row) ?? undefined,
        defaultModel: model,
      });
    case AIProviderType.OPENROUTER:
      return new OpenRouterProvider({
        apiKey: effectiveApiKey(row) ?? undefined,
        defaultModel: model,
      });
    case AIProviderType.GROK:
      return new GrokProvider({
        apiKey: effectiveApiKey(row) ?? undefined,
        defaultModel: model,
      });
    default:
      throw new Error(`Unsupported AI provider type: ${row.type}`);
  }
}

function modelForProviderPlaceholder(row: AIProviderRow) {
  const key = providerKey(row.type);
  return key ? PROVIDER_FALLBACK_MODEL[key] : "qwen2.5:3b";
}

export type AIContext = {
  config: AIConfiguration;
  providers: AIProviderRow[];
  primary: { row: AIProviderRow; client: AIProvider; key: ProviderKey; model: string } | null;
  fallback: { row: AIProviderRow; client: AIProvider; key: ProviderKey; model: string } | null;
  embedding: { row: AIProviderRow; client: AIProvider; key: ProviderKey; model: string } | null;
};

export function providerEntry(
  config: AIConfiguration,
  row: AIProviderRow | undefined,
  modelOverride?: string,
) {
  if (!row) {
    return null;
  }
  const key = providerKey(row.type);
  if (!key) {
    return null;
  }
  const model = modelOverride || modelForProvider(config, row);
  return { row, client: buildProvider(row, { model }), key, model };
}

function contextEntry(config: AIConfiguration, row: AIProviderRow | undefined) {
  return providerEntry(config, row);
}

export async function loadAIContext(businessId: string): Promise<AIContext | null> {
  const config = await prisma.aIConfiguration.findUnique({
    where: { businessId },
  });
  if (!config) {
    return null;
  }

  const providers = await prisma.aIProvider.findMany({
    where: { id: { in: [config.providerId, config.fallbackProviderId, config.embeddingProviderId].filter((id): id is string => Boolean(id)) } },
  });
  const byId = new Map(providers.map((row) => [row.id, row]));

  const primary = contextEntry(config, byId.get(config.providerId));
  const fallback = config.fallbackProviderId
    ? contextEntry(config, byId.get(config.fallbackProviderId))
    : null;

  // Embedding defaults to an explicit provider, then the primary if it can
  // embed, then Ollama. Vectors from different models are never mixed.
  let embedding = config.embeddingProviderId
    ? contextEntry(config, byId.get(config.embeddingProviderId))
    : null;
  if (!embedding && primary?.client.supportsEmbeddings) {
    embedding = primary;
  }
  if (!embedding) {
    const ollama = await prisma.aIProvider.findFirst({
      where: { type: AIProviderType.OLLAMA },
    });
    embedding = contextEntry(config, ollama ?? undefined);
  }
  if (embedding) {
    embedding = {
      ...embedding,
      client: buildProvider(embedding.row, { model: config.embeddingModel }),
      model: config.embeddingModel,
    };
  }

  return { config, providers, primary, fallback, embedding };
}

export async function listProviderRows() {
  return prisma.aIProvider.findMany({ orderBy: [{ type: "asc" }, { name: "asc" }] });
}
