import { redirect } from "next/navigation";

import { LeadsClient } from "@/components/leads/leads-client";
import { getSession } from "@/lib/auth";
import { LEAD_STATUSES } from "@/lib/options";

export const instant = false;

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const session = await getSession();
  if (!session?.user?.id || !session.user.businessId) {
    redirect("/login");
  }
  const params = await searchParams;
  const requested = Array.isArray(params.status) ? params.status[0] : params.status;

  return (
    <LeadsClient
      isAdmin={session.user.role === "ADMIN"}
      userId={session.user.id}
      initialStatus={
        LEAD_STATUSES.find((item) => item === requested)
      }
    />
  );
}
