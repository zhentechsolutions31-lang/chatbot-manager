import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { getOverview } from "@/modules/conversations/conversations.service";

export async function GET() {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    return NextResponse.json(await getOverview(businessId));
  } catch (error) {
    return apiError(error);
  }
}
