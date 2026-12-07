import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import {
  normalizeSettings,
  settingsSchema,
} from "@/modules/settings/settings.schemas";

async function loadBusiness(businessId: string) {
  const business = await prisma.business.findUnique({
    where: { id: businessId },
    select: {
      id: true,
      name: true,
      logoUrl: true,
      description: true,
      website: true,
      email: true,
      phone: true,
      timezone: true,
    },
  });

  if (!business) {
    return null;
  }

  return business;
}

export async function GET() {
  await connection();

  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const business = await loadBusiness(businessId);

    if (!business) {
      return NextResponse.json({ error: "Business not found" }, { status: 404 });
    }

    return NextResponse.json(business);
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  await connection();

  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const body: unknown = await request.json();
    const input = settingsSchema.parse(body);

    const business = await prisma.business.update({
      where: { id: businessId },
      data: normalizeSettings(input),
      select: {
        id: true,
        name: true,
        logoUrl: true,
        description: true,
        website: true,
        email: true,
        phone: true,
        timezone: true,
      },
    });

    return NextResponse.json(business);
  } catch (error) {
    return apiError(error);
  }
}
