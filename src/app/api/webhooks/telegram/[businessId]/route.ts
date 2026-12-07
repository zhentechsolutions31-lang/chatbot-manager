import { after, NextResponse } from "next/server";

import {
  acceptTelegramWebhook,
  processTelegramWebhookEvent,
} from "@/modules/telegram/telegram.webhook";
import { enqueueTelegramWebhook } from "@/modules/telegram/telegram.queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ businessId: string }> };

/**
 * Telegram webhook. ACK fast (one insert + optional enqueue); the heavy contact,
 * conversation, message and AI work runs in the worker or after the response.
 */
export async function POST(request: Request, context: Context) {
  const { businessId } = await context.params;

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ error: "Could not read body" }, { status: 400 });
  }

  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  let accepted;
  try {
    accepted = await acceptTelegramWebhook({ businessId, rawBody, headers });
  } catch (error) {
    console.error("Telegram webhook accept failed", error);
    return NextResponse.json({ error: "Webhook unavailable" }, { status: 503 });
  }

  if (!accepted.ok) {
    return NextResponse.json(
      { error: accepted.error },
      { status: accepted.status },
    );
  }

  if (accepted.eventId) {
    const eventId = accepted.eventId;
    const queued = await enqueueTelegramWebhook(eventId);
    if (!queued) {
      after(async () => {
        try {
          await processTelegramWebhookEvent(eventId);
        } catch (error) {
          console.error(`Telegram webhook ${eventId} failed`, error);
        }
      });
    }
  }

  return NextResponse.json({ ok: true, duplicate: accepted.duplicate });
}
