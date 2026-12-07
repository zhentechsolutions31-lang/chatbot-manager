import "dotenv/config";

import { Worker } from "bullmq";

import { telegramRedisConnection } from "@/modules/telegram/telegram.queue";
import { processTelegramWebhookEvent } from "@/modules/telegram/telegram.webhook";

/**
 * Background Telegram inbound worker. The webhook route enqueues
 * `telegram-inbound` jobs when TELEGRAM_INBOUND_QUEUE=true and Redis is
 * available; without Redis the route uses Next.js after() instead.
 */
async function main() {
  const connection = telegramRedisConnection();
  if (!connection) {
    throw new Error("REDIS_URL is required to run the Telegram worker");
  }

  const concurrency = Math.max(
    1,
    Number.parseInt(process.env.TELEGRAM_WORKER_CONCURRENCY ?? "2", 10) || 2,
  );

  const worker = new Worker<{ eventId: string }>(
    "telegram-inbound",
    async (job) => {
      await processTelegramWebhookEvent(job.data.eventId);
    },
    { connection, concurrency },
  );

  worker.on("ready", () => {
    console.log(
      `[telegram-worker] listening on ${connection.host}:${connection.port} db=${connection.db ?? 0} concurrency=${concurrency}`,
    );
  });
  worker.on("failed", (job, error) => {
    console.error(
      `[telegram-worker] job ${job?.id ?? "unknown"} failed: ${error.message}`,
    );
  });
  worker.on("error", (error) => {
    console.error("[telegram-worker] worker error", error);
  });

  const shutdown = async (signal: string) => {
    console.log(`[telegram-worker] ${signal} received, shutting down`);
    await worker.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[telegram-worker] fatal", error);
  process.exit(1);
});
