import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole } from "@/lib/rbac";

export async function GET() {
  await connection();

  try {
    const session = await requireRole("ADMIN");

    return NextResponse.json({
      ok: true,
      role: session.user.role,
      businessId: session.user.businessId,
    });
  } catch (error) {
    return apiError(error);
  }
}
