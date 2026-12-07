import { redirect } from "next/navigation";

import { KnowledgeClient, type KnowledgeRow } from "@/components/knowledge/knowledge-client";
import { getSession } from "@/lib/auth";
import { listKnowledge } from "@/modules/knowledge/knowledge.service";

export const instant = false;

export default async function KnowledgeBasePage() {
  const session = await getSession();
  if (!session?.user?.businessId) {
    redirect("/login");
  }

  const documents = await listKnowledge(session.user.businessId);
  const initialDocuments: KnowledgeRow[] = documents.map((document) => ({
    ...document,
    indexedAt: document.indexedAt ? document.indexedAt.toISOString() : null,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Knowledge base</h1>
        <p className="text-sm text-muted-foreground">
          Business facts, services, policies and FAQs used to ground AI answers.
          Content is chunked and embedded, then only the closest active chunks are
          sent with each reply.
        </p>
      </div>

      <KnowledgeClient
        initialDocuments={initialDocuments}
        isAdmin={session.user.role === "ADMIN"}
      />
    </div>
  );
}
