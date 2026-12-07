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

const CHAT_TIMEOUT_MS = 60_000;

type OllamaChatResponse = {
  model?: string;
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
  done_reason?: string;
};

type OllamaEmbedResponse = {
  embeddings?: number[][];
  embedding?: number[];
};

export type OllamaProviderOptions = {
  baseUrl?: string;
  defaultModel?: string;
  embeddingModel?: string;
};

/** Local Ollama provider. The base URL is server-side only and never public. */
export class OllamaProvider implements AIProvider {
  readonly id = "ollama";
  readonly displayName = "Local Ollama";
  readonly supportsEmbeddings = true;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly embeddingModel: string;

  constructor(options: OllamaProviderOptions = {}) {
    this.baseUrl =
      options.baseUrl || process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";
    this.defaultModel =
      options.defaultModel || process.env.OLLAMA_MODEL || "qwen2.5:3b";
    this.embeddingModel =
      options.embeddingModel ||
      process.env.OLLAMA_EMBEDDING_MODEL ||
      "nomic-embed-text";
  }

  private endpoint(path: string) {
    return `${this.baseUrl.replace(/\/$/, "")}${path}`;
  }

  async chat(
    messages: AIChatMessage[],
    options: AICompletionOptions = {},
  ): Promise<AIChatResult> {
    const started = Date.now();
    const model = options.model || this.defaultModel;
    let response: Response;

    try {
      response = await fetchWithTimeout(
        this.id,
        this.endpoint("/api/chat"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            stream: false,
            // Compatibility flag for hybrid-reasoning models; harmless for
            // standard chat models. The default qwen2.5:3b does not think.
            think: false,
            messages,
            ...(options.jsonMode ? { format: "json" } : {}),
            options: {
              temperature: options.temperature ?? 0.4,
              num_ctx: 8192,
              ...(options.maxTokens ? { num_predict: options.maxTokens } : {}),
            },
          }),
        },
        options.timeoutMs ?? CHAT_TIMEOUT_MS,
        options.signal,
      );
    } catch (error) {
      throw errorCodeFromUnknown(this.id, error, "UNAVAILABLE");
    }

    if (!response.ok) {
      throw mapHttpStatus(this.id, response.status, await readErrorBody(response));
    }

    let payload: OllamaChatResponse;
    try {
      payload = (await response.json()) as OllamaChatResponse;
    } catch (error) {
      throw errorCodeFromUnknown(this.id, error, "BAD_RESPONSE");
    }

    const text = payload.message?.content?.trim();
    if (!text) {
      throw new AIProviderError(
        this.id,
        "BAD_RESPONSE",
        "Ollama returned an empty completion",
        false,
      );
    }

    const promptTokens = payload.prompt_eval_count;
    const completionTokens = payload.eval_count;
    return {
      text,
      model: payload.model || model,
      provider: this.id,
      usage:
        promptTokens !== undefined || completionTokens !== undefined
          ? {
              promptTokens,
              completionTokens,
              totalTokens:
                (promptTokens ?? 0) + (completionTokens ?? 0) || undefined,
            }
          : undefined,
      latencyMs: Date.now() - started,
      finishReason: payload.done_reason,
    };
  }

  async embed(
    texts: string[],
    options: AICompletionOptions = {},
  ): Promise<AIEmbeddingResult> {
    const started = Date.now();
    const model = options.model || this.embeddingModel;

    try {
      const response = await fetchWithTimeout(
        this.id,
        this.endpoint("/api/embed"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model, input: texts }),
        },
        options.timeoutMs ?? CHAT_TIMEOUT_MS,
        options.signal,
      );

      if (response.ok) {
        const payload = (await response.json()) as OllamaEmbedResponse;
        if (
          payload.embeddings?.length === texts.length &&
          payload.embeddings.every((vector) => vector.length > 0)
        ) {
          return {
            vectors: payload.embeddings,
            model,
            provider: this.id,
            latencyMs: Date.now() - started,
          };
        }
        throw new AIProviderError(
          this.id,
          "BAD_RESPONSE",
          "Ollama returned an invalid embedding response",
          false,
        );
      }

      // Older Ollama releases expose only /api/embeddings. Keep compatibility.
      if (response.status !== 404) {
        throw mapHttpStatus(this.id, response.status, await readErrorBody(response));
      }
    } catch (error) {
      if (!(error instanceof AIProviderError) || error.code !== "UNSUPPORTED") {
        if (error instanceof AIProviderError && error.status !== 404) {
          throw error;
        }
        if (!(error instanceof AIProviderError)) {
          throw errorCodeFromUnknown(this.id, error, "UNAVAILABLE");
        }
      }
    }

    const vectors: number[][] = [];
    for (const input of texts) {
      const response = await fetchWithTimeout(
        this.id,
        this.endpoint("/api/embeddings"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model, prompt: input }),
        },
        options.timeoutMs ?? CHAT_TIMEOUT_MS,
        options.signal,
      );
      if (!response.ok) {
        throw mapHttpStatus(this.id, response.status, await readErrorBody(response));
      }
      const payload = (await response.json()) as OllamaEmbedResponse;
      if (!payload.embedding?.length) {
        throw new AIProviderError(
          this.id,
          "BAD_RESPONSE",
          "Ollama returned an empty embedding",
          false,
        );
      }
      vectors.push(payload.embedding);
    }

    return {
      vectors,
      model,
      provider: this.id,
      latencyMs: Date.now() - started,
    };
  }

  async healthCheck(): Promise<AIHealthResult> {
    const started = Date.now();
    try {
      const response = await fetchWithTimeout(
        this.id,
        this.endpoint("/api/tags"),
        { method: "GET" },
        3_000,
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
        detail: error instanceof Error ? error.message : "Ollama is unreachable",
      };
    }
  }
}
