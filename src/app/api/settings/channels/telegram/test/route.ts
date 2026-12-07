import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { testTelegramConnection } from "@/modules/telegram/telegram.config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    return NextResponse.json({
      data: await testTelegramConnection(scopeToBusiness(session)),
    });
  } catch (error) {
    return apiError(error);
  }
}
