import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { markConversationRead } from "@/modules/conversations/conversations.service";

type Context = { params: Promise<{ id: string }> };

export async function POST(_request: Request, context: Context) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const { id } = await context.params;
    await markConversationRead(businessId, id);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiError(error);
  }
}
