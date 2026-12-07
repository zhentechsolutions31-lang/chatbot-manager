/**
 * Channel-independent AI provider contract. Nothing outside
 * `src/modules/ai/providers/` may call a provider HTTP API directly.
 */

export type AIChatRole = "system" | "user" | "assistant";

export interface AIChatMessage {
  role: AIChatRole;
  content: string;
}

export interface AICompletionOptions {
  /** Override the provider's configured model. */
  model?: string;
  /** 0.0 – 1.0. */
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
  signal?: AbortSignal;
}

export interface AIUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface AIChatResult {
  text: string;
  model: string;
  provider: string;
  usage?: AIUsage;
  latencyMs: number;
  finishReason?: string;
}

export interface AIEmbeddingResult {
  vectors: number[][];
  model: string;
  provider: string;
  latencyMs: number;
  usage?: AIUsage;
}

export interface AIHealthResult {
  ok: boolean;
  latencyMs?: number;
  detail?: string;
}

export interface AIProvider {
  readonly id: string;
  readonly displayName: string;
  readonly supportsEmbeddings: boolean;

  chat(
    messages: AIChatMessage[],
    options?: AICompletionOptions,
  ): Promise<AIChatResult>;

  embed?(texts: string[], options?: AICompletionOptions): Promise<AIEmbeddingResult>;

  healthCheck(): Promise<AIHealthResult>;
}
