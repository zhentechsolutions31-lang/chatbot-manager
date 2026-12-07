import { type Prisma } from "@prisma/client";

import { HttpError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { indexDocument } from "@/modules/ai/rag/indexer";
import { retrieveContext } from "@/modules/ai/rag/retriever";
import type {
  KnowledgeDocumentInput,
  UpdateKnowledgeDocumentInput,
} from "@/modules/knowledge/knowledge.schemas";
import { enqueueKnowledgeIndex } from "@/modules/knowledge/knowledge.queue";

const documentSelect = {
  id: true,
  title: true,
  type: true,
  sourceType: true,
  content: true,
  isActive: true,
  status: true,
  chunkCount: true,
  embeddingProvider: true,
  embeddingModel: true,
  indexedAt: true,
  error: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.KnowledgeDocumentSelect;

async function runIndex(businessId: string, documentId: string) {
  if (await enqueueKnowledgeIndex(documentId)) {
    return;
  }
  try {
    await indexDocument(businessId, documentId);
  } catch (error) {
    // The document is marked FAILED by the indexer; the admin sees the reason
    // and can retry without losing the content they typed.
    console.warn("Knowledge indexing failed", error);
  }
}

export async function listKnowledge(businessId: string, search?: string) {
  return prisma.knowledgeDocument.findMany({
    where: {
      businessId,
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { title: { contains: search } },
              { content: { contains: search } },
            ],
          }
        : {}),
    },
    select: documentSelect,
    orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }],
  });
}

export async function getKnowledge(businessId: string, id: string) {
  const document = await prisma.knowledgeDocument.findFirst({
    where: { id, businessId, deletedAt: null },
    select: documentSelect,
  });
  if (!document) {
    throw new HttpError(404, "Knowledge document not found");
  }
  return document;
}

export async function createKnowledge(
  businessId: string,
  input: KnowledgeDocumentInput,
) {
  const document = await prisma.knowledgeDocument.create({
    data: {
      businessId,
      title: input.title,
      content: input.content,
      type: input.type,
      isActive: input.isActive,
      status: "PROCESSING",
      sourceType: "manual",
    },
    select: documentSelect,
  });
  await runIndex(businessId, document.id);
  return getKnowledge(businessId, document.id);
}

export async function updateKnowledge(
  businessId: string,
  id: string,
  input: UpdateKnowledgeDocumentInput,
) {
  const existing = await getKnowledge(businessId, id);
  const contentChanged =
    (input.title !== undefined && input.title !== existing.title) ||
    (input.content !== undefined && input.content !== existing.content) ||
    (input.type !== undefined && input.type !== existing.type);

  await prisma.knowledgeDocument.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(contentChanged
        ? { status: "PROCESSING", error: null, indexedAt: null }
        : {}),
    },
  });

  if (contentChanged) {
    await runIndex(businessId, id);
  }
  return getKnowledge(businessId, id);
}

export async function deleteKnowledge(businessId: string, id: string) {
  await getKnowledge(businessId, id);
  await prisma.$transaction([
    prisma.knowledgeChunk.deleteMany({ where: { businessId, documentId: id } }),
    prisma.knowledgeDocument.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    }),
  ]);
}

export async function reindexKnowledge(businessId: string, id: string) {
  await getKnowledge(businessId, id);
  await prisma.knowledgeDocument.update({
    where: { id },
    data: { status: "PROCESSING", error: null },
  });
  await runIndex(businessId, id);
  return getKnowledge(businessId, id);
}

export async function searchKnowledge(
  businessId: string,
  query: string,
  topK?: number,
) {
  return retrieveContext(businessId, query, { topK });
}
