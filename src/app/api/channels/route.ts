import { NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { connection } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * Doc 06 alias: list channels + status. Telegram is live; other rows are
 * reported as seeded in the DB. No secrets/credentials are returned.
 */
export async function GET() {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const channels = await prisma.channel.findMany({
      where: { businessId },
      select: {
        type: true,
        status: true,
        name: true,
        externalId: true,
        isActive: true,
        lastError: true,
        updatedAt: true,
        configuration: { select: { settings: true } },
      },
      orderBy: { type: "asc" },
    });

    return NextResponse.json({
      data: channels.map((channel) => {
        const settings =
          channel.configuration?.settings &&
          typeof channel.configuration.settings === "object" &&
          !Array.isArray(channel.configuration.settings)
            ? (channel.configuration.settings as Record<string, unknown>)
            : {};
        return {
          channel: channel.type,
          status: channel.status,
          displayName:
            typeof settings.botUsername === "string" && settings.botUsername
              ? `@${settings.botUsername}`
              : channel.name,
          isActive: channel.isActive,
          externalId: channel.externalId,
          lastError: channel.lastError,
          updatedAt: channel.updatedAt.toISOString(),
        };
      }),
    });
  } catch (error) {
    return apiError(error);
  }
}
