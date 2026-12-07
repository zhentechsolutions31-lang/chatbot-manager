import { env } from "@/lib/env";

/**
 * Optional BullMQ path. The default is inline indexing because Phase 3 has no
 * separate worker deployment yet; set KNOWLEDGE_INDEX_QUEUE=true when the
 * worker (`npm run worker:knowledge`) is running.
 */
export async function enqueueKnowledgeIndex(documentId: string): Promise<boolean> {
  if (process.env.KNOWLEDGE_INDEX_QUEUE !== "true" || !env.REDIS_URL) {
    return false;
  }

  try {
    const { Queue } = await import("bullmq");
    const url = new URL(env.REDIS_URL);
    const queue = new Queue("knowledge-index", {
      connection: {
        host: url.hostname,
        port: Number(url.port || 6379),
        ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
        ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
        ...(url.pathname.length > 1
          ? { db: Number(url.pathname.slice(1)) || 0 }
          : {}),
      },
    });
    await queue.add(
      "indexDocument",
      { documentId },
      {
        jobId: `document-${documentId}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 30_000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
    await queue.close();
    return true;
  } catch (error) {
    console.warn("Knowledge queue unavailable; indexing inline", error);
    return false;
  }
}
