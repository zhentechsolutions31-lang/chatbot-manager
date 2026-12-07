import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { indexBusiness } from "@/modules/ai/rag/indexer";

export async function POST() {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const results = await indexBusiness(businessId);
    return NextResponse.json(
      {
        data: {
          total: results.length,
          indexed: results.filter((result) => result.ok).length,
          failed: results.filter((result) => !result.ok).length,
          results,
        },
      },
      { status: 202 },
    );
  } catch (error) {
    return apiError(error);
  }
}
