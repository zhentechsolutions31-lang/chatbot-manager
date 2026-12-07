import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import {
  connectTelegram,
  getTelegramSettings,
  saveTelegramConfig,
  telegramWebhookUrl,
} from "@/modules/telegram/telegram.config";
import { patchTelegramSchema } from "@/modules/telegram/telegram.schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function view(businessId: string) {
  const settings = await getTelegramSettings(businessId);
  const publicUrl = telegramWebhookUrl(businessId);
  return {
    ...settings,
    webhookUrl: settings?.webhookUrl ?? null,
    webhookTarget: publicUrl,
    publicUrlReady: /^https:\/\//i.test(publicUrl),
    botLink: settings?.botUsername ? `https://t.me/${settings.botUsername}` : null,
  };
}

export async function GET() {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    return NextResponse.json({ data: await view(scopeToBusiness(session)) });
  } catch (error) {
    return apiError(error);
  }
}

/**
 * PATCH saves config. A new token performs the full connect flow (`getMe` +
 * `setWebhook`); the channel only becomes CONNECTED when both succeed. Chat-id
 * updates never trigger a webhook re-registration.
 */
export async function PATCH(request: Request) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const input = patchTelegramSchema.parse(await readJson(request));

    if (input.botToken) {
      await connectTelegram(businessId, input.botToken, session.user.id);
    } else if (input.adminChatIds) {
      await saveTelegramConfig({
        businessId,
        actorId: session.user.id,
        adminChatIds: input.adminChatIds,
      });
    }

    return NextResponse.json({ data: await view(businessId) });
  } catch (error) {
    return apiError(error);
  }
}
