import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson, readQuery } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import {
  conversationListQuerySchema,
  createConversationSchema,
} from "@/modules/conversations/conversations.schemas";
import {
  createConversation,
  listConversations,
} from "@/modules/conversations/conversations.service";

export async function GET(request: Request) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const query = conversationListQuerySchema.parse(readQuery(request));
    if (query.assignedTo === "me") {
      query.assignedTo = session.user.id;
    }
    return NextResponse.json(await listConversations(businessId, query));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const input = createConversationSchema.parse(await readJson(request));
    const conversation = await createConversation(businessId, input);
    return NextResponse.json({ data: conversation }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
