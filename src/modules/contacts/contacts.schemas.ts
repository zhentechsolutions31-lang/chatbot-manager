import { ChannelType } from "@prisma/client";
import { z } from "zod";

import { optionalBoolean, optionalNumber } from "@/lib/route";

const channelSchema = z.nativeEnum(ChannelType);

const optionalUrl = z
  .string()
  .trim()
  .refine((value) => value === "" || /^https?:\/\//i.test(value), {
    message: "Enter a valid http(s) URL",
  })
  .optional();

const identitySchema = z.object({
  channel: channelSchema,
  externalId: z.string().trim().min(1).max(190),
  username: z.string().trim().max(120).nullish(),
});

export const createContactSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.union([z.string().email(), z.literal("")]).optional(),
  phone: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(4000).optional(),
  avatarUrl: optionalUrl,
  language: z.string().trim().max(16).optional(),
  identities: z.array(identitySchema).max(10).optional(),
});

export const updateContactSchema = createContactSchema
  .omit({ identities: true })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export const contactListQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  channel: channelSchema.optional(),
  hasLead: z.preprocess(optionalBoolean, z.boolean().optional()),
  cursor: z.string().min(1).optional(),
  limit: z.preprocess(
    optionalNumber,
    z.number().int().min(1).max(100).default(25),
  ),
});

export const mergeContactsSchema = z
  .object({
    primaryId: z.string().min(1),
    duplicateId: z.string().min(1),
  })
  .refine((value) => value.primaryId !== value.duplicateId, {
    message: "Choose two different contacts",
    path: ["duplicateId"],
  });

export type CreateContactInput = z.infer<typeof createContactSchema>;
export type UpdateContactInput = z.infer<typeof updateContactSchema>;
export type ContactListQuery = z.infer<typeof contactListQuerySchema>;
