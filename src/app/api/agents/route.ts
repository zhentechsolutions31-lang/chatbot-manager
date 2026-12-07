import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";

export async function GET() {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const memberships = await prisma.businessMembership.findMany({
      where: { businessId, isActive: true },
      select: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { user: { name: "asc" } },
    });
    return NextResponse.json({
      data: memberships.map((membership) => membership.user),
    });
  } catch (error) {
    return apiError(error);
  }
}
