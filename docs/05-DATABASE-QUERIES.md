# 05 — Database Queries & Data Operations

**Project:** Unified Multi-Channel AI Business Chatbot Platform
**Stack:** Next.js + TypeScript + MySQL 8 + Prisma ORM
**Schema:** `04-DATABASE-SCHEMA.md` — every query below assumes that schema.

This document is the data-layer cookbook: the ~30 operations the platform actually runs, as copy-paste Prisma Client code, with raw SQL equivalents where SQL teaches something Prisma hides. Each operation names the index that makes it fast (cross-referenced to the schema doc §5).

> **Conventions used in every snippet**
> - `prisma` is the singleton client from `src/lib/prisma.ts`.
> - `businessId` is **always** in scope — it comes from the authenticated session / resolved channel, never from request input.
> - Snippets are server-side only (API routes, services, BullMQ workers). Nothing here runs in the browser.

---

## 0. Tenant scoping — enforce it once, centrally

Do not rely on every developer remembering `where: { businessId }`. Install a Prisma client extension that injects it for tenant-owned models:

```ts
// src/lib/prisma.ts — tenant-scoping extension (simplified)
import { PrismaClient } from "@prisma/client";

const TENANT_MODELS = new Set([
  "Contact", "ContactIdentity", "Conversation", "Message", "Lead",
  "Service", "Portfolio", "KnowledgeDocument", "KnowledgeChunk",
  "Channel", "Notification", "ConversationEvent", "ConversationAssignment",
]);

export function prismaForBusiness(businessId: string) {
  return new PrismaClient().$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (model && TENANT_MODELS.has(model) &&
              ["findMany", "findFirst", "count", "aggregate", "groupBy", "updateMany", "deleteMany"].includes(operation)) {
            args.where = { ...(args as any).where, businessId };
          }
          return query(args);
        },
      },
    },
  });
}
```

The snippets below still write `businessId` explicitly — belt and braces, and it keeps the generated SQL index-friendly.

---

## 1. Unified inbox — conversation list with last message + unread count

The inbox never joins `Message` to render the list: `Conversation` denormalizes `lastMessagePreview`, `lastMessageAt`, and `unreadCount`. One query returns a page of conversations with contact + channel.

```ts
// GET /api/inbox?status=OPEN&channel=WHATSAPP&cursor=…
const conversations = await prisma.conversation.findMany({
  where: {
    businessId,
    status: "OPEN",
    ...(channel ? { channelRel: { type: channel } } : {}),
    deletedAt: undefined, // conversations are not soft-deleted; contacts may be — filter via contact if needed
  },
  orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }], // stable order for cursor paging
  take: 31, // pageSize + 1 to detect "has next page"
  ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  select: {
    id: true, status: true, mode: true, unreadCount: true,
    lastMessageAt: true, lastMessagePreview: true, assignedToId: true,
    contact: { select: { id: true, name: true, avatarUrl: true } },
    channelRel: { select: { id: true, type: true, name: true } },
  },
});
```

**Raw SQL equivalent** (what Prisma generates, approximately):

```sql
SELECT c.id, c.status, c.mode, c.unreadCount, c.lastMessageAt, c.lastMessagePreview,
       ct.id AS contactId, ct.name AS contactName, ch.type AS channelType
FROM Conversation c
JOIN Contact ct  ON ct.id = c.contactId
JOIN Channel ch  ON ch.id = c.channelId
WHERE c.businessId = ? AND c.status = 'OPEN'
ORDER BY c.lastMessageAt DESC, c.id DESC
LIMIT 31;
```

**Index:** `Conversation @@index([businessId, status, lastMessageAt])` — filter and sort are served by one index; no filesort. **Pitfall:** ordering by `lastMessageAt` alone with a cursor on `id` can skip/duplicate rows when timestamps tie — that is why the `id` tiebreaker is in both `orderBy` and the cursor logic (use the last row's `(lastMessageAt, id)` pair in production cursor encoding).

---

## 2. Conversation thread — cursor-paginated message fetch

Chat history is unbounded; offset pagination gets slower forever. Use cursor (keyset) pagination on `(createdAt, id)`.

```ts
// Load the 50 messages before `beforeId` (scrolling up), or the latest 50.
const messages = await prisma.message.findMany({
  where: { businessId, conversationId },
  orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  take: 50,
  ...(beforeId ? { cursor: { id: beforeId }, skip: 1 } : {}),
  select: {
    id: true, direction: true, senderType: true, contentType: true,
    body: true, mediaUrl: true, externalMessageId: true,
    isRead: true, createdAt: true, sentByUserId: true,
  },
});
const thread = messages.reverse(); // render oldest → newest
```

**Index:** `Message @@index([conversationId, createdAt])`. **Pitfall:** do not `include: { conversation: … }` per message or fetch the sender user per message — collect `sentByUserId`s and resolve names in one `user.findMany({ where: { id: { in: ids } } })` (see §32, N+1).

---

## 3. Upsert a contact by channel identity (the webhook entry point)

Every inbound webhook resolves identity in this order: identity row → contact. Create both atomically when unknown.

```ts
async function resolveContact(args: {
  businessId: string; channelId: string; channel: ChannelType;
  externalId: string; displayName?: string; username?: string; profileJson?: Prisma.InputJsonValue;
}) {
  const identity = await prisma.contactIdentity.findUnique({
    where: {
      businessId_channel_externalId: {
        businessId: args.businessId, channel: args.channel, externalId: args.externalId,
      },
    },
    include: { contact: true },
  });
  if (identity) {
    // Touch lastSeen (fire-and-forget is fine; do not block the webhook on it)
    void prisma.contact.update({ where: { id: identity.contactId }, data: { lastSeenAt: new Date() } });
    return identity.contact;
  }
  return prisma.contact.create({
    data: {
      businessId: args.businessId,
      name: args.displayName,
      identities: {
        create: {
          businessId: args.businessId, channelId: args.channelId,
          channel: args.channel, externalId: args.externalId,
          username: args.username, profileJson: args.profileJson,
        },
      },
    },
  });
}
```

**Index:** the `@@unique([businessId, channel, externalId])` constraint *is* the lookup. **Race note:** two webhooks for the same new user can arrive concurrently; the second `create` will hit the unique constraint (`P2002`). Catch it and re-run the `findUnique` — this is the standard upsert-by-unique-key pattern; do not try to lock.

**Explicit cross-channel linking (admin/customer-initiated only):** when a customer provides an email on WhatsApp that matches a Telegram contact's email, an admin links them by creating a second `ContactIdentity` on the existing contact. Never merge on name similarity.

```ts
await prisma.contactIdentity.create({
  data: { businessId, contactId: existingContactId, channelId, channel, externalId, username },
});
```

---

## 4. Create-or-attach conversation (one open thread per contact + channel)

```ts
async function getOrCreateOpenConversation(args: {
  businessId: string; contactId: string; channelId: string;
}) {
  const existing = await prisma.conversation.findFirst({
    where: { businessId: args.businessId, contactId: args.contactId, channelId: args.channelId, status: { in: ["OPEN", "PENDING"] } },
    orderBy: { lastMessageAt: "desc" },
  });
  if (existing) return existing;
  return prisma.conversation.create({
    data: {
      businessId: args.businessId, contactId: args.contactId, channelId: args.channelId,
      events: { create: { businessId: args.businessId, type: "CREATED", actorType: "SYSTEM" } },
    },
  });
}
```

**Index:** `Conversation @@index([contactId, status])`. Policy note: a `RESOLVED` conversation is never reopened silently — a new message starts a new conversation, preserving per-thread resolution metrics. (If the product later prefers reopening within 24 h, change only this function.)

---

## 5. Ingest an inbound message — dedupe insert + conversation rollup (one transaction)

The most important write in the system. The unique constraint on `(channelId, externalMessageId)` is the dedupe mechanism; `P2002` means "already ingested — acknowledge the webhook and stop".

```ts
async function ingestInboundMessage(args: {
  businessId: string; conversationId: string; channelId: string;
  externalMessageId: string; body: string; contentType?: MessageContentType;
  mediaUrl?: string; mediaMimeType?: string;
}) {
  try {
    return await prisma.$transaction(async (tx) => {
      const message = await tx.message.create({
        data: {
          businessId: args.businessId, conversationId: args.conversationId, channelId: args.channelId,
          direction: "INBOUND", senderType: "CONTACT", contentType: args.contentType ?? "TEXT",
          body: args.body, mediaUrl: args.mediaUrl, mediaMimeType: args.mediaMimeType,
          externalMessageId: args.externalMessageId,
        },
      });
      await tx.conversation.update({
        where: { id: args.conversationId },
        data: {
          lastMessageAt: message.createdAt,
          lastMessagePreview: (args.body ?? "[media]").slice(0, 300),
          unreadCount: { increment: 1 },
          status: "OPEN", // a new customer message reopens a PENDING thread's attention
        },
      });
      return message;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return null; // duplicate delivery — already stored, safe to ACK the webhook
    }
    throw e;
  }
}
```

**Raw SQL dedupe equivalent** (useful in the BullMQ worker if batching):

```sql
INSERT INTO Message (id, businessId, conversationId, channelId, direction, senderType,
                     contentType, body, externalMessageId, createdAt)
VALUES (?, ?, ?, ?, 'INBOUND', 'CONTACT', 'TEXT', ?, ?, NOW(3))
ON DUPLICATE KEY UPDATE id = id; -- no-op on redelivery
```

---

## 6. Record an outbound message (AI or agent reply)

Create the row **after** the channel API confirms the send, with the returned external id — a failed send must not appear in the thread as delivered. (For optimistic UI, create with `externalMessageId: null` and update on confirmation; the dedupe unique constraint ignores NULLs.)

```ts
await prisma.$transaction([
  prisma.message.create({
    data: {
      businessId, conversationId, channelId, direction: "OUTBOUND",
      senderType: isAi ? "AI" : "AGENT", sentByUserId: isAi ? null : agentId,
      body: text, externalMessageId: platformMessageId,
      aiMetadata: isAi ? { model, promptTokens, completionTokens, latencyMs, chunkIds } : undefined,
    },
  }),
  prisma.conversation.update({
    where: { id: conversationId },
    data: { lastMessageAt: new Date(), lastMessagePreview: text.slice(0, 300) },
  }),
]);
```

---

## 7. Mark a conversation read

```ts
await prisma.$transaction([
  prisma.message.updateMany({
    where: { businessId, conversationId, direction: "INBOUND", isRead: false },
    data: { isRead: true, readAt: new Date() },
  }),
  prisma.conversation.update({ where: { id: conversationId }, data: { unreadCount: 0 } }),
]);
```

**Index:** `Message @@index([businessId, direction, isRead])` supports the `updateMany` scan; `unreadCount` reset keeps the denormalized counter consistent — never compute the badge by counting messages per render.

---

## 8. Human takeover — one transaction (mode + event + notification)

Takeover must be atomic: if the mode flips but the event/notification fails, agents lose the audit trail and the admin alert.

```ts
async function takeOverConversation(args: {
  businessId: string; conversationId: string; agentId: string; reason?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.conversation.update({
      where: { id: args.conversationId },
      data: { mode: "HUMAN", assignedToId: args.agentId, status: "OPEN" },
    });
    await tx.conversationEvent.create({
      data: {
        businessId: args.businessId, conversationId: args.conversationId,
        type: "TAKEN_OVER", actorUserId: args.agentId, actorType: "AGENT",
        payload: { reason: args.reason ?? "manual" },
      },
    });
    await tx.conversationAssignment.updateMany({
      where: { conversationId: args.conversationId, unassignedAt: null },
      data: { unassignedAt: new Date() },
    });
    await tx.conversationAssignment.create({
      data: { businessId: args.businessId, conversationId: args.conversationId, assignedToId: args.agentId, assignedById: args.agentId },
    });
    return updated;
  });
}
```

**Release back to AI** is the mirror image: `mode: "AI"`, event `RELEASED_TO_AI`, optionally `assignedToId: null`. The AI engine checks `conversation.mode === "AI"` before every reply — a message that arrives mid-takeover is stored (§5) but never auto-answered.

---

## 9. Assign / reassign a conversation (without takeover)

```ts
await prisma.$transaction(async (tx) => {
  await tx.conversationAssignment.updateMany({
    where: { conversationId, unassignedAt: null }, data: { unassignedAt: new Date() },
  });
  await tx.conversationAssignment.create({
    data: { businessId, conversationId, assignedToId: newAgentId, assignedById: actingUserId },
  });
  await tx.conversation.update({ where: { id: conversationId }, data: { assignedToId: newAgentId } });
  await tx.conversationEvent.create({
    data: { businessId, conversationId, type: "ASSIGNED", actorUserId: actingUserId, actorType: "AGENT", payload: { to: newAgentId } },
  });
  await tx.notification.create({
    data: { businessId, userId: newAgentId, type: "CONVERSATION_ASSIGNED", title: "You were assigned a conversation", entityType: "Conversation", entityId: conversationId },
  });
});
```

---

## 10. Change conversation status (resolve / reopen / pending)

```ts
await prisma.$transaction([
  prisma.conversation.update({
    where: { id: conversationId },
    data: { status: "RESOLVED", resolvedAt: new Date(), unreadCount: 0 },
  }),
  prisma.conversationEvent.create({
    data: { businessId, conversationId, type: "STATUS_CHANGED", actorUserId, actorType: "AGENT", payload: { from: "OPEN", to: "RESOLVED" } },
  }),
]);
```

---

## 11. Dashboard overview — headline counts

Run the four counts in one `Promise.all` (four indexed counts beat one clever query). Date boundaries use the **business timezone** — compute `startOfToday` in app code with the business's `timezone`, not MySQL's server TZ.

```ts
const [totalConversations, totalContacts, newLeadsToday, activeNow] = await Promise.all([
  prisma.conversation.count({ where: { businessId } }),
  prisma.contact.count({ where: { businessId, deletedAt: null } }),
  prisma.lead.count({ where: { businessId, createdAt: { gte: startOfToday }, deletedAt: null } }),
  prisma.conversation.count({ where: { businessId, status: "OPEN" } }),
]);
```

## 12. Dashboard — conversations by channel (`groupBy` + raw SQL)

```ts
const byChannel = await prisma.conversation.groupBy({
  by: ["channelId"],
  where: { businessId, createdAt: { gte: startOfMonth } },
  _count: { _all: true },
});
// resolve channelId → type/name with ONE channel.findMany({ where: { id: { in: ids } } })
```

```sql
-- Raw SQL version (join when you need the channel type in one round trip)
SELECT ch.type, COUNT(*) AS conversations
FROM Conversation c
JOIN Channel ch ON ch.id = c.channelId
WHERE c.businessId = ? AND c.createdAt >= ?
GROUP BY ch.type;
```

**Index:** `Conversation [businessId, channelId, lastMessageAt]` covers the tenant+channel grouping; the date filter rides the same scan at this scale.

## 13. Dashboard — leads by status and by category

```ts
const [byStatus, byCategory] = await Promise.all([
  prisma.lead.groupBy({ by: ["status"],   where: { businessId, deletedAt: null }, _count: { _all: true } }),
  prisma.lead.groupBy({ by: ["category"], where: { businessId, deletedAt: null }, _count: { _all: true } }),
]);
```

```sql
SELECT status, COUNT(*) AS total FROM Lead
WHERE businessId = ? AND deletedAt IS NULL GROUP BY status;
```

**Indexes:** `Lead [businessId, status, createdAt]`, `[businessId, category, createdAt]`.

## 14. Lead conversion rate

Definition (keep it fixed everywhere): `WON / (WON + LOST)` over closed leads in the period, plus pipeline conversion `WON / all created` as a secondary figure.

```ts
const [won, lost, created] = await Promise.all([
  prisma.lead.count({ where: { businessId, status: "WON",  createdAt: { gte: from, lte: to }, deletedAt: null } }),
  prisma.lead.count({ where: { businessId, status: "LOST", createdAt: { gte: from, lte: to }, deletedAt: null } }),
  prisma.lead.count({ where: { businessId, createdAt: { gte: from, lte: to }, deletedAt: null } }),
]);
const closeRate = won + lost > 0 ? won / (won + lost) : 0;
```

```sql
-- One-round-trip SQL version
SELECT
  SUM(status = 'WON')  AS won,
  SUM(status = 'LOST') AS lost,
  COUNT(*)             AS created,
  SUM(status = 'WON') / NULLIF(SUM(status IN ('WON','LOST')), 0) AS close_rate
FROM Lead
WHERE businessId = ? AND deletedAt IS NULL AND createdAt BETWEEN ? AND ?;
```

## 15. Unanswered / waiting-on-human queues

```ts
// Open conversations still in AI mode with an unread customer message —
// the "AI couldn't finish this" watchlist, plus everything in HUMAN mode unassigned.
const needsHuman = await prisma.conversation.findMany({
  where: {
    businessId, status: "OPEN",
    OR: [
      { mode: "HUMAN", assignedToId: null },
      { mode: "AI", unreadCount: { gt: 0 }, lastMessageAt: { lt: fiveMinutesAgo } },
    ],
  },
  orderBy: { lastMessageAt: "asc" }, // oldest waiting first
  take: 50,
});
```

**Index:** `Conversation [businessId, mode, status]` + `[businessId, status, lastMessageAt]`.

## 16. Create a lead from a conversation (AI qualification complete)

The AI calls this when the qualification set for a category is complete (or an agent clicks "Create lead"). Contact PII is copied onto the lead (denormalized on purpose — schema doc §5.12), and the creation is written into the conversation audit trail + admin notifications in the same transaction.

```ts
const lead = await prisma.$transaction(async (tx) => {
  const created = await tx.lead.create({
    data: {
      businessId, contactId: conversation.contactId, conversationId: conversation.id,
      category: "LOCAL_SEO", // from intent detection
      status: "QUALIFIED", // or "NEW" if the Q&A is incomplete
      name: contact.name, email: collected.email, phone: collected.phone,
      projectType: collected.projectType, description: collected.summary,
      budget: collected.budget, budgetCurrency: collected.currency,
      expectedDeliveryDate: collected.deadline,
      sourceChannel: channelType,
      qualificationData: collected.answers, // { website, city, hasGbp, keywords[], locations[] }
    },
  });
  await tx.conversationEvent.create({
    data: { businessId, conversationId: conversation.id, type: "LEAD_CREATED", actorType: "AI", payload: { leadId: created.id, category: created.category } },
  });
  await tx.notification.create({
    data: { businessId, type: "NEW_LEAD", title: `New Local SEO lead: ${created.name ?? "Unnamed"}`, entityType: "Lead", entityId: created.id },
  });
  return created;
});
```

## 17. Update lead status (pipeline drag-and-drop)

```ts
await prisma.lead.update({
  where: { id: leadId }, // + businessId check via the tenant extension / a findFirst guard
  data: {
    status: "WON",
    wonAt: newStatus === "WON" ? new Date() : undefined,
    lostReason: newStatus === "LOST" ? reason : undefined,
  },
});
```

Guard in the service layer: fetch with `findFirst({ where: { id: leadId, businessId } })` first and 404 if absent — never update by raw id alone in a multi-tenant system.

## 18. Lead list — filtering, search, pagination

```ts
const leads = await prisma.lead.findMany({
  where: {
    businessId, deletedAt: null,
    ...(status   ? { status }   : {}),
    ...(category ? { category } : {}),
    ...(agentId  ? { assignedAgentId: agentId } : {}),
    ...(channel  ? { sourceChannel: channel } : {}),
    ...(from || to ? { createdAt: { gte: from, lte: to } } : {}),
    ...(q ? { OR: [
      { name:  { contains: q } }, { email: { contains: q } },
      { phone: { contains: q } }, { projectType: { contains: q } },
    ] } : {}),
  },
  orderBy: { createdAt: "desc" },
  skip: (page - 1) * pageSize, take: pageSize,
  include: { assignedAgent: { select: { id: true, name: true } } },
});
```

**Index notes:** status/category/agent/date filters ride the composite Lead indexes from the schema. `contains` search is a leading-wildcard `LIKE '%q%'` — it cannot use a B-tree index; fine for admin-scale lists, and §25's FULLTEXT approach is the upgrade path if lead search gets slow.

## 19. Lead export (CSV) — stream in batches, never load all rows

```ts
const BATCH = 500;
for (let skip = 0; ; skip += BATCH) {
  const rows = await prisma.lead.findMany({
    where: { businessId, deletedAt: null, createdAt: { gte: from, lte: to } },
    orderBy: { id: "asc" }, skip, take: BATCH,
    select: { id: true, createdAt: true, category: true, status: true, name: true,
              email: true, phone: true, projectType: true, budget: true,
              budgetCurrency: true, sourceChannel: true },
  });
  if (rows.length === 0) break;
  writeCsvChunk(rows); // append to the response stream / file
  if (rows.length < BATCH) break;
}
```

## 20. Services the AI may talk about (single source of truth)

```ts
const services = await prisma.service.findMany({
  where: { businessId, isActive: true, deletedAt: null },
  orderBy: { sortOrder: "asc" },
  select: { name: true, category: true, description: true, technologies: true,
            startingPrice: true, priceCurrency: true, priceNote: true, estimatedDelivery: true },
});
```

**Index:** `Service [businessId, isActive, sortOrder]`. Cache this in Redis per business (invalidate on service update) — it is read on every AI reply and changes rarely. **Rule enforced in the prompt builder:** if `startingPrice` is null, the model is instructed to collect requirements and offer a human quote — it has no number to quote.

## 21. Knowledge ingestion — replace a document's chunks atomically

```ts
await prisma.$transaction(async (tx) => {
  await tx.knowledgeChunk.deleteMany({ where: { documentId } });
  await tx.knowledgeChunk.createMany({
    data: chunks.map((c, i) => ({
      businessId, documentId, chunkIndex: i,
      content: c.text, embedding: c.vector, tokenCount: c.tokens,
    })),
  });
  await tx.knowledgeDocument.update({
    where: { id: documentId },
    data: { status: "READY", chunkCount: chunks.length, error: null },
  });
});
```

`createMany` + the `@@unique([documentId, chunkIndex])` constraint make a crashed-and-retried ingestion job safe.

---

## 22. RAG — fetch candidate knowledge chunks

Retrieval is two-stage because MySQL cannot rank vectors: **SQL narrows** (tenant + READY documents), the **app layer ranks** (§23).

```ts
const candidates = await prisma.knowledgeChunk.findMany({
  where: {
    businessId,
    document: { status: "READY", deletedAt: null },
  },
  select: { id: true, content: true, embedding: true, documentId: true },
});
```

At business-knowledge scale (tens of documents → hundreds to a few thousand chunks) this full candidate scan is a few MB of JSON and runs in single-digit milliseconds from the app server's memory if cached. **Cache the candidate set in Redis**, keyed by business + a knowledge version counter bumped on every ingestion (§21); embed the customer's question once, rank the cached vectors, and only touch MySQL on cache miss.

## 23. Cosine similarity in the application layer

```ts
function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function rankChunks(
  queryVector: number[],
  chunks: { id: string; content: string; embedding: unknown }[],
  topK: number, minSimilarity: number,
) {
  return chunks
    .map((c) => ({ id: c.id, content: c.content, score: cosineSimilarity(queryVector, c.embedding as number[]) }))
    .filter((c) => c.score >= minSimilarity)
    .sort((x, y) => y.score - x.score)
    .slice(0, topK);
}
```

**Why in-app:** MySQL 8 has no vector type, no `VECTOR` distance functions in the standard build, and no ANN index — any "SQL similarity" would be a full table scan computing over JSON anyway, in a slower runtime than Node with the vectors already in memory. The honest architecture is: MySQL is the system of record; ranking is a compute step.

**When to move to a real vector store** (Qdrant, or Postgres + pgvector alongside MySQL):
- Chunk count per business passes ~**20–50k** (candidate JSON transfer and the O(N·D) scan stop being free), or
- p95 retrieval latency budget drops below ~50 ms at that scale, or
- You need metadata-filtered ANN (per-language, per-service pre-filtering *inside* the index).
The migration is painless precisely because embeddings live in one column: export `KnowledgeChunk.embedding` → upsert into Qdrant keyed by chunk id → keep MySQL as the record of content and metadata.

**Correctness rules:** the query and chunk vectors must come from the **same embedding model** (`AIConfiguration.embeddingModel`); changing the model requires re-embedding every chunk (the ingestion job does this — never mix vectors from two models in one ranking). If `rankChunks` returns nothing above `minSimilarity`, the AI must say it doesn't have that information and offer a human — it must not answer from general training knowledge about prices, timelines, or policies.

## 24. Webhook processing — idempotent pattern

Two layers of idempotency: the `WebhookEvent` log (delivery level) and the `Message` unique constraint (content level, §5). The handler ACKs fast and processes in a BullMQ worker.

```ts
// 1) API route: verify signature, store raw, enqueue, return 200 immediately.
const event = await prisma.webhookEvent.create({
  data: { channelType: "TELEGRAM", externalEventId: String(update.update_id), payload: update, status: "RECEIVED" },
}).catch((e) => {
  if (e.code === "P2002") return null; // Telegram retried a delivery we already logged
  throw e;
});
if (event) await webhookQueue.add("process", { webhookEventId: event.id }, { jobId: event.id }); // jobId dedupes too

// 2) Worker: claim, process, mark — safe to re-run after a crash.
await prisma.webhookEvent.update({ where: { id }, data: { status: "PROCESSING" } });
try {
  await processTelegramUpdate(payload); // §3 → §4 → §5 chain; message-level P2002s are swallowed there
  await prisma.webhookEvent.update({ where: { id }, data: { status: "PROCESSED", processedAt: new Date() } });
} catch (err) {
  await prisma.webhookEvent.update({ where: { id }, data: { status: "FAILED", error: String(err) } });
  throw err; // let BullMQ retry with backoff; every step inside is idempotent
}
```

**Index:** `WebhookEvent @@unique([channelType, externalEventId])` + `@@index([status, receivedAt])` for the stuck-event sweeper (`status IN (RECEIVED, PROCESSING) AND receivedAt < now - 10min` → re-enqueue).

## 25. Full-text search — messages and contacts

Prisma cannot declare MySQL `FULLTEXT` indexes, so add them in a raw migration (`prisma migrate dev --create-only`, then edit the SQL):

```sql
ALTER TABLE Message ADD FULLTEXT INDEX ft_message_body (body);
ALTER TABLE Contact ADD FULLTEXT INDEX ft_contact (name, email, phone);
```

```ts
// Search messages (admin global search)
const hits = await prisma.$queryRaw<{ id: string; conversationId: string; body: string; createdAt: Date }[]>`
  SELECT id, conversationId, body, createdAt
  FROM Message
  WHERE businessId = ${businessId}
    AND MATCH(body) AGAINST (${q} IN NATURAL LANGUAGE MODE)
  ORDER BY MATCH(body) AGAINST (${q} IN NATURAL LANGUAGE MODE) DESC
  LIMIT 50`;
```

Notes: `FULLTEXT` needs InnoDB (default) and words ≥ 3–4 chars (`innodb_ft_min_token_size`); it does not replace the B-tree indexes — tenant filtering still rides `Message [businessId, createdAt]`. Contact search for the admin UI can stay with the indexed `email`/`phone` equality lookups + `contains` on name until volume justifies the FULLTEXT index above.

## 26. One customer, every channel — contact 360° view

```ts
const contact = await prisma.contact.findFirst({
  where: { id: contactId, businessId, deletedAt: null },
  include: {
    identities: { select: { channel: true, externalId: true, username: true } },
    conversations: {
      orderBy: { lastMessageAt: "desc" }, take: 20,
      select: { id: true, status: true, mode: true, lastMessageAt: true, channelRel: { select: { type: true } } },
    },
    leads: { orderBy: { createdAt: "desc" }, take: 10, where: { deletedAt: null } },
  },
});
```

Three bounded `include`s = three extra queries total, regardless of row counts. That is the correct shape — compare §32.

## 27. Notifications — create, list, mark read

```ts
// List (bell): personal + business-wide, unread first, newest first
const notifications = await prisma.notification.findMany({
  where: { businessId, OR: [{ userId }, { userId: null }] },
  orderBy: [{ isRead: "asc" }, { createdAt: "desc" }],
  take: 30,
});

// Mark all read
await prisma.notification.updateMany({
  where: { businessId, OR: [{ userId }, { userId: null }], isRead: false },
  data: { isRead: true, readAt: new Date() },
});
```

**Index:** `Notification [businessId, isRead, createdAt]` / `[userId, isRead, createdAt]`. (Creation examples live in §8, §9, §16 — notifications are always created inside the transaction that caused them.)

## 28. Conversation audit timeline

```ts
const timeline = await prisma.conversationEvent.findMany({
  where: { businessId, conversationId },
  orderBy: { createdAt: "asc" },
  take: 200,
  select: { id: true, type: true, actorType: true, actorUserId: true, payload: true, createdAt: true },
});
```

**Index:** `ConversationEvent [conversationId, createdAt]`. Render interleaved with messages by merging on `createdAt` in the API response.

## 29. Load AI configuration (per reply, cached)

```ts
const config = await prisma.aIConfiguration.findUnique({
  where: { businessId },
  include: { provider: { select: { type: true, baseUrl: true, apiKeyCipher: true, isActive: true } } },
});
```

`businessId @unique` makes this a single-row lookup; cache in Redis for 60 s and invalidate on settings save. If `!config?.isEnabled` or the provider health check fails, the engine stores the message, skips the reply, and (per `autoHandoverOnLowConfidence`) raises a `HUMAN_MESSAGE_WAITING` notification — the platform degrades to a plain multi-channel inbox instead of erroring at customers.

## 30. Cleanup & retention jobs (BullMQ repeatable jobs)

```ts
// Webhook raw log: 30 days (it is a debugging log, not business data)
await prisma.webhookEvent.deleteMany({
  where: { status: { in: ["PROCESSED", "DUPLICATE"] }, receivedAt: { lt: daysAgo(30) } },
});
// FAILED events are kept 90 days for post-mortems — same query, different window/status.

// Read notifications: 90 days
await prisma.notification.deleteMany({ where: { isRead: true, createdAt: { lt: daysAgo(90) } } });

// Soft-deleted tenants/contacts: hard purge after the legal/contractual window
await prisma.contact.deleteMany({ where: { deletedAt: { lt: daysAgo(365) } } }); // cascades identities/conversations

// Stuck webhook sweeper (see §24)
const stuck = await prisma.webhookEvent.findMany({
  where: { status: { in: ["RECEIVED", "PROCESSING"] }, receivedAt: { lt: minutesAgo(10) } },
  select: { id: true }, take: 200,
});
```

**Never** put `Message` in a retention delete — see schema doc §1.5. Archive old messages to cold storage (partition by month / export to object storage) if table size ever demands it; do not delete the customer record.

---

## 31. Index usage — quick map

| Query (§) | Index that serves it |
|---|---|
| Inbox list (1) | `Conversation [businessId, status, lastMessageAt]` |
| Inbox by channel (1, 12) | `Conversation [businessId, channelId, lastMessageAt]` |
| Thread fetch (2) | `Message [conversationId, createdAt]` |
| Identity resolution (3) | `ContactIdentity @@unique [businessId, channel, externalId]` |
| Find-or-create conversation (4) | `Conversation [contactId, status]` |
| Message dedupe (5) | `Message @@unique [channelId, externalMessageId]` |
| Unread aggregates (7, 11) | `Message [businessId, direction, isRead]` + denormalized `unreadCount` |
| Agent's conversations (15) | `Conversation [businessId, assignedToId, status]` |
| Leads board / reports (13, 14, 18) | `Lead [businessId, status, createdAt]`, `[businessId, category, createdAt]` |
| Channel ROI (13) | `Lead [businessId, sourceChannel, createdAt]` |
| RAG candidates (22) | `KnowledgeChunk [businessId, documentId]` + Redis cache |
| Webhook sweeper (24, 30) | `WebhookEvent [status, receivedAt]` |
| Notification bell (27) | `Notification [businessId, isRead, createdAt]` |
| Timeline (28) | `ConversationEvent [conversationId, createdAt]` |
| AI service lookup (20) | `Service [businessId, isActive, sortOrder]` |

Run `EXPLAIN` on the inbox and lead-list queries after seeding realistic volumes — index *presence* is not index *usage* (watch for the tenant extension adding `businessId` in a position that breaks leftmost-prefix order; the explicit `where` in these snippets is ordered to match).

---

## 32. N+1 pitfalls — the five that will actually bite

1. **Resolving names in a loop.** Rendering 50 messages and calling `user.findUnique` per agent message = 51 queries. **Fix:** collect ids, one `findMany({ where: { id: { in: ids } } })`, map in memory. Same for `channelId → channel` in §12 and `documentId → title` in §22.
2. **`include` without `select`.** `include: { contact: true, channelRel: true }` drags every column (including `ChannelConfiguration`-adjacent data on wider includes) over the wire for every inbox row. **Fix:** `select` exactly the fields the UI renders, as in §1.
3. **Counting in a loop for dashboards.** One `count` per channel/status in a `for` loop over enums = a dozen round trips that grow with every new enum value. **Fix:** one `groupBy` (§12, §13) or the conditional-aggregation SQL in §14.
4. **Fetching all, filtering in JS.** `findMany({ where: { businessId } })` then `.filter()` in memory "because it's simpler" turns every list endpoint into a full-table transfer. **Fix:** push every filter into `where`; if Prisma cannot express it, drop to `$queryRaw` (§25) instead of filtering in the app.
5. **Deep unbounded includes.** `conversation → messages → (nothing stops at 10,000 messages)`. **Fix:** every `include` of a to-many relation gets a `take` and an `orderBy` (§26), and threads always use the cursor query (§2), never an include.

**The one-line rule:** if the number of queries grows with the number of rows on screen, it is an N+1 — restructure it into a fixed number of queries (usually 1–3) whose *result size* grows instead.
