import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { aiProviderTestSchema } from "@/modules/ai/ai.settings.schemas";
import { testProviderConnection } from "@/modules/ai/ai.settings.service";

export async function POST(request: Request) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const input = aiProviderTestSchema.parse(await readJson(request));
    const result = await testProviderConnection(
      businessId,
      input.providerId,
      input.model,
    );
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiError(error);
  }
}
