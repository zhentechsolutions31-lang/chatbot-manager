import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { connectTelegram } from "@/modules/telegram/telegram.config";
import { connectTelegramSchema } from "@/modules/telegram/telegram.schemas";
import { telegramSettingsResponse } from "@/modules/telegram/telegram.view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Doc 06 alias for Telegram connect. */
export async function POST(request: Request) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const { botToken } = connectTelegramSchema.parse(await readJson(request));
    await connectTelegram(businessId, botToken, session.user.id);
    return NextResponse.json({ data: await telegramSettingsResponse(businessId) });
  } catch (error) {
    return apiError(error);
  }
}
