import {
  ChannelStatus,
  ChannelType,
  Prisma,
  type Channel,
  type ChannelConfiguration,
} from "@prisma/client";
import { randomBytes } from "node:crypto";

import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { HttpError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import {
  forgetTelegramClient,
  telegramClient,
  telegramErrorText,
} from "@/modules/telegram/telegram.client";

type ChannelWithConfig = Channel & {
  configuration: ChannelConfiguration | null;
};

export type TelegramConfig = {
  businessId: string;
  channelId: string;
  botToken: string;
  webhookSecret: string;
  botUsername: string | null;
  botId: string | null;
  webhookUrl: string | null;
  adminChatIds: string[];
};

export type TelegramSettingsView = {
  channelId: string;
  status: ChannelStatus;
  isActive: boolean;
  botUsername: string | null;
  botId: string | null;
  externalId: string | null;
  webhookUrl: string | null;
  hasToken: boolean;
  adminChatIds: string[];
  lastError: string | null;
  updatedAt: string | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function settingsOf(row: ChannelConfiguration | null) {
  return asRecord(row?.settings);
}

function credentialsOf(row: ChannelConfiguration | null) {
  return asRecord(row?.credentials);
}

function stringSetting(settings: Record<string, unknown>, key: string) {
  const value = settings[key];
  return typeof value === "string" ? value : null;
}

function chatIdsSetting(settings: Record<string, unknown>) {
  const value = settings.adminChatIds;
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export function telegramWebhookBaseUrl() {
  const raw =
    process.env.TELEGRAM_WEBHOOK_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    process.env.NEXTAUTH_URL ||
    "";
  return raw.replace(/\/+$/, "");
}

export function telegramWebhookUrl(businessId: string) {
  const base = telegramWebhookBaseUrl();
  return `${base}/api/webhooks/telegram/${businessId}`;
}

function newWebhookSecret() {
  return randomBytes(32).toString("hex");
}

export async function getTelegramChannel(
  businessId: string,
  create = false,
): Promise<ChannelWithConfig | null> {
  const existing = await prisma.channel.findFirst({
    where: { businessId, type: ChannelType.TELEGRAM },
    include: { configuration: true },
    orderBy: { createdAt: "asc" },
  });
  if (existing || !create) {
    return existing;
  }

  return prisma.channel.create({
    data: {
      businessId,
      type: ChannelType.TELEGRAM,
      name: "Telegram",
      status: ChannelStatus.INACTIVE,
      isActive: true,
    },
    include: { configuration: true },
  });
}

export async function getTelegramConfig(
  businessId: string,
): Promise<TelegramConfig | null> {
  const channel = await getTelegramChannel(businessId);
  if (!channel?.configuration) {
    return null;
  }

  const credentials = credentialsOf(channel.configuration);
  const settings = settingsOf(channel.configuration);
  const botToken = decryptSecret(credentials.botToken);
  const webhookSecret = decryptSecret(credentials.webhookSecret);
  if (!botToken || !webhookSecret) {
    return null;
  }

  return {
    businessId,
    channelId: channel.id,
    botToken,
    webhookSecret,
    botUsername: stringSetting(settings, "botUsername"),
    botId: stringSetting(settings, "botId"),
    webhookUrl: channel.configuration.webhookUrl,
    adminChatIds: chatIdsSetting(settings),
  };
}

export async function getTelegramSettings(
  businessId: string,
): Promise<TelegramSettingsView | null> {
  const channel = await getTelegramChannel(businessId);
  if (!channel) {
    return null;
  }

  const credentials = credentialsOf(channel.configuration);
  const settings = settingsOf(channel.configuration);

  return {
    channelId: channel.id,
    status: channel.status,
    isActive: channel.isActive,
    botUsername: stringSetting(settings, "botUsername"),
    botId: stringSetting(settings, "botId"),
    externalId: channel.externalId,
    webhookUrl: channel.configuration?.webhookUrl ?? null,
    hasToken: Boolean(decryptSecret(credentials.botToken)),
    adminChatIds: chatIdsSetting(settings),
    lastError: channel.lastError,
    updatedAt: channel.configuration?.updatedAt.toISOString() ?? null,
  };
}

type SaveTelegramConfigInput = {
  businessId: string;
  actorId: string;
  botToken?: string;
  webhookSecret?: string;
  botUsername?: string | null;
  botId?: string | null;
  webhookUrl?: string | null;
  adminChatIds?: string[];
  adminLinkCode?: string | null;
  adminLinkCodeExpiresAt?: string | null;
};

export async function saveTelegramConfig(input: SaveTelegramConfigInput) {
  const channel = await getTelegramChannel(input.businessId, true);
  if (!channel) {
    throw new HttpError(500, "Could not create the Telegram channel");
  }

  const currentCredentials = credentialsOf(channel.configuration);
  const currentSettings = settingsOf(channel.configuration);

  const credentials: Record<string, Prisma.InputJsonValue> = {
    ...(currentCredentials.botToken
      ? { botToken: currentCredentials.botToken as Prisma.InputJsonValue }
      : {}),
    ...(currentCredentials.webhookSecret
      ? { webhookSecret: currentCredentials.webhookSecret as Prisma.InputJsonValue }
      : {}),
    ...(input.botToken
      ? { botToken: encryptSecret(input.botToken) as unknown as Prisma.InputJsonValue }
      : {}),
    ...(input.webhookSecret
      ? {
          webhookSecret: encryptSecret(
            input.webhookSecret,
          ) as unknown as Prisma.InputJsonValue,
        }
      : {}),
  };

  const settings: Record<string, Prisma.InputJsonValue> = {
    ...(currentSettings.botUsername ? { botUsername: String(currentSettings.botUsername) } : {}),
    ...(currentSettings.botId ? { botId: String(currentSettings.botId) } : {}),
    ...(Array.isArray(currentSettings.adminChatIds)
      ? { adminChatIds: currentSettings.adminChatIds as Prisma.InputJsonValue }
      : {}),
    ...(input.botUsername !== undefined
      ? { botUsername: input.botUsername ?? "" }
      : {}),
    ...(input.botId !== undefined ? { botId: input.botId ?? "" } : {}),
    ...(input.adminChatIds !== undefined
      ? { adminChatIds: input.adminChatIds }
      : {}),
    ...(input.adminLinkCode !== undefined
      ? { adminLinkCode: input.adminLinkCode ?? "" }
      : {}),
    ...(input.adminLinkCodeExpiresAt !== undefined
      ? { adminLinkCodeExpiresAt: input.adminLinkCodeExpiresAt ?? "" }
      : {}),
  };

  await prisma.channelConfiguration.upsert({
    where: { channelId: channel.id },
    create: {
      businessId: input.businessId,
      channelId: channel.id,
      credentials: credentials as Prisma.InputJsonValue,
      settings: settings as Prisma.InputJsonValue,
      webhookUrl: input.webhookUrl ?? null,
      updatedById: input.actorId,
    },
    update: {
      credentials: credentials as Prisma.InputJsonValue,
      settings: settings as Prisma.InputJsonValue,
      webhookUrl: input.webhookUrl ?? undefined,
      updatedById: input.actorId,
    },
  });

  forgetTelegramClient(channel.id);
  return getTelegramSettings(input.businessId);
}

async function markChannel(
  businessId: string,
  data: {
    status: ChannelStatus;
    externalId?: string | null;
    lastError?: string | null;
  },
) {
  const channel = await getTelegramChannel(businessId);
  if (!channel) {
    return;
  }
  await prisma.channel.update({
    where: { id: channel.id },
    data: {
      status: data.status,
      ...(data.externalId !== undefined ? { externalId: data.externalId } : {}),
      lastError: data.lastError ?? null,
    },
  });
}

async function registerWebhook(
  config: TelegramConfig,
): Promise<{ webhookUrl: string }> {
  const url = telegramWebhookUrl(config.businessId);
  if (!/^https:\/\//i.test(url)) {
    throw new HttpError(
      400,
      `Telegram requires a public HTTPS webhook URL. Set TELEGRAM_WEBHOOK_BASE_URL to your tunnel (current: ${url}).`,
    );
  }

  const client = telegramClient({
    channelId: config.channelId,
    botToken: config.botToken,
  });
  await client.setWebhook(url, {
    secret_token: config.webhookSecret,
    allowed_updates: ["message", "edited_message"],
    drop_pending_updates: true,
  });
  return { webhookUrl: url };
}

export async function connectTelegram(
  businessId: string,
  botToken: string,
  actorId: string,
) {
  const trimmed = botToken.trim();
  if (!trimmed) {
    throw new HttpError(400, "Bot token is required");
  }

  const channel = await getTelegramChannel(businessId, true);
  if (!channel) {
    throw new HttpError(500, "Could not create the Telegram channel");
  }

  const currentCredentials = credentialsOf(channel.configuration);
  const webhookSecret =
    decryptSecret(currentCredentials.webhookSecret) ?? newWebhookSecret();

  const config: TelegramConfig = {
    businessId,
    channelId: channel.id,
    botToken: trimmed,
    webhookSecret,
    botUsername: null,
    botId: null,
    webhookUrl: null,
    adminChatIds: chatIdsSetting(settingsOf(channel.configuration)),
  };

  try {
    const client = telegramClient({
      channelId: channel.id,
      botToken: trimmed,
    });
    const me = await client.getMe();
    config.botUsername = me.username ?? null;
    config.botId = String(me.id);

    const { webhookUrl } = await registerWebhook(config);
    config.webhookUrl = webhookUrl;

    const view = await saveTelegramConfig({
      businessId,
      actorId,
      botToken: trimmed,
      webhookSecret,
      botUsername: me.username ?? null,
      botId: String(me.id),
      webhookUrl,
    });
    await markChannel(businessId, {
      status: ChannelStatus.CONNECTED,
      externalId: String(me.id),
      lastError: null,
    });
    return {
      ...view,
      status: ChannelStatus.CONNECTED,
      botUsername: me.username ?? null,
      botId: String(me.id),
      webhookUrl,
    };
  } catch (error) {
    const detail = telegramErrorText(error);
    await saveTelegramConfig({
      businessId,
      actorId,
      botToken: trimmed,
      webhookSecret,
      webhookUrl: config.webhookUrl,
    });
    await markChannel(businessId, {
      status: ChannelStatus.ERROR,
      externalId: null,
      lastError: detail,
    });
    throw new HttpError(400, `Telegram connection failed: ${detail}`);
  }
}

export async function reRegisterTelegramWebhook(
  businessId: string,
  actorId: string,
) {
  const config = await getTelegramConfig(businessId);
  if (!config) {
    throw new HttpError(400, "Telegram is not configured");
  }
  try {
    const { webhookUrl } = await registerWebhook(config);
    const view = await saveTelegramConfig({
      businessId,
      actorId,
      webhookUrl,
    });
    await markChannel(businessId, {
      status: ChannelStatus.CONNECTED,
      externalId: config.botId,
      lastError: null,
    });
    return { ...view, status: ChannelStatus.CONNECTED, webhookUrl };
  } catch (error) {
    const detail = telegramErrorText(error);
    await markChannel(businessId, {
      status: ChannelStatus.ERROR,
      lastError: detail,
    });
    throw new HttpError(400, `Webhook registration failed: ${detail}`);
  }
}

export async function testTelegramConnection(businessId: string) {
  const config = await getTelegramConfig(businessId);
  if (!config) {
    throw new HttpError(400, "Save a bot token first");
  }
  try {
    const client = telegramClient(config);
    const me = await client.getMe();
    return {
      ok: true,
      botUsername: me.username ?? null,
      botId: String(me.id),
      name: me.first_name,
    };
  } catch (error) {
    return {
      ok: false,
      botUsername: null,
      botId: null,
      error: telegramErrorText(error),
    };
  }
}

export async function disconnectTelegram(businessId: string) {
  const config = await getTelegramConfig(businessId);
  if (config) {
    try {
      const client = telegramClient(config);
      await client.deleteWebhook({ drop_pending_updates: true });
    } catch (error) {
      console.warn("Telegram deleteWebhook failed", telegramErrorText(error));
    }
  }

  const channel = await getTelegramChannel(businessId);
  if (!channel) {
    return;
  }
  await prisma.channelConfiguration.deleteMany({ where: { channelId: channel.id } });
  await prisma.channel.update({
    where: { id: channel.id },
    data: {
      status: ChannelStatus.INACTIVE,
      externalId: null,
      lastError: null,
      isActive: true,
    },
  });
  forgetTelegramClient(channel.id);
}

function randomLinkCode() {
  return randomBytes(4).toString("hex").toUpperCase();
}

export async function generateTelegramAdminLinkCode(
  businessId: string,
  actorId: string,
) {
  const config = await getTelegramConfig(businessId);
  if (!config) {
    throw new HttpError(400, "Connect the Telegram bot before linking an admin");
  }
  const code = randomLinkCode();
  const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
  await saveTelegramConfig({
    businessId,
    actorId,
    adminLinkCode: code,
    adminLinkCodeExpiresAt: expiresAt,
  });
  return { code, expiresAt, botUsername: config.botUsername };
}

export async function consumeTelegramAdminLinkCode(
  businessId: string,
  code: string,
  chatId: string,
) {
  const channel = await getTelegramChannel(businessId);
  if (!channel?.configuration) {
    return false;
  }
  const settings = settingsOf(channel.configuration);
  const expected = stringSetting(settings, "adminLinkCode");
  const expiresAt = stringSetting(settings, "adminLinkCodeExpiresAt");
  if (!expected || expected.toUpperCase() !== code.trim().toUpperCase()) {
    return false;
  }
  if (!expiresAt || new Date(expiresAt).getTime() < Date.now()) {
    return false;
  }

  const chatIds = new Set(chatIdsSetting(settings));
  chatIds.add(chatId);

  await saveTelegramConfig({
    businessId,
    actorId: "system",
    adminChatIds: [...chatIds],
    adminLinkCode: null,
    adminLinkCodeExpiresAt: null,
  });
  return true;
}

export async function removeTelegramAdminChat(
  businessId: string,
  chatId: string,
  actorId: string,
) {
  const channel = await getTelegramChannel(businessId);
  if (!channel?.configuration) {
    return;
  }
  const chatIds = chatIdsSetting(settingsOf(channel.configuration)).filter(
    (id) => id !== chatId,
  );
  await saveTelegramConfig({ businessId, actorId, adminChatIds: chatIds });
}
