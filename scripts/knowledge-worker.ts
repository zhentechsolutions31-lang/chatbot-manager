/**
 * Optional BullMQ worker for knowledge indexing.
 *
 * Start only when `KNOWLEDGE_INDEX_QUEUE=true` and `REDIS_URL` points at Redis:
 *   npm run worker:knowledge
 *
 * The default Phase 3 path indexes inline, so the app works without Redis.
 */
import { loadEnvConfig } from "@next/env";

async function main() {
  loadEnvConfig(process.cwd());

  const { env } = await import("../src/lib/env");
  if (!env.REDIS_URL) {
    throw new Error("REDIS_URL is required to run the knowledge worker");
  }

  const { Worker } = await import("bullmq");
  const { prisma } = await import("../src/lib/prisma");
  const { indexDocument } = await import("../src/modules/ai/rag/indexer");

  const url = new URL(env.REDIS_URL);
  const connection = {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.pathname.length > 1
      ? { db: Number(url.pathname.slice(1)) || 0 }
      : {}),
  };

  const worker = new Worker(
    "knowledge-index",
    async (job) => {
      const { documentId } = job.data as { documentId: string };
      const document = await prisma.knowledgeDocument.findFirst({
        where: { id: documentId, deletedAt: null },
        select: { businessId: true },
      });
      if (!document) {
        console.warn(`Knowledge document ${documentId} no longer exists; skipped`);
        return { skipped: true };
      }
      const result = await indexDocument(document.businessId, documentId);
      console.log(
        `Indexed ${documentId}: ${result.chunks} chunks via ${result.embeddingProvider}/${result.embeddingModel}`,
      );
      return result;
    },
    { connection, concurrency: 2 },
  );

  worker.on("failed", (job, error) => {
    console.error(`Knowledge job ${job?.id ?? "unknown"} failed:`, error.message);
  });

  console.log("Knowledge index worker listening on queue knowledge-index");

  async function shutdown(signal: string) {
    console.log(`${signal} received; closing worker`);
    await worker.close();
    await prisma.$disconnect();
    process.exit(0);
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
