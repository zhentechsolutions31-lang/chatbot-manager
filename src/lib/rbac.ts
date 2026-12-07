import type { UserRole } from "@prisma/client";
import type { Session } from "next-auth";

import { getSession } from "@/lib/auth";
import { HttpError } from "@/lib/http";

export async function requireSession(): Promise<Session> {
  const session = await getSession();

  if (!session?.user?.id || !session.user.businessId) {
    throw new HttpError(401, "Authentication required");
  }

  return session;
}

export async function requireRole(
  roles: UserRole | UserRole[],
): Promise<Session> {
  const session = await requireSession();
  const allowed = Array.isArray(roles) ? roles : [roles];

  if (!allowed.includes(session.user.role)) {
    throw new HttpError(403, "You do not have permission to do that");
  }

  return session;
}

/**
 * Tenant isolation guard. Pass a businessId from a request only when one is
 * supplied; a mismatch is always forbidden rather than silently coerced.
 */
export function scopeToBusiness(
  session: Session,
  requestedBusinessId?: string | null,
): string {
  const businessId = session.user.businessId;

  if (requestedBusinessId && requestedBusinessId !== businessId) {
    throw new HttpError(403, "Cross-business access is not allowed");
  }

  return businessId;
}
