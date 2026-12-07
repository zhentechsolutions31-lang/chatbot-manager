import { prisma } from "@/lib/prisma";
import { loadAIContext } from "@/modules/ai/ai.factory";
import { chunkText } from "@/modules/ai/rag/chunker";
import {
  assertConsistentDimensions,
  embedTexts,
} from "@/modules/ai/rag/embeddings.service";
import { AIProviderError } from "@/modules/ai/providers/errors";

const EMBED_BATCH_SIZE = 8;

/**
 * Re-index one document atomically: all embeddings are produced before the
 * old chunks are replaced, so a failed job never leaves a half-indexed document.
 */
export async function indexDocument(businessId: string, documentId: string) {
  const document = await prisma.knowledgeDocument.findFirst({
    where: { id: documentId, businessId, deletedAt: null },
    select: { id: true, title: true, content: true },
  });
  if (!document) {
    throw new Error("Knowledge document not found");
  }

  await prisma.knowledgeDocument.updateMany({
    where: { id: documentId, businessId },
    data: { status: "PROCESSING", error: null },
  });

  try {
    const context = await loadAIContext(businessId);
    if (!context?.embedding) {
      throw new AIProviderError(
        "embedding",
        "NOT_CONFIGURED",
        "No embedding provider is configured; start Ollama or select Gemini embeddings",
        false,
      );
    }

    const chunks = chunkText(`${document.title}\n\n${document.content}`);
    if (!chunks.length) {
      throw new Error("Document has no indexable content");
    }

    const vectors: number[][] = [];
    for (let offset = 0; offset < chunks.length; offset += EMBED_BATCH_SIZE) {
      const batch = chunks.slice(offset, offset + EMBED_BATCH_SIZE);
      const embedded = await embedTexts(
        context,
        batch.map((chunk) => chunk.content),
      );
      vectors.push(...embedded.vectors);
    }

    assertConsistentDimensions(vectors);
    const embeddingProvider = context.embedding.key;
    const embeddingModel = context.embedding.model;

    await prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.deleteMany({
        where: { businessId, documentId },
      });
      await tx.knowledgeChunk.createMany({
        data: chunks.map((chunk, index) => ({
          businessId,
          documentId,
          chunkIndex: chunk.index,
          content: chunk.content,
          tokenCount: chunk.tokenCount,
          embedding: vectors[index],
        })),
      });
      await tx.knowledgeDocument.update({
        where: { id: documentId },
        data: {
          status: "READY",
          chunkCount: chunks.length,
          embeddingProvider,
          embeddingModel,
          indexedAt: new Date(),
          error: null,
        },
      });
    });

    return { chunks: chunks.length, embeddingProvider, embeddingModel };
  } catch (error) {
    await prisma.knowledgeDocument.updateMany({
      where: { id: documentId, businessId },
      data: {
        status: "FAILED",
        error: (error instanceof Error ? error.message : "Indexing failed").slice(0, 2000),
      },
    });
    throw error;
  }
}

export async function indexBusiness(businessId: string) {
  const documents = await prisma.knowledgeDocument.findMany({
    where: { businessId, deletedAt: null },
    select: { id: true },
  });
  const results: Array<{ id: string; ok: boolean; error?: string }> = [];
  for (const document of documents) {
    try {
      await indexDocument(businessId, document.id);
      results.push({ id: document.id, ok: true });
    } catch (error) {
      results.push({
        id: document.id,
        ok: false,
        error: error instanceof Error ? error.message : "Indexing failed",
      });
    }
  }
  return results;
}
