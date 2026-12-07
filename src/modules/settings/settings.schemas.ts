import { z } from "zod";

const optionalUrl = z
  .string()
  .trim()
  .refine((value) => value === "" || /^https?:\/\//i.test(value), {
    message: "Enter a valid http(s) URL",
  });

const optionalEmail = z
  .string()
  .trim()
  .refine((value) => value === "" || z.string().email().safeParse(value).success, {
    message: "Enter a valid email address",
  });

export const settingsSchema = z.object({
  name: z.string().trim().min(1, "Business name is required").max(120),
  logoUrl: optionalUrl,
  description: z.string().trim().max(2000).optional(),
  website: optionalUrl,
  email: optionalEmail,
  phone: z.string().trim().max(40).optional(),
  timezone: z.string().trim().min(1, "Timezone is required").max(80),
});

export type SettingsInput = z.infer<typeof settingsSchema>;

export function normalizeSettings(input: SettingsInput) {
  return {
    name: input.name,
    logoUrl: input.logoUrl || null,
    description: input.description || null,
    website: input.website || null,
    email: input.email || null,
    phone: input.phone || null,
    timezone: input.timezone,
  };
}
