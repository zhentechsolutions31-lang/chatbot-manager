import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { aiTestMessageSchema } from "@/modules/ai/ai.settings.schemas";
import {
  resetTestConversation,
  runTestMessage,
} from "@/modules/ai/test-console.service";

export async function POST(request: Request) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const input = aiTestMessageSchema.parse(await readJson(request));
    const result = await runTestMessage(businessId, session.user.id, input);

    // A provider outage is a normal sandbox state, not a transport failure:
    // return 200 with the structured result so the console can show the
    // persisted aiError instead of losing it to a thrown HTTP error.
    return NextResponse.json({ data: result, ok: result.status !== "failed" });
  } catch (error) {
    return apiError(error);
  }
}

/** Starts a fresh sandbox conversation (used by the console's Reset button). */
export async function DELETE() {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    return NextResponse.json({
      data: await resetTestConversation(businessId, session.user.id),
    });
  } catch (error) {
    return apiError(error);
  }
}
