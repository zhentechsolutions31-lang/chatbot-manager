import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson, readQuery } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { createLeadSchema, leadListQuerySchema } from "@/modules/leads/leads.schemas";
import { createLead, listLeads } from "@/modules/leads/leads.service";

export async function GET(request: Request) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const query = leadListQuerySchema.parse(readQuery(request));
    return NextResponse.json(await listLeads(businessId, query));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const input = createLeadSchema.parse(await readJson(request));
    const lead = await createLead(businessId, session.user.id, input);
    return NextResponse.json({ data: lead }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
