import type {
  AIChatMessage,
  AIChatResult,
  AICompletionOptions,
  AIHealthResult,
  AIProvider,
  AIUsage,
} from "@/modules/ai/ai.types";
import { AIProviderError } from "@/modules/ai/providers/errors";
import {
  errorCodeFromUnknown,
  fetchWithTimeout,
  mapHttpStatus,
  readErrorBody,
} from "@/modules/ai/providers/http-client";

const DEFAULT_TIMEOUT_MS = 30_000;

type OpenAIChoice = {
  message?: { content?: string | null };
  finish_reason?: string | null;
};

type OpenAIResponse = {
  model?: string;
  choices?: OpenAIChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
};

export type OpenAICompatibleConfig = {
  id: string;
  displayName: string;
  baseUrl: string;
  defaultModel: string;
  apiKey?: string;
  apiKeyEnv: string;
  /** Extra headers used by OpenRouter's attribution policy. */
  extraHeaders?: Record<string, string>;
};

/**
 * Shared implementation for Groq, OpenRouter and xAI Grok. Each provider only
 * supplies its endpoint, key env name and default model.
 */
export class OpenAICompatibleProvider implements AIProvider {
  readonly supportsEmbeddings = false;
  private readonly config: OpenAICompatibleConfig;

  constructor(config: OpenAICompatibleConfig) {
    this.config = config;
  }

  get id() {
    return this.config.id;
  }

  get displayName() {
    return this.config.displayName;
  }

  private requireKey() {
    if (!this.config.apiKey) {
      throw new AIProviderError(
        this.id,
        "NOT_CONFIGURED",
        `${this.config.apiKeyEnv} is not configured`,
        false,
      );
    }
  }

  async chat(
    messages: AIChatMessage[],
    options: AICompletionOptions = {},
  ): Promise<AIChatResult> {
    this.requireKey();
    const started = Date.now();
    const model = options.model || this.config.defaultModel;
    let response: Response;

    try {
      response = await fetchWithTimeout(
        this.id,
        `${this.config.baseUrl.replace(/\/$/, "")}/chat/completions`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.config.apiKey}`,
            ...this.config.extraHeaders,
          },
          body: JSON.stringify({
            model,
            messages,
            temperature: options.temperature ?? 0.4,
            max_tokens: options.maxTokens,
            ...(options.jsonMode
              ? { response_format: { type: "json_object" } }
              : {}),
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

    let payload: OpenAIResponse;
    try {
      payload = (await response.json()) as OpenAIResponse;
    } catch (error) {
      throw errorCodeFromUnknown(this.id, error, "BAD_RESPONSE");
    }

    const text = payload.choices?.[0]?.message?.content?.trim();
    if (!text) {
      throw new AIProviderError(
        this.id,
        "BAD_RESPONSE",
        "Provider returned an empty completion",
        false,
      );
    }

    const usage: AIUsage | undefined = payload.usage
      ? {
          promptTokens: payload.usage.prompt_tokens,
          completionTokens: payload.usage.completion_tokens,
          totalTokens: payload.usage.total_tokens,
        }
      : undefined;

    return {
      text,
      model: payload.model || model,
      provider: this.id,
      usage,
      latencyMs: Date.now() - started,
      finishReason: payload.choices?.[0]?.finish_reason ?? undefined,
    };
  }

  async healthCheck(): Promise<AIHealthResult> {
    if (!this.config.apiKey) {
      return { ok: false, detail: `${this.config.apiKeyEnv} not configured` };
    }
    const started = Date.now();
    try {
      const response = await fetchWithTimeout(
        this.id,
        `${this.config.baseUrl.replace(/\/$/, "")}/models`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            ...this.config.extraHeaders,
          },
        },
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
        detail: error instanceof Error ? error.message : "Health check failed",
      };
    }
  }
}
