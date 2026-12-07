import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { reRegisterTelegramWebhook } from "@/modules/telegram/telegram.config";
import { telegramSettingsResponse } from "@/modules/telegram/telegram.view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Re-register the webhook with the stored secret (after a tunnel URL change). */
export async function POST() {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    await reRegisterTelegramWebhook(businessId, session.user.id);
    return NextResponse.json({ data: await telegramSettingsResponse(businessId) });
  } catch (error) {
    return apiError(error);
  }
}
