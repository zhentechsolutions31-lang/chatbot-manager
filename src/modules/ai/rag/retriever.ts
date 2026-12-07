import { prisma } from "@/lib/prisma";
import { loadAIContext } from "@/modules/ai/ai.factory";
import { cosineSimilarity } from "@/modules/ai/rag/chunker";
import { embedTexts } from "@/modules/ai/rag/embeddings.service";

export type RetrievedChunk = {
  id: string;
  documentId: string;
  documentTitle: string;
  documentType: string;
  content: string;
  score: number;
};

export type RetrievalResult = {
  chunks: RetrievedChunk[];
  embeddingModel: string | null;
  embeddingProvider: string | null;
  reason?: string;
};

function toVector(value: unknown): number[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "number")
    ? (value as number[])
    : null;
}

/**
 * Tenant-scoped cosine retrieval. Only chunks embedded with the currently
 * configured model/provider are comparable, so mismatched documents are
 * skipped rather than scored in the wrong vector space.
 */
export async function retrieveContext(
  businessId: string,
  query: string,
  options: { topK?: number; minScore?: number } = {},
): Promise<RetrievalResult> {
  const context = await loadAIContext(businessId);
  if (!context?.embedding) {
    return {
      chunks: [],
      embeddingModel: null,
      embeddingProvider: null,
      reason: "No embedding provider configured",
    };
  }
  if (!query.trim()) {
    return {
      chunks: [],
      embeddingModel: context.embedding.model,
      embeddingProvider: context.embedding.key,
      reason: "Empty query",
    };
  }

  let queryVector: number[];
  try {
    const embedded = await embedTexts(context, [query]);
    queryVector = embedded.vectors[0];
  } catch (error) {
    return {
      chunks: [],
      embeddingModel: context.embedding.model,
      embeddingProvider: context.embedding.key,
      reason: error instanceof Error ? error.message : "Embedding failed",
    };
  }

  const chunks = await prisma.knowledgeChunk.findMany({
    where: {
      businessId,
      document: {
        businessId,
        isActive: true,
        deletedAt: null,
        embeddingModel: context.embedding.model,
        embeddingProvider: context.embedding.key,
      },
    },
    select: {
      id: true,
      documentId: true,
      content: true,
      embedding: true,
      document: { select: { title: true, type: true } },
    },
  });

  const minScore = options.minScore ?? context.config.minSimilarity;
  const topK = options.topK ?? context.config.topKChunks;

  const scored: RetrievedChunk[] = [];
  for (const chunk of chunks) {
    const vector = toVector(chunk.embedding);
    if (!vector) {
      continue;
    }
    const score = cosineSimilarity(queryVector, vector);
    if (score < minScore) {
      continue;
    }
    scored.push({
      id: chunk.id,
      documentId: chunk.documentId,
      documentTitle: chunk.document.title,
      documentType: chunk.document.type,
      content: chunk.content,
      score,
    });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, Math.max(1, topK));

  return {
    chunks: top,
    embeddingModel: context.embedding.model,
    embeddingProvider: context.embedding.key,
    reason: top.length ? undefined : "No chunk passed the similarity threshold",
  };
}
