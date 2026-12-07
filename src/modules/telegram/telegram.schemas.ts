import { z } from "zod";

/** BotFather tokens look like `123456789:AA...`; validate shape, not the secret. */
const botTokenSchema = z
  .string()
  .trim()
  .min(20, "Paste the full bot token from BotFather")
  .max(200)
  .regex(/^\d+:[A-Za-z0-9_-]+$/, "That does not look like a Telegram bot token");

export const connectTelegramSchema = z.object({
  botToken: botTokenSchema,
});

export const patchTelegramSchema = z
  .object({
    botToken: botTokenSchema.optional(),
    adminChatIds: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  })
  .refine((value) => value.botToken !== undefined || value.adminChatIds !== undefined, {
    message: "Provide a bot token or admin chat IDs",
  });

export const removeAdminChatSchema = z.object({
  chatId: z.string().trim().min(1).max(64),
});
