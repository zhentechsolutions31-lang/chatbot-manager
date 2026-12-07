import { redirect } from "next/navigation";

import { TelegramSettingsCard } from "@/components/settings/telegram-settings-card";
import { getSession } from "@/lib/auth";
import { telegramSettingsResponse } from "@/modules/telegram/telegram.view";

export const instant = false;

export default async function IntegrationsPage() {
  const session = await getSession();
  if (!session?.user?.businessId) {
    redirect("/login");
  }
  if (session.user.role !== "ADMIN") {
    redirect("/settings");
  }

  const telegram = await telegramSettingsResponse(session.user.businessId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Integrations</h1>
        <p className="text-sm text-muted-foreground">
          Connect customer channels. Telegram is live in Phase 4; other channels
          remain placeholders until their phases.
        </p>
      </div>

      <TelegramSettingsCard initial={telegram} />

      <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        Facebook Messenger, WhatsApp, and the website widget are planned for later
        phases. Their channel rows exist in the database, but no live adapters are
        enabled yet.
      </div>
    </div>
  );
}
