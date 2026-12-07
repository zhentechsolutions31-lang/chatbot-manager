import Link from "next/link";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { SettingsForm } from "@/components/settings/settings-form";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const instant = false;

export default async function SettingsPage() {
  const session = await getSession();

  if (!session?.user?.businessId) {
    return null;
  }

  const business = await prisma.business.findUnique({
    where: { id: session.user.businessId },
    select: {
      name: true,
      logoUrl: true,
      description: true,
      website: true,
      email: true,
      phone: true,
      timezone: true,
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="text-sm text-muted-foreground">
            General business details used across the dashboard and widget.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/settings/ai"
            className={buttonVariants({ variant: "outline" })}
          >
            AI engine
          </Link>
          <Link
            href="/integrations/ai-test"
            className={buttonVariants({ variant: "outline" })}
          >
            AI test console
          </Link>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Business profile</CardTitle>
          <CardDescription>
            Changes are saved to this workspace only.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {business ? (
            <SettingsForm initial={business} />
          ) : (
            <p className="text-sm text-destructive">Business record not found.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
