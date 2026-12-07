import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { agentMessageSchema } from "@/modules/conversations/conversations.schemas";
import { postAgentMessage } from "@/modules/conversations/conversations.service";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const { id } = await context.params;
    const input = agentMessageSchema.parse(await readJson(request));
    const message = await postAgentMessage(
      businessId,
      id,
      session.user.id,
      input,
    );
    return NextResponse.json({ data: message }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
