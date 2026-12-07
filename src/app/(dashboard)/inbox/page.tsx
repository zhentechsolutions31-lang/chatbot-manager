import { redirect } from "next/navigation";

import { InboxClient } from "@/components/inbox/inbox-client";
import { getSession } from "@/lib/auth";
import {
  CHANNELS,
  CONVERSATION_STATUSES,
  type Channel,
  type ConversationStatus,
} from "@/lib/options";

export const instant = false;

type Filters = {
  channel?: string | string[];
  status?: string | string[];
  unanswered?: string | string[];
};

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<Filters>;
}) {
  const session = await getSession();
  if (!session?.user?.id || !session.user.businessId) {
    redirect("/login");
  }
  const params = await searchParams;
  const channel = Array.isArray(params.channel) ? params.channel[0] : params.channel;
  const status = Array.isArray(params.status) ? params.status[0] : params.status;
  const unanswered = Array.isArray(params.unanswered)
    ? params.unanswered[0]
    : params.unanswered;

  return (
    <InboxClient
      userId={session.user.id}
      initialFilters={{
        channel: CHANNELS.includes(channel as Channel) ? (channel as Channel) : undefined,
        status: CONVERSATION_STATUSES.includes(status as ConversationStatus)
          ? (status as ConversationStatus)
          : undefined,
        unanswered: unanswered === "true",
      }}
    />
  );
}
