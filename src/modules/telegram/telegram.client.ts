import { Telegram } from "telegraf";

type CachedClient = {
  token: string;
  client: Telegram;
};

const clients = new Map<string, CachedClient>();

/**
 * One Telegraf API client per channel, rebuilt when the stored token changes.
 * Webhooks only — no bot.launch()/long polling anywhere in this project.
 */
export function telegramClient(config: {
  channelId: string;
  botToken: string;
}): Telegram {
  const cached = clients.get(config.channelId);
  if (cached && cached.token === config.botToken) {
    return cached.client;
  }

  const client = new Telegram(config.botToken);
  clients.set(config.channelId, { token: config.botToken, client });
  return client;
}

export function forgetTelegramClient(channelId: string) {
  clients.delete(channelId);
}

export function telegramErrorText(error: unknown): string {
  if (error && typeof error === "object") {
    const response = (error as { response?: { error_code?: number; description?: string } })
      .response;
    if (response?.description) {
      return `${response.error_code ? `${response.error_code}: ` : ""}${response.description}`;
    }
  }
  return error instanceof Error ? error.message : "Telegram request failed";
}

/**
 * Telegram rejects a whole message if it exceeds 4096 characters, so split at
 * paragraph/line/word boundaries while keeping every chunk below that hard cap.
 */
export function splitTelegramText(text: string, limit = 4000): string[] {
  const normalized = (text ?? "").replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [];
  }
  if (normalized.length <= limit) {
    return [normalized];
  }

  const chunks: string[] = [];
  let remaining = normalized;

  while (remaining.length > limit) {
    const window = remaining.slice(0, limit);
    const breakpoints = [
      window.lastIndexOf("\n\n"),
      window.lastIndexOf("\n"),
      window.lastIndexOf(". "),
      window.lastIndexOf(" "),
    ].filter((index) => index > limit * 0.4);

    const cut = breakpoints.length ? Math.max(...breakpoints) : limit;
    const chunk = remaining.slice(0, cut).trim();
    if (chunk) {
      chunks.push(chunk);
    }
    remaining = remaining.slice(cut).trim();
  }

  if (remaining) {
    chunks.push(remaining);
  }
  return chunks;
}

export async function sendTelegramText(
  config: { channelId: string; botToken: string },
  chatId: string,
  text: string,
): Promise<string[]> {
  const chunks = splitTelegramText(text);
  if (!chunks.length) {
    throw new Error("Cannot send an empty Telegram message");
  }

  const client = telegramClient(config);
  const ids: string[] = [];
  for (const chunk of chunks) {
    const sent = await client.sendMessage(chatId, chunk);
    ids.push(String(sent.message_id));
  }
  return ids;
}

export async function sendTelegramTyping(
  config: { channelId: string; botToken: string },
  chatId: string,
) {
  try {
    const client = telegramClient(config);
    await client.sendChatAction(chatId, "typing");
  } catch (error) {
    // Typing is cosmetic; never let it fail the actual reply path.
    console.warn("Telegram typing indicator failed", telegramErrorText(error));
  }
}
