import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { generateTelegramAdminLinkCode } from "@/modules/telegram/telegram.config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One-time code the admin sends to the bot as `/link <code>`. Expires in 15m. */
export async function POST() {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    return NextResponse.json({
      data: await generateTelegramAdminLinkCode(
        scopeToBusiness(session),
        session.user.id,
      ),
    });
  } catch (error) {
    return apiError(error);
  }
}
