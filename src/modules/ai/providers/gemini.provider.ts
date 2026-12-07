import type {
  AIChatMessage,
  AIChatResult,
  AICompletionOptions,
  AIEmbeddingResult,
  AIHealthResult,
  AIProvider,
} from "@/modules/ai/ai.types";
import { AIProviderError } from "@/modules/ai/providers/errors";
import {
  errorCodeFromUnknown,
  fetchWithTimeout,
  mapHttpStatus,
  readErrorBody,
} from "@/modules/ai/providers/http-client";

const DEFAULT_TIMEOUT_MS = 30_000;

type GeminiPart = { text?: string };
type GeminiResponse = {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  promptFeedback?: { blockReason?: string };
};

type GeminiEmbeddingResponse = {
  embeddings?: Array<{ values?: number[] }>;
};

export type GeminiProviderOptions = {
  apiKey?: string;
  defaultModel?: string;
  embeddingModel?: string;
};

/** Gemini has a different payload shape, so it gets its own implementation. */
export class GeminiProvider implements AIProvider {
  readonly id = "gemini";
  readonly displayName = "Google Gemini";
  readonly supportsEmbeddings = true;
  private readonly apiKey?: string;
  private readonly baseUrl = "https://generativelanguage.googleapis.com/v1beta";
  private readonly defaultModel: string;
  private readonly embeddingModel: string;

  constructor(options: GeminiProviderOptions = {}) {
    this.apiKey = options.apiKey || process.env.GEMINI_API_KEY;
    this.defaultModel =
      options.defaultModel || process.env.GEMINI_MODEL || "gemini-2.0-flash";
    this.embeddingModel =
      options.embeddingModel ||
      process.env.GEMINI_EMBEDDING_MODEL ||
      "text-embedding-004";
  }

  private requireKey() {
    if (!this.apiKey) {
      throw new AIProviderError(
        this.id,
        "NOT_CONFIGURED",
        "GEMINI_API_KEY is not configured",
        false,
      );
    }
  }

  private modelPath(model: string) {
    return model.startsWith("models/") ? model : `models/${model}`;
  }

  async chat(
    messages: AIChatMessage[],
    options: AICompletionOptions = {},
  ): Promise<AIChatResult> {
    this.requireKey();
    const started = Date.now();
    const model = options.model || this.defaultModel;
    const system: string[] = [];
    const contents: Array<{ role: "user" | "model"; parts: GeminiPart[] }> = [];

    for (const message of messages) {
      if (message.role === "system") {
        system.push(message.content);
        continue;
      }
      contents.push({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }],
      });
    }

    let response: Response;
    try {
      response = await fetchWithTimeout(
        this.id,
        `${this.baseUrl}/${this.modelPath(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey ?? "",
          },
          body: JSON.stringify({
            ...(system.length
              ? { systemInstruction: { parts: [{ text: system.join("\n\n") }] } }
              : {}),
            contents,
            generationConfig: {
              temperature: options.temperature ?? 0.4,
              ...(options.maxTokens ? { maxOutputTokens: options.maxTokens } : {}),
              ...(options.jsonMode ? { responseMimeType: "application/json" } : {}),
            },
          }),
        },
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        options.signal,
      );
    } catch (error) {
      throw errorCodeFromUnknown(this.id, error, "UNAVAILABLE");
    }

    if (!response.ok) {
      throw mapHttpStatus(this.id, response.status, await readErrorBody(response));
    }

    let payload: GeminiResponse;
    try {
      payload = (await response.json()) as GeminiResponse;
    } catch (error) {
      throw errorCodeFromUnknown(this.id, error, "BAD_RESPONSE");
    }

    if (payload.promptFeedback?.blockReason) {
      throw new AIProviderError(
        this.id,
        "BAD_RESPONSE",
        `Gemini blocked the request (${payload.promptFeedback.blockReason})`,
        false,
      );
    }

    const text = payload.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? "")
      .join("")
      .trim();
    if (!text) {
      throw new AIProviderError(
        this.id,
        "BAD_RESPONSE",
        "Gemini returned an empty completion",
        false,
      );
    }

    return {
      text,
      model,
      provider: this.id,
      usage: payload.usageMetadata
        ? {
            promptTokens: payload.usageMetadata.promptTokenCount,
            completionTokens: payload.usageMetadata.candidatesTokenCount,
            totalTokens: payload.usageMetadata.totalTokenCount,
          }
        : undefined,
      latencyMs: Date.now() - started,
      finishReason: payload.candidates?.[0]?.finishReason,
    };
  }

  async embed(
    texts: string[],
    options: AICompletionOptions = {},
  ): Promise<AIEmbeddingResult> {
    this.requireKey();
    const started = Date.now();
    const model = options.model || this.embeddingModel;
    const modelPath = this.modelPath(model);

    let response: Response;
    try {
      response = await fetchWithTimeout(
        this.id,
        `${this.baseUrl}/${modelPath}:batchEmbedContents`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey ?? "",
          },
          body: JSON.stringify({
            requests: texts.map((text) => ({
              model: modelPath,
              content: { parts: [{ text }] },
            })),
          }),
        },
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        options.signal,
      );
    } catch (error) {
      throw errorCodeFromUnknown(this.id, error, "UNAVAILABLE");
    }

    if (!response.ok) {
      throw mapHttpStatus(this.id, response.status, await readErrorBody(response));
    }

    let payload: GeminiEmbeddingResponse;
    try {
      payload = (await response.json()) as GeminiEmbeddingResponse;
    } catch (error) {
      throw errorCodeFromUnknown(this.id, error, "BAD_RESPONSE");
    }

    const vectors = payload.embeddings?.map((item) => item.values ?? []) ?? [];
    if (vectors.length !== texts.length || vectors.some((vector) => !vector.length)) {
      throw new AIProviderError(
        this.id,
        "BAD_RESPONSE",
        "Gemini returned an invalid embedding response",
        false,
      );
    }

    return {
      vectors,
      model,
      provider: this.id,
      latencyMs: Date.now() - started,
    };
  }

  async healthCheck(): Promise<AIHealthResult> {
    if (!this.apiKey) {
      return { ok: false, detail: "GEMINI_API_KEY not configured" };
    }
    const started = Date.now();
    try {
      const response = await fetchWithTimeout(
        this.id,
        `${this.baseUrl}/models`,
        { method: "GET", headers: { "x-goog-api-key": this.apiKey } },
        5_000,
      );
      if (!response.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          detail: (await readErrorBody(response)) || `HTTP ${response.status}`,
        };
      }
      return { ok: true, latencyMs: Date.now() - started };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        detail: error instanceof Error ? error.message : "Gemini health check failed",
      };
    }
  }
}
