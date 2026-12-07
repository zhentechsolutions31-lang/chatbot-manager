import { env } from "@/lib/env";

/**
 * Optional BullMQ path. When Redis is not configured (or the worker flag is
 * off), the webhook route processes the update through Next.js `after()`.
 */
export function telegramRedisConnection() {
  if (!env.REDIS_URL) {
    return null;
  }
  const url = new URL(env.REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.pathname.length > 1
      ? { db: Number(url.pathname.slice(1)) || 0 }
      : {}),
  };
}

export async function enqueueTelegramWebhook(eventId: string): Promise<boolean> {
  if (process.env.TELEGRAM_INBOUND_QUEUE !== "true") {
    return false;
  }
  const connection = telegramRedisConnection();
  if (!connection) {
    return false;
  }

  try {
    const { Queue } = await import("bullmq");
    const queue = new Queue("telegram-inbound", { connection });
    await queue.add(
      "processUpdate",
      { eventId },
      {
        jobId: `telegram-${eventId}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: 200,
        removeOnFail: 200,
      },
    );
    await queue.close();
    return true;
  } catch (error) {
    console.warn("Telegram queue unavailable; falling back to after()", error);
    return false;
  }
}
