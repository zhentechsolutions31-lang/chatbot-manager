import { KnowledgeDocumentType } from "@prisma/client";
import { z } from "zod";

export const knowledgeDocumentSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  content: z
    .string()
    .trim()
    .min(20, "Add at least a short paragraph of content")
    .max(50_000),
  type: z.nativeEnum(KnowledgeDocumentType).default(KnowledgeDocumentType.OTHER),
  isActive: z.boolean().default(true),
});

export const updateKnowledgeDocumentSchema = knowledgeDocumentSchema.partial();

export const knowledgeQuerySchema = z.object({
  q: z.string().trim().max(300).optional(),
});

export type KnowledgeDocumentInput = z.infer<typeof knowledgeDocumentSchema>;
export type UpdateKnowledgeDocumentInput = z.infer<
  typeof updateKnowledgeDocumentSchema
>;
