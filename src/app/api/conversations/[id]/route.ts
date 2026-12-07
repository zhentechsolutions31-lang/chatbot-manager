import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson, readQuery } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import {
  conversationDetailQuerySchema,
  updateConversationSchema,
} from "@/modules/conversations/conversations.schemas";
import {
  getConversation,
  updateConversation,
} from "@/modules/conversations/conversations.service";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const { id } = await context.params;
    const query = conversationDetailQuerySchema.parse(readQuery(request));
    return NextResponse.json(await getConversation(businessId, id, query));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const { id } = await context.params;
    const input = updateConversationSchema.parse(await readJson(request));
    const conversation = await updateConversation(
      businessId,
      id,
      session.user.id,
      input,
    );
    return NextResponse.json({ data: conversation });
  } catch (error) {
    return apiError(error);
  }
}
