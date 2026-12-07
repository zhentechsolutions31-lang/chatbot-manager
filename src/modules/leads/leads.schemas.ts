import {
  ChannelType,
  LeadCategory,
  LeadPriority,
  LeadStatus,
} from "@prisma/client";
import { z } from "zod";

import { optionalNumber } from "@/lib/route";

const money = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, "Use a positive amount with at most 2 decimals")
  .optional();

const leadFields = {
  contactId: z.string().trim().min(1).nullish(),
  conversationId: z.string().trim().min(1).nullish(),
  name: z.string().trim().min(1).max(120).optional(),
  email: z.union([z.string().email(), z.literal("")]).optional(),
  phone: z.string().trim().max(40).optional(),
  category: z.nativeEnum(LeadCategory).optional(),
  status: z.nativeEnum(LeadStatus).optional(),
  priority: z.nativeEnum(LeadPriority).optional(),
  projectType: z.string().trim().max(160).optional(),
  description: z.string().trim().max(4000).optional(),
  budget: money,
  budgetCurrency: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}$/, "Use a 3-letter ISO currency code")
    .optional(),
  expectedDeliveryDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional(),
  sourceChannel: z.nativeEnum(ChannelType).optional(),
  assignedAgentId: z.string().trim().min(1).nullish(),
};

export const createLeadSchema = z
  .object(leadFields)
  .refine(
    (value) => Boolean(value.contactId || value.email || value.phone),
    {
      message: "Provide a contact link, email or phone",
      path: ["contactId"],
    },
  );

export const updateLeadSchema = z
  .object(leadFields)
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export const leadListQuerySchema = z.object({
  category: z.nativeEnum(LeadCategory).optional(),
  status: z.nativeEnum(LeadStatus).optional(),
  channel: z.nativeEnum(ChannelType).optional(),
  assignedTo: z.string().trim().min(1).optional(),
  dateFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional(),
  dateTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional(),
  search: z.string().trim().max(120).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.preprocess(
    optionalNumber,
    z.number().int().min(1).max(100).default(25),
  ),
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;
export type LeadListQuery = z.infer<typeof leadListQuerySchema>;
