import type { AIContext } from "@/modules/ai/ai.factory";
import { AIProviderError } from "@/modules/ai/providers/errors";

export type EmbeddingBatch = {
  vectors: number[][];
  provider: string;
  model: string;
  latencyMs: number;
};

export async function embedTexts(
  context: AIContext,
  texts: string[],
): Promise<EmbeddingBatch> {
  if (!context.embedding?.client.embed) {
    throw new AIProviderError(
      "embedding",
      "NOT_CONFIGURED",
      "No embedding provider is configured (set an embedding provider or start Ollama)",
      false,
    );
  }

  const result = await context.embedding.client.embed(texts, {
    model: context.embedding.model,
    timeoutMs: 60_000,
  });

  if (result.vectors.length !== texts.length) {
    throw new AIProviderError(
      result.provider,
      "BAD_RESPONSE",
      "Embedding provider returned the wrong number of vectors",
      false,
    );
  }

  return {
    vectors: result.vectors,
    provider: result.provider,
    model: result.model || context.embedding.model,
    latencyMs: result.latencyMs,
  };
}

/** Embedding dimensions must match across the whole knowledge base. */
export function assertConsistentDimensions(vectors: number[][]) {
  const dimension = vectors[0]?.length ?? 0;
  if (!dimension) {
    throw new AIProviderError(
      "embedding",
      "BAD_RESPONSE",
      "Embedding provider returned empty vectors",
      false,
    );
  }
  if (vectors.some((vector) => vector.length !== dimension)) {
    throw new AIProviderError(
      "embedding",
      "BAD_RESPONSE",
      "Embedding vectors have inconsistent dimensions",
      false,
    );
  }
  return dimension;
}
