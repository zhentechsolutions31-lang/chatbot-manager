import {
  LeadCategory,
  LeadStatus,
  Prisma,
  type ChannelType,
} from "@prisma/client";
import { z } from "zod";

import { prisma } from "@/lib/prisma";
import type { AIChatMessage } from "@/modules/ai/ai.types";
import { chatWithFallback } from "@/modules/ai/chat";
import type { AIContext } from "@/modules/ai/ai.factory";
import { parseJsonObject, truncate } from "@/modules/ai/json";
import { LEAD_EXTRACTION_SYSTEM_PROMPT } from "@/modules/ai/prompts";
import { INTENT_VALUES } from "@/modules/ai/intent.service";
import {
  hasContactMethod,
  hasProjectDetail,
  isQualified,
  type QualificationFacts,
} from "@/modules/leads/qualification";
import { notifyAdmins } from "@/modules/notifications/notifications.service";

export const leadExtractionSchema = z.object({
  contactName: z.string().max(120).nullish(),
  email: z.string().max(190).nullish(),
  phone: z.string().max(40).nullish(),
  businessName: z.string().max(160).nullish(),
  website: z.string().max(300).nullish(),
  serviceCategory: z.nativeEnum(LeadCategory).catch(LeadCategory.OTHER),
  projectType: z.string().max(160).nullish(),
  projectDescription: z.string().max(2000).nullish(),
  targetLocation: z.string().max(200).nullish(),
  targetKeywords: z.array(z.string().max(100)).max(10).nullish(),
  hasGoogleBusinessProfile: z.boolean().nullish(),
  platforms: z.array(z.string().max(30)).max(5).nullish(),
  budget: z.union([z.string(), z.number()]).nullish(),
  expectedDate: z.string().max(120).nullish(),
  preferredTechnology: z.string().max(100).nullish(),
  notes: z.string().max(500).nullish(),
  intent: z.enum(INTENT_VALUES).catch("OTHER"),
  handoverRequested: z.boolean().catch(false),
  confidence: z.coerce.number().min(0).max(1).catch(0.3),
});

export type LeadExtraction = z.infer<typeof leadExtractionSchema>;

export type ExtractionConversation = {
  id: string;
  businessId: string;
  channelId: string;
  isTest: boolean;
  channelType: ChannelType;
  contact: {
    id: string;
    name: string | null;
    email: string | null;
    phone: string | null;
  };
};

export type ExtractionInput = {
  conversation: ExtractionConversation;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  latestMessage: string;
  currentCategory: LeadCategory | null;
};

/**
 * Safety net for small local models: the prompt asks for these mappings, but a
 * valid JSON response can still leave an explicitly stated category as OTHER.
 * Only text the customer actually wrote is used; nothing is inferred from the
 * knowledge base or the service catalogue.
 */
const CATEGORY_PATTERNS: Array<[LeadCategory, RegExp]> = [
  [LeadCategory.FLUTTER_DEVELOPMENT, /\bflutter\b/i],
  [
    LeadCategory.REACT_NATIVE_DEVELOPMENT,
    /\breact native\b|\bcross[- ]platform (?:mobile )?app\b|\bandroid\b[^.!?]{0,40}\b(?:iphone|ios)\b|\b(?:iphone|ios)\b[^.!?]{0,40}\bandroid\b|\bmobile app\b/i,
  ],
  [
    LeadCategory.MERN_DEVELOPMENT,
    /\bmern\b|\bmongodb\b[^.!?]{0,80}\bexpress\b/i,
  ],
  [
    LeadCategory.REACT_DEVELOPMENT,
    /\breact(?:\.js)?\b[^.!?]{0,40}\bweb app\b|\bnext\.js\b/i,
  ],
  [LeadCategory.PHP_DEVELOPMENT, /\bphp\b|\blaravel\b/i],
  [
    LeadCategory.LOCAL_SEO,
    /\blocal seo\b|\bgoogle business profile\b|\bgoogle maps\b|\bgoogle my business\b/i,
  ],
  [LeadCategory.TECHNICAL_SEO, /\btechnical seo\b|\bcore web vitals\b/i],
  [LeadCategory.ON_PAGE_SEO, /\bon[- ]page seo\b/i],
  [LeadCategory.OFF_PAGE_SEO, /\boff[- ]page seo\b/i],
];

const PROJECT_TYPE_PATTERNS: Array<[string, RegExp]> = [
  [
    "mobile app",
    /\b(?:need|want|looking for|build|develop|create|make|require)\b[^.!?]{0,100}\bmobile app\b/i,
  ],
  [
    "website",
    /\b(?:need|want|looking for|build|develop|create|make|require)\b[^.!?]{0,100}\bwebsite\b/i,
  ],
  [
    "web app",
    /\b(?:need|want|looking for|build|develop|create|make|require)\b[^.!?]{0,100}\bweb app\b/i,
  ],
  [
    "local SEO",
    /\b(?:need|want|looking for|require)\b[^.!?]{0,100}\blocal seo\b/i,
  ],
  [
    "custom software",
    /\b(?:need|want|looking for|build|develop|create|make|require)\b[^.!?]{0,100}\bcustom (?:software|system)\b/i,
  ],
];

function extractionText(input: ExtractionInput) {
  return [
    ...input.history.slice(-4).map((message) => message.content),
    input.latestMessage,
  ]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeExtraction(
  extraction: LeadExtraction,
  input: ExtractionInput,
): LeadExtraction {
  const text = extractionText(input);

  if (extraction.serviceCategory === LeadCategory.OTHER) {
    for (const [category, pattern] of CATEGORY_PATTERNS) {
      if (pattern.test(text)) {
        extraction.serviceCategory = category;
        break;
      }
    }
  }

  if (!extraction.projectType) {
    for (const [projectType, pattern] of PROJECT_TYPE_PATTERNS) {
      const match = text.match(pattern);
      if (match) {
        extraction.projectType = truncate(projectType, 160);
        if (!extraction.projectDescription) {
          extraction.projectDescription = truncate(match[0].trim(), 200);
        }
        break;
      }
    }
  }

  return extraction;
}

class ExtractionParseError extends Error {}

function transcriptOf(input: ExtractionInput) {
  return input.history
    .slice(-10)
    .map(
      (message) =>
        `${message.role === "user" ? "Customer" : "Assistant"}: ${truncate(message.content, 700)}`,
    )
    .join("\n");
}

function buildMessages(input: ExtractionInput, repair?: string): AIChatMessage[] {
  const user = [
    `Established category so far: ${input.currentCategory ?? "none"}`,
    `Conversation:\n${transcriptOf(input) || "(no earlier messages)"}`,
    `Latest customer message:\n"${truncate(input.latestMessage, 3000)}"`,
    repair ?? "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return [
    { role: "system", content: LEAD_EXTRACTION_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}

/**
 * One structured extraction with a single repair retry. Any failure returns
 * null; the reply path must continue even when extraction does not.
 */
export async function extractLead(
  context: AIContext,
  input: ExtractionInput,
): Promise<LeadExtraction | null> {
  try {
    const first = await chatWithFallback(context, buildMessages(input), {
      temperature: 0,
      maxTokens: 700,
      jsonMode: true,
      timeoutMs: 30_000,
    });
    const firstParsed = leadExtractionSchema.safeParse(
      parseJsonObject<unknown>(first.text),
    );
    if (firstParsed.success) {
      return normalizeExtraction(firstParsed.data, input);
    }

    const repair = await chatWithFallback(
      context,
      buildMessages(
        input,
        `Your previous output was not valid JSON for the requested schema. Return ONLY the JSON object now. Previous output:\n${truncate(first.text, 1200)}`,
      ),
      { temperature: 0, maxTokens: 700, jsonMode: true, timeoutMs: 30_000 },
    );
    const repaired = leadExtractionSchema.safeParse(
      parseJsonObject<unknown>(repair.text),
    );
    if (repaired.success) {
      return normalizeExtraction(repaired.data, input);
    }
    throw new ExtractionParseError("Extraction returned invalid JSON twice");
  } catch (error) {
    console.warn("Lead extraction skipped", error);
    return null;
  }
}

const CURRENCY_HINTS: Array<{ pattern: RegExp; currency: string }> = [
  { pattern: /usd|\$/i, currency: "USD" },
  { pattern: /pkr|rs\.?|rupees?/i, currency: "PKR" },
  { pattern: /inr|₹|rupees?/i, currency: "INR" },
  { pattern: /eur|€/i, currency: "EUR" },
  { pattern: /gbp|£/i, currency: "GBP" },
  { pattern: /aed/i, currency: "AED" },
];

function parseBudget(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") {
    return { amount: null as Prisma.Decimal | null, currency: null as string | null };
  }
  const text = String(value);
  const numbers = text.match(/\d[\d,]*(?:\.\d+)?/g);
  const first = numbers?.[0]?.replace(/,/g, "");
  const amount = first ? Number(first) : NaN;
  const currency =
    CURRENCY_HINTS.find((hint) => hint.pattern.test(text))?.currency ?? null;
  return {
    amount: Number.isFinite(amount) ? new Prisma.Decimal(amount) : null,
    currency,
  };
}

function parseDate(value: string | null | undefined) {
  if (!value) {
    return null;
  }
  const candidate = /^\d{4}-\d{2}-\d{2}/.test(value)
    ? new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value)
    : new Date(value);
  return Number.isNaN(candidate.getTime()) ? null : candidate;
}

function factsFrom(extraction: LeadExtraction): QualificationFacts {
  return {
    contactName: extraction.contactName,
    email: extraction.email,
    phone: extraction.phone,
    businessName: extraction.businessName,
    website: extraction.website,
    targetLocation: extraction.targetLocation,
    hasGoogleBusinessProfile: extraction.hasGoogleBusinessProfile,
    projectType: extraction.projectType,
    projectDescription: extraction.projectDescription,
    platforms: extraction.platforms,
    budget: extraction.budget === null || extraction.budget === undefined ? null : String(extraction.budget),
    expectedDate: extraction.expectedDate,
  };
}

function meaningfulCategory(extraction: LeadExtraction) {
  return extraction.serviceCategory !== LeadCategory.OTHER;
}

function hasMeaningfulField(extraction: LeadExtraction) {
  return Boolean(
    extraction.contactName ||
      extraction.email ||
      extraction.phone ||
      extraction.businessName ||
      extraction.website ||
      extraction.projectType ||
      extraction.projectDescription ||
      extraction.targetLocation ||
      extraction.budget ||
      extraction.expectedDate ||
      extraction.targetKeywords?.length ||
      extraction.platforms?.length,
  );
}

function qualificationPatch(
  extraction: LeadExtraction,
): Record<string, Prisma.InputJsonValue> {
  const patch: Record<string, Prisma.InputJsonValue> = {};
  const entries: Array<[string, unknown]> = [
    ["businessName", extraction.businessName],
    ["website", extraction.website],
    ["targetLocation", extraction.targetLocation],
    ["targetKeywords", extraction.targetKeywords],
    ["hasGoogleBusinessProfile", extraction.hasGoogleBusinessProfile],
    ["platforms", extraction.platforms],
    ["preferredTechnology", extraction.preferredTechnology],
    ["expectedDate", extraction.expectedDate],
    ["notes", extraction.notes],
  ];
  for (const [key, value] of entries) {
    if (value !== null && value !== undefined && value !== "") {
      patch[key] = value as Prisma.InputJsonValue;
    }
  }
  return patch;
}

function mergeQualification(
  existing: Prisma.JsonValue | null,
  patch: Record<string, Prisma.InputJsonValue>,
) {
  const current =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? (existing as Record<string, Prisma.JsonValue>)
      : {};
  const merged: Record<string, Prisma.InputJsonValue> = {};
  for (const [key, value] of Object.entries(current)) {
    merged[key] = value as Prisma.InputJsonValue;
  }
  for (const [key, value] of Object.entries(patch)) {
    if (
      merged[key] === null ||
      merged[key] === undefined ||
      merged[key] === ""
    ) {
      merged[key] = value;
    }
  }
  return merged as Prisma.InputJsonObject;
}

export type LeadApplyResult = {
  extraction: LeadExtraction;
  leadId: string | null;
  created: boolean;
  qualified: boolean;
  status: LeadStatus | null;
};

/**
 * Applies a validated extraction. Empty fields are filled; non-empty fields —
 * including agent edits — are never overwritten.
 */
export async function applyLeadExtraction(
  input: ExtractionInput,
  extraction: LeadExtraction,
): Promise<LeadApplyResult> {
  const conversation = input.conversation;
  const fakes = factsFrom(extraction);
  const contact = conversation.contact;

  // Only fill missing contact fields.
  if (
    (extraction.contactName && !contact.name) ||
    (extraction.email && !contact.email) ||
    (extraction.phone && !contact.phone)
  ) {
    await prisma.contact.update({
      where: { id: contact.id },
      data: {
        ...(extraction.contactName && !contact.name
          ? { name: extraction.contactName }
          : {}),
        ...(extraction.email && !contact.email
          ? { email: extraction.email }
          : {}),
        ...(extraction.phone && !contact.phone
          ? { phone: extraction.phone }
          : {}),
      },
    });
  }

  if (!meaningfulCategory(extraction) || !hasMeaningfulField(extraction)) {
    return {
      extraction,
      leadId: null,
      created: false,
      qualified: false,
      status: null,
    };
  }

  const qualified = isQualified(extraction.serviceCategory, {
    ...fakes,
    email: extraction.email ?? contact.email,
    phone: extraction.phone ?? contact.phone,
  });

  const openLead = await prisma.lead.findFirst({
    where: {
      businessId: conversation.businessId,
      contactId: contact.id,
      category: extraction.serviceCategory,
      status: { notIn: [LeadStatus.WON, LeadStatus.LOST] },
      deletedAt: null,
    },
    orderBy: { createdAt: "desc" },
  });

  const budget = parseBudget(extraction.budget);
  const expectedDeliveryDate = parseDate(extraction.expectedDate);
  const name = extraction.contactName || contact.name;

  const result = await prisma.$transaction(async (tx) => {
    if (!openLead) {
      const created = await tx.lead.create({
        data: {
          businessId: conversation.businessId,
          contactId: contact.id,
          conversationId: conversation.id,
          category: extraction.serviceCategory,
          status: qualified ? LeadStatus.QUALIFIED : LeadStatus.CONTACTED,
          name,
          email: extraction.email ?? contact.email,
          phone: extraction.phone ?? contact.phone,
          projectType: extraction.projectType,
          description: extraction.projectDescription,
          budget: budget.amount,
          budgetCurrency: budget.currency,
          expectedDeliveryDate,
          sourceChannel: conversation.channelType,
          qualificationData: mergeQualification(null, qualificationPatch(extraction)),
          isTest: conversation.isTest,
        },
      });
      await tx.conversationEvent.create({
        data: {
          businessId: conversation.businessId,
          conversationId: conversation.id,
          type: "LEAD_CREATED",
          payload: {
            leadId: created.id,
            category: created.category,
            status: created.status,
          },
        },
      });
      if (qualified) {
        await tx.conversationEvent.create({
          data: {
            businessId: conversation.businessId,
            conversationId: conversation.id,
            type: "LEAD_QUALIFIED",
            payload: { leadId: created.id, category: created.category },
          },
        });
      }
      return { lead: created, created: true, becameQualified: qualified };
    }

    const canAdvanceStatus =
      openLead.status === LeadStatus.NEW || openLead.status === LeadStatus.CONTACTED;
    const nextStatus =
      qualified && canAdvanceStatus ? LeadStatus.QUALIFIED : openLead.status;

    const updated = await tx.lead.update({
      where: { id: openLead.id },
      data: {
        ...(openLead.name || !name ? {} : { name }),
        ...(openLead.email || !extraction.email ? {} : { email: extraction.email }),
        ...(openLead.phone || !extraction.phone ? {} : { phone: extraction.phone }),
        ...(openLead.projectType || !extraction.projectType
          ? {}
          : { projectType: extraction.projectType }),
        ...(openLead.description || !extraction.projectDescription
          ? {}
          : { description: extraction.projectDescription }),
        ...(openLead.budget || !budget.amount ? {} : { budget: budget.amount }),
        ...(openLead.budgetCurrency || !budget.currency
          ? {}
          : { budgetCurrency: budget.currency }),
        ...(openLead.expectedDeliveryDate || !expectedDeliveryDate
          ? {}
          : { expectedDeliveryDate }),
        qualificationData: mergeQualification(
          openLead.qualificationData,
          qualificationPatch(extraction),
        ),
        status: nextStatus,
      },
    });

    await tx.conversationEvent.create({
      data: {
        businessId: conversation.businessId,
        conversationId: conversation.id,
        type: "LEAD_UPDATED",
        payload: {
          leadId: updated.id,
          category: updated.category,
          status: updated.status,
        },
      },
    });
    if (nextStatus === LeadStatus.QUALIFIED && openLead.status !== LeadStatus.QUALIFIED) {
      await tx.conversationEvent.create({
        data: {
          businessId: conversation.businessId,
          conversationId: conversation.id,
          type: "LEAD_QUALIFIED",
          payload: { leadId: updated.id, category: updated.category },
        },
      });
    }

    return {
      lead: updated,
      created: false,
      becameQualified:
        nextStatus === LeadStatus.QUALIFIED &&
        openLead.status !== LeadStatus.QUALIFIED,
    };
  });

  if ((result.created || result.becameQualified) && !conversation.isTest) {
    const qualified = result.becameQualified;
    await notifyAdmins({
      businessId: conversation.businessId,
      kind: qualified ? "LEAD_QUALIFIED" : "LEAD_CREATED",
      title: `${qualified ? "New qualified lead" : "New lead"}: ${result.lead.name || "Unnamed"} (${result.lead.category})`,
      body: result.lead.projectType || result.lead.description || null,
      entityType: "Lead",
      entityId: result.lead.id,
      conversationId: conversation.id,
      contactName: result.lead.name,
      channel: conversation.channelType,
      category: result.lead.category,
      preview: result.lead.description || result.lead.projectType,
      sendTelegram: qualified,
    });
  }

  return {
    extraction,
    leadId: result.lead.id,
    created: result.created,
    qualified: result.becameQualified,
    status: result.lead.status,
  };
}

export function contactMethodOf(contact: {
  email: string | null;
  phone: string | null;
}) {
  return hasContactMethod({
    email: contact.email,
    phone: contact.phone,
  });
}

export function projectDetailOf(facts: QualificationFacts) {
  return hasProjectDetail(facts);
}
