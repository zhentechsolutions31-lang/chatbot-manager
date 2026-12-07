import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { disconnectTelegram } from "@/modules/telegram/telegram.config";
import { telegramSettingsResponse } from "@/modules/telegram/telegram.view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    await disconnectTelegram(businessId);
    return NextResponse.json({ data: await telegramSettingsResponse(businessId) });
  } catch (error) {
    return apiError(error);
  }
}
