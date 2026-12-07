import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { getAISettings } from "@/modules/ai/ai.settings.service";

/**
 * Non-blocking provider catalogue. Live connectivity is proven by the
 * per-provider test endpoint, so this list never waits on a slow backend.
 */
export async function GET() {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const settings = await getAISettings(businessId);
    return NextResponse.json({
      data: settings.providers.map((provider) => ({
        id: provider.id,
        type: provider.type,
        name: provider.name,
        model: provider.model,
        supportsEmbeddings: provider.supportsEmbeddings,
        status:
          provider.type === "OLLAMA" || provider.hasApiKey
            ? "CONFIGURED"
            : "NOT_CONFIGURED",
        keyHint: provider.keyHint,
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}
