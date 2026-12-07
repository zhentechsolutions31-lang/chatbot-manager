import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { removeTelegramAdminChat } from "@/modules/telegram/telegram.config";
import { removeAdminChatSchema } from "@/modules/telegram/telegram.schemas";
import { telegramSettingsResponse } from "@/modules/telegram/telegram.view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const { chatId } = removeAdminChatSchema.parse(await readJson(request));
    await removeTelegramAdminChat(businessId, chatId, session.user.id);
    return NextResponse.json({ data: await telegramSettingsResponse(businessId) });
  } catch (error) {
    return apiError(error);
  }
}
