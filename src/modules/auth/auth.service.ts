import bcrypt from "bcryptjs";
import type { UserRole } from "@prisma/client";

import { prisma } from "@/lib/prisma";

export type AuthenticatedUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  businessId: string;
};

/**
 * Returns null for every failure mode so the API cannot reveal whether an
 * email exists, the password was wrong, or the account is inactive.
 */
export async function verifyCredentials(
  email: string,
  password: string,
): Promise<AuthenticatedUser | null> {
  const user = await prisma.user.findUnique({
    where: { email },
    include: {
      memberships: {
        where: { isActive: true, business: { isActive: true } },
        orderBy: { createdAt: "asc" },
        take: 1,
        select: { businessId: true, role: true },
      },
    },
  });

  if (!user?.isActive || user.memberships.length === 0) {
    return null;
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatches) {
    return null;
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  const membership = user.memberships[0];

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: membership.role === "AGENT" ? "AGENT" : "ADMIN",
    businessId: membership.businessId,
  };
}
