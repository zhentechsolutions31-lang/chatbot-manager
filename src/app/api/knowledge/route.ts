import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson, readQuery } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import {
  knowledgeDocumentSchema,
  knowledgeQuerySchema,
} from "@/modules/knowledge/knowledge.schemas";
import {
  createKnowledge,
  listKnowledge,
} from "@/modules/knowledge/knowledge.service";

export async function GET(request: Request) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const query = knowledgeQuerySchema.parse(readQuery(request));
    return NextResponse.json({
      data: await listKnowledge(businessId, query.q),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const input = knowledgeDocumentSchema.parse(await readJson(request));
    return NextResponse.json(
      { data: await createKnowledge(businessId, input) },
      { status: 201 },
    );
  } catch (error) {
    return apiError(error);
  }
}
