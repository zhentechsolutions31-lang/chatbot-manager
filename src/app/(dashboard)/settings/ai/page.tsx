import Link from "next/link";
import { redirect } from "next/navigation";

import { AISettingsForm } from "@/components/settings/ai-settings-form";
import { buttonVariants } from "@/components/ui/button";
import { getSession } from "@/lib/auth";
import { getAISettings } from "@/modules/ai/ai.settings.service";
import type { AISettingsView } from "@/modules/ai/ai.settings.types";

export const instant = false;

export default async function AISettingsPage() {
  const session = await getSession();
  if (!session?.user?.businessId) {
    redirect("/login");
  }
  if (session.user.role !== "ADMIN") {
    redirect("/settings");
  }

  const settings = (await getAISettings(
    session.user.businessId,
  )) as unknown as AISettingsView;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">AI engine</h1>
          <p className="text-sm text-muted-foreground">
            Providers, models, grounding and conversational behaviour for this
            workspace.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/knowledge-base"
            className={buttonVariants({ variant: "outline" })}
          >
            Knowledge base
          </Link>
          <Link
            href="/integrations/ai-test"
            className={buttonVariants({ variant: "outline" })}
          >
            AI test console
          </Link>
        </div>
      </div>

      <AISettingsForm initial={settings} />
    </div>
  );
}
