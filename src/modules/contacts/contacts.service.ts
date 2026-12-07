import {
  ChannelType,
  Prisma,
  type Conversation,
  type Contact,
  type Lead,
} from "@prisma/client";

import { HttpError } from "@/lib/http";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import { prisma } from "@/lib/prisma";
import type {
  ContactListQuery,
  CreateContactInput,
  UpdateContactInput,
} from "@/modules/contacts/contacts.schemas";

/** The subset of Prisma used by identity resolution — injectable for unit tests. */
export type IdentityClient = Pick<PrismaClientForIdentity, "contact" | "contactIdentity">;
type PrismaClientForIdentity = typeof prisma;

export type IdentityProfileHints = {
  /** Required unless the business has an active channel of this type. */
  channelId?: string;
  displayName?: string;
  username?: string;
  email?: string;
  phone?: string;
  avatarUrl?: string;
  language?: string;
  profileJson?: Prisma.InputJsonValue;
};

/**
 * Resolves a channel-specific external ID to exactly one contact.
 *
 * Matching is STRICT: only an existing `(businessId, channel, externalId)`
 * identity can match. Names, emails and phone numbers are never used to merge
 * contacts automatically — an agent must do that explicitly via mergeContacts().
 */
export async function findOrCreateByIdentity(
  client: IdentityClient,
  businessId: string,
  channel: ChannelType,
  externalId: string,
  profileHints: IdentityProfileHints = {},
): Promise<Contact> {
  const where = {
    businessId_channel_externalId: { businessId, channel, externalId },
  };

  const existing = await client.contactIdentity.findUnique({
    where,
    include: { contact: true },
  });

  if (existing) {
    // Touch presence only. Never overwrite PII from an unverified channel hint.
    await client.contact.update({
      where: { id: existing.contactId },
      data: { lastSeenAt: new Date() },
    });
    return existing.contact;
  }

  const channelId =
    profileHints.channelId ??
    (
      await prisma.channel.findFirst({
        where: { businessId, type: channel, isActive: true },
        select: { id: true },
      })
    )?.id;

  if (!channelId) {
    throw new HttpError(
      422,
      `No active ${channel} channel is configured for this business`,
    );
  }

  try {
    return await client.contact.create({
      data: {
        businessId,
        name: profileHints.displayName ?? null,
        email: profileHints.email ?? null,
        phone: profileHints.phone ?? null,
        avatarUrl: profileHints.avatarUrl ?? null,
        language: profileHints.language ?? null,
        identities: {
          create: {
            businessId,
            channelId,
            channel,
            externalId,
            username: profileHints.username ?? null,
            profileJson: profileHints.profileJson,
          },
        },
      },
    });
  } catch (error) {
    // Two webhooks for a brand-new identity can race. The unique constraint
    // decides the winner; retry the lookup instead of locking.
    if (isUniqueConstraintError(error)) {
      const raced = await client.contactIdentity.findUnique({
        where,
        include: { contact: true },
      });
      if (raced) {
        return raced.contact;
      }
    }
    throw error;
  }
}

async function requireContact(businessId: string, id: string) {
  const contact = await prisma.contact.findFirst({
    where: { id, businessId, deletedAt: null },
  });
  if (!contact) {
    throw new HttpError(404, "Contact not found");
  }
  return contact;
}

export async function listContacts(businessId: string, query: ContactListQuery) {
  const { search, channel, hasLead, cursor, limit } = query;

  const records = await prisma.contact.findMany({
    where: {
      businessId,
      deletedAt: null,
      isTest: false,
      ...(search
        ? {
            OR: [
              { name: { contains: search } },
              { email: { contains: search } },
              { phone: { contains: search } },
              { identities: { some: { externalId: { contains: search } } } },
            ],
          }
        : {}),
      ...(channel
        ? { identities: { some: { channel } } }
        : {}),
      ...(hasLead !== undefined ? { leads: hasLead ? { some: {} } : { none: {} } } : {}),
    },
    orderBy: [{ lastSeenAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      avatarUrl: true,
      firstSeenAt: true,
      lastSeenAt: true,
      identities: {
        where: { channel: channel ? channel : undefined },
        select: { channel: true, externalId: true, username: true },
      },
      _count: { select: { conversations: true, leads: true } },
    },
  });

  const hasMore = records.length > limit;
  const page = hasMore ? records.slice(0, limit) : records;

  return {
    data: page.map(({ identities, _count, ...contact }) => ({
      ...contact,
      channels: [...new Set(identities.map((identity) => identity.channel))],
      conversationCount: _count.conversations,
      leadCount: _count.leads,
    })),
    page: {
      nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
      hasMore,
      limit,
    },
  };
}

export async function getContact(businessId: string, id: string) {
  const contact = await requireContact(businessId, id);

  const [identities, conversations, leads] = await Promise.all([
    prisma.contactIdentity.findMany({
      where: { businessId, contactId: id },
      select: {
        id: true,
        channel: true,
        externalId: true,
        username: true,
        profileJson: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.conversation.findMany({
      where: { businessId, contactId: id },
      orderBy: { lastMessageAt: "desc" },
      take: 10,
      select: {
        id: true,
        status: true,
        mode: true,
        lastMessageAt: true,
        lastMessagePreview: true,
        channelRel: { select: { type: true, name: true } },
      },
    }),
    prisma.lead.findMany({
      where: { businessId, contactId: id, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        category: true,
        status: true,
        name: true,
        createdAt: true,
      },
    }),
  ]);

  return {
    ...contact,
    identities,
    conversations: conversations.map(({ channelRel, ...conversation }) => ({
      ...conversation,
      channel: channelRel.type,
      channelName: channelRel.name,
    })),
    leads,
  };
}

export async function createContact(
  businessId: string,
  input: CreateContactInput,
) {
  return prisma.contact.create({
    data: {
      businessId,
      name: input.name ?? null,
      email: input.email || null,
      phone: input.phone || null,
      notes: input.notes || null,
      avatarUrl: input.avatarUrl || null,
      language: input.language || null,
      ...(input.identities?.length
        ? {
            identities: {
              create: await Promise.all(
                input.identities.map(async (identity) => {
                  const channel = await prisma.channel.findFirst({
                    where: { businessId, type: identity.channel },
                    select: { id: true },
                  });
                  if (!channel) {
                    throw new HttpError(
                      422,
                      `No ${identity.channel} channel is configured for this business`,
                    );
                  }
                  return {
                    businessId,
                    channelId: channel.id,
                    channel: identity.channel,
                    externalId: identity.externalId,
                    username: identity.username ?? null,
                  };
                }),
              ),
            },
          }
        : {}),
    },
  });
}

export async function updateContact(
  businessId: string,
  id: string,
  input: UpdateContactInput,
) {
  await requireContact(businessId, id);
  return prisma.contact.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.email !== undefined ? { email: input.email || null } : {}),
      ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
      ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
      ...(input.avatarUrl !== undefined
        ? { avatarUrl: input.avatarUrl || null }
        : {}),
      ...(input.language !== undefined
        ? { language: input.language || null }
        : {}),
    },
  });
}

export async function archiveContact(businessId: string, id: string) {
  await requireContact(businessId, id);
  await prisma.contact.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/**
 * ADMIN-only manual merge. Similar display names are never merged implicitly.
 * Identities, conversations and leads move to the survivor; every moved
 * conversation gets an audit event.
 */
export async function mergeContacts(
  businessId: string,
  primaryId: string,
  duplicateId: string,
  actorId: string,
) {
  if (primaryId === duplicateId) {
    throw new HttpError(400, "Choose two different contacts");
  }

  return prisma.$transaction(async (tx) => {
    const [primary, duplicate] = await Promise.all([
      tx.contact.findFirst({
        where: { id: primaryId, businessId, deletedAt: null },
      }),
      tx.contact.findFirst({
        where: { id: duplicateId, businessId, deletedAt: null },
      }),
    ]);
    if (!primary || !duplicate) {
      throw new HttpError(404, "One or both contacts were not found");
    }

    const [dupIdentities, primaryIdentities, conversations, leads] =
      await Promise.all([
        tx.contactIdentity.findMany({
          where: { businessId, contactId: duplicateId },
          select: { id: true, channel: true, externalId: true },
        }),
        tx.contactIdentity.findMany({
          where: { businessId, contactId: primaryId },
          select: { channel: true, externalId: true },
        }),
        tx.conversation.findMany({
          where: { businessId, contactId: duplicateId },
          select: { id: true },
        }),
        tx.lead.findMany({
          where: { businessId, contactId: duplicateId },
          select: { id: true },
        }),
      ]);

    const primaryKeys = new Set(
      primaryIdentities.map((item) => `${item.channel}:${item.externalId}`),
    );

    // Conflicting identities are dropped; the surviving contact already owns
    // that reliable identifier.
    const conflicting = dupIdentities.filter((item) =>
      primaryKeys.has(`${item.channel}:${item.externalId}`),
    );
    if (conflicting.length) {
      await tx.contactIdentity.deleteMany({
        where: { id: { in: conflicting.map((item) => item.id) } },
      });
    }
    const movable = dupIdentities.filter(
      (item) => !primaryKeys.has(`${item.channel}:${item.externalId}`),
    );
    if (movable.length) {
      await tx.contactIdentity.updateMany({
        where: { id: { in: movable.map((item) => item.id) } },
        data: { contactId: primaryId },
      });
    }

    const auditPayload = {
      kind: "CONTACT_MERGE",
      fromContactId: duplicateId,
      toContactId: primaryId,
      actorUserId: actorId,
    } as Prisma.InputJsonValue;

    if (conversations.length) {
      const conversationIds = conversations.map((item) => item.id);
      await Promise.all([
        tx.conversation.updateMany({
          where: { businessId, id: { in: conversationIds } },
          data: { contactId: primaryId },
        }),
        tx.conversationEvent.createMany({
          data: conversationIds.map((conversationId) => ({
            businessId,
            conversationId,
            type: "NOTE_ADDED" as const,
            actorUserId: actorId,
            actorType: "AGENT" as const,
            payload: auditPayload,
          })),
        }),
      ]);
    }

    if (leads.length) {
      await tx.lead.updateMany({
        where: { businessId, id: { in: leads.map((item) => item.id) } },
        data: { contactId: primaryId },
      });
    }

    const merged = await tx.contact.update({
      where: { id: primaryId },
      data: {
        name: primary.name ?? duplicate.name,
        email: primary.email ?? duplicate.email,
        phone: primary.phone ?? duplicate.phone,
        avatarUrl: primary.avatarUrl ?? duplicate.avatarUrl,
        language: primary.language ?? duplicate.language,
        notes: [primary.notes, duplicate.notes].filter(Boolean).join("\n") || null,
        lastSeenAt:
          primary.lastSeenAt > duplicate.lastSeenAt
            ? primary.lastSeenAt
            : duplicate.lastSeenAt,
      },
    });

    await tx.contact.delete({ where: { id: duplicateId } });
    return merged;
  });
}

export type { Conversation, Contact, Lead };
