import { connection, NextResponse } from "next/server";

import { env } from "@/lib/env";
import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { generateSampleData } from "@/modules/dev/sample-data.service";

export async function POST() {
  await connection();
  try {
    if (env.NODE_ENV === "production") {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const result = await generateSampleData(businessId, session.user.id);
    return NextResponse.json({ data: result }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
