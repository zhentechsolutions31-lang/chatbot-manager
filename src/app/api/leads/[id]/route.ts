import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { updateLeadSchema } from "@/modules/leads/leads.schemas";
import {
  deleteLead,
  getLead,
  updateLead,
} from "@/modules/leads/leads.service";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const { id } = await context.params;
    return NextResponse.json({ data: await getLead(businessId, id) });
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
    const input = updateLeadSchema.parse(await readJson(request));
    const lead = await updateLead(
      businessId,
      id,
      session.user.id,
      session.user.role,
      input,
    );
    return NextResponse.json({ data: lead });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const { id } = await context.params;
    await deleteLead(businessId, id, session.user.role);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiError(error);
  }
}
