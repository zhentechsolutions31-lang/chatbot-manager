import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { updateAISettingsSchema } from "@/modules/ai/ai.settings.schemas";
import {
  getAISettings,
  updateAISettings,
} from "@/modules/ai/ai.settings.service";

/** Doc 06 alias for `GET/PATCH /api/settings/ai`; same response shape. */
export async function GET() {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    return NextResponse.json({ data: await getAISettings(businessId) });
  } catch (error) {
    return apiError(error);
  }
}

export async function PUT(request: Request) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const input = updateAISettingsSchema.parse(await readJson(request));
    return NextResponse.json({
      data: await updateAISettings(businessId, input),
    });
  } catch (error) {
    return apiError(error);
  }
}
