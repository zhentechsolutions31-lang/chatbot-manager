import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { updateKnowledgeDocumentSchema } from "@/modules/knowledge/knowledge.schemas";
import {
  deleteKnowledge,
  getKnowledge,
  reindexKnowledge,
  updateKnowledge,
} from "@/modules/knowledge/knowledge.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const { id } = await params;
    return NextResponse.json({ data: await getKnowledge(businessId, id) });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const { id } = await params;
    const input = updateKnowledgeDocumentSchema.parse(await readJson(request));
    return NextResponse.json({
      data: await updateKnowledge(businessId, id, input),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const { id } = await params;
    await deleteKnowledge(businessId, id);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(_request: Request, { params }: Params) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const { id } = await params;
    return NextResponse.json({
      data: await reindexKnowledge(businessId, id),
    });
  } catch (error) {
    return apiError(error);
  }
}
