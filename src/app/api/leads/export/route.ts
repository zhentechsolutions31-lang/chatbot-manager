import { connection } from "next/server";

import { apiError } from "@/lib/http";
import { readQuery } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { leadListQuerySchema } from "@/modules/leads/leads.schemas";
import { exportLeadsCsv } from "@/modules/leads/leads.service";

export async function GET(request: Request) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const query = leadListQuerySchema.parse(readQuery(request));
    const csv = await exportLeadsCsv(businessId, query);
    const date = new Date().toISOString().slice(0, 10);

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="leads-${date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
