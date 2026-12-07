import Link from "next/link";
import { redirect } from "next/navigation";

import {
  AITestConsole,
  type TestProviderOption,
} from "@/components/ai/ai-test-console";
import { buttonVariants } from "@/components/ui/button";
import { getSession } from "@/lib/auth";
import { getAISettings } from "@/modules/ai/ai.settings.service";
import type { AISettingsView } from "@/modules/ai/ai.settings.types";

export const instant = false;

export default async function AITestPage() {
  const session = await getSession();
  if (!session?.user?.businessId) {
    redirect("/login");
  }
  if (session.user.role !== "ADMIN") {
    redirect("/dashboard");
  }

  const settings = (await getAISettings(
    session.user.businessId,
  )) as unknown as AISettingsView;

  const providers: TestProviderOption[] = settings.providers.map((provider) => ({
    id: provider.id,
    name: provider.name,
    type: provider.type,
    model: provider.model,
    configured: provider.type === "OLLAMA" || provider.hasApiKey,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">AI test console</h1>
          <p className="text-sm text-muted-foreground">
            Talk to the real pipeline as a test customer. Nothing here touches a
            connected channel or the workspace&apos;s real inbox.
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
            href="/settings/ai"
            className={buttonVariants({ variant: "outline" })}
          >
            AI engine settings
          </Link>
        </div>
      </div>

      <AITestConsole
        providers={providers}
        primaryProviderId={settings.config.providerId}
        enabled={settings.config.isEnabled}
      />
    </div>
  );
}
