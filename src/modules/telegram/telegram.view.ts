import {
  getTelegramSettings,
  telegramWebhookUrl,
  type TelegramSettingsView,
} from "@/modules/telegram/telegram.config";

export type TelegramSettingsResponse = (TelegramSettingsView & {
  webhookTarget: string;
  publicUrlReady: boolean;
  botLink: string | null;
}) | null;

/** Adds the computed webhook target + whether it is public HTTPS for the UI. */
export async function telegramSettingsResponse(
  businessId: string,
): Promise<TelegramSettingsResponse> {
  const settings = await getTelegramSettings(businessId);
  const webhookTarget = telegramWebhookUrl(businessId);
  if (!settings) {
    return null;
  }
  return {
    ...settings,
    webhookTarget,
    publicUrlReady: /^https:\/\//i.test(webhookTarget),
    botLink: settings.botUsername ? `https://t.me/${settings.botUsername}` : null,
  };
}
