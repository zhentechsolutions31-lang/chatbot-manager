import { redirect } from "next/navigation";

import { InboxClient } from "@/components/inbox/inbox-client";
import { getSession } from "@/lib/auth";

export const instant = false;

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSession();
  if (!session?.user?.id || !session.user.businessId) {
    redirect("/login");
  }
  const { id } = await params;

  return <InboxClient userId={session.user.id} initialConversationId={id} />;
}
