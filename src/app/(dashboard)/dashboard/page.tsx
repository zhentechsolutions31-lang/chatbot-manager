import { connection } from "next/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity, MessageSquareText, UserRoundPlus, Users } from "lucide-react";

import { DevSampleButton } from "@/components/dashboard/dev-sample-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getSession } from "@/lib/auth";
import { env } from "@/lib/env";
import { scopeToBusiness } from "@/lib/rbac";
import { getOverview } from "@/modules/conversations/conversations.service";
import { label } from "@/lib/options";

export const instant = false;

export default async function OverviewPage() {
  await connection();
  const session = await getSession();
  if (!session?.user?.id || !session.user.businessId) {
    redirect("/login");
  }
  const businessId = scopeToBusiness(session);
  const overview = await getOverview(businessId);

  const cards = [
    {
      title: "Conversations",
      description: "All threads in this workspace",
      icon: MessageSquareText,
      value: overview.totalConversations,
      href: "/inbox",
    },
    {
      title: "Contacts",
      description: "Customer profiles",
      icon: Users,
      value: overview.totalContacts,
      href: "/contacts",
    },
    {
      title: "New leads",
      description: "Awaiting first follow-up",
      icon: UserRoundPlus,
      value: overview.newLeads,
      href: "/leads?status=NEW",
    },
    {
      title: "Active conversations",
      description: "Open or pending",
      icon: Activity,
      value: overview.activeConversations,
      href: "/inbox",
    },
    {
      title: "Unanswered",
      description: "Last message is inbound",
      icon: MessageSquareText,
      value: overview.unanswered,
      href: "/inbox?unanswered=true",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <p className="text-sm text-muted-foreground">
            Live counts from your workspace. Charts arrive with analytics.
          </p>
        </div>
        {env.NODE_ENV !== "production" && session.user.role === "ADMIN" ? (
          <DevSampleButton />
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {cards.map(({ title, description, icon: Icon, value, href }) => (
          <Card key={title}>
            <CardHeader className="pb-2">
              <div className="mb-2 flex size-9 items-center justify-center rounded-lg bg-muted">
                <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
              </div>
              <CardTitle className="text-sm font-medium">{title}</CardTitle>
              <CardDescription className="text-xs">{description}</CardDescription>
            </CardHeader>
            <CardContent>
              <Link className="text-2xl font-semibold hover:underline" href={href}>
                {value}
              </Link>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Conversations by channel</CardTitle>
          <CardDescription>Lifetime threads grouped by their channel.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          {Object.entries(overview.byChannel).length ? (
            Object.entries(overview.byChannel).map(([channel, count]) => (
              <Link
                key={channel}
                href={`/inbox?channel=${channel}`}
                className="rounded-lg border px-3 py-2 text-sm hover:bg-muted"
              >
                <span className="font-medium">{label(channel)}</span>
                <span className="ml-2 text-muted-foreground">{count}</span>
              </Link>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">No conversations yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
