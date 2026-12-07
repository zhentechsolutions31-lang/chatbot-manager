# 04 — Database Schema

**Project:** Unified Multi-Channel AI Business Chatbot Platform
**Stack:** Next.js (App Router) + TypeScript + MySQL 8 + Prisma ORM
**Companion docs:** `03-ARCHITECTURE.md` (system design), `05-DATABASE-QUERIES.md` (the ~30 core data operations), `06-AI-ENGINE.md` (RAG design)

This document contains the **complete, ready-to-paste `schema.prisma`** for the platform, the entity-relationship diagram, per-model reference tables, and the seed-data plan. Copy the schema block in §3 into `prisma/schema.prisma`, run `npx prisma migrate dev --name init`, then seed with the plan in §9.

---

## 1. Design principles

1. **Multi-tenant by construction.** Every business-owned record carries a `businessId` foreign key. There is no query in the application layer that touches a tenant-owned table without a `businessId` filter (enforced by a Prisma client extension / middleware — see `05-DATABASE-QUERIES.md` §0). This makes the single-business deployment of today upgradeable to SaaS without a schema migration.
2. **Normalization to 3NF for operational data.** Contacts are separated from their channel identities (`Contact` 1—N `ContactIdentity`) so one human reached on Telegram and WhatsApp is one contact with two identities — never two contact rows. Services, portfolio items, and knowledge documents are their own tables, never JSON blobs on `Business`, because the AI engine and admin UI query and filter them independently.
3. **JSON only where the shape is genuinely variable:** channel credential envelopes, raw webhook payloads, provider-specific message metadata, and embedding vectors (see §2.4). Anything filtered, joined, or sorted on is a real column.
4. **Timestamps everywhere.** Every model has `createdAt` / `updatedAt`. Conversation and message flows additionally carry domain timestamps (`lastMessageAt`, `readAt`, `resolvedAt`, `processedAt`) because inbox sorting and SLA reporting depend on them.
5. **Soft delete for business data, hard delete for transient data.**
   - Soft delete (`deletedAt DateTime?`): `Business`, `Contact`, `Lead`, `Service`, `KnowledgeDocument`. These are records a business may need to recover, audit, or export; queries filter `deletedAt: null` by default.
   - Hard delete: `WebhookEvent` (retention job, §9 of the queries doc), expired `Notification`s, and `KnowledgeChunk`s of a deleted document (cascade). Webhook payloads are a debugging log, not business data.
   - `Message` rows are **never** deleted by the application — they are the legal/audit record of customer communication. Retention/archival is an ops decision, not an app feature.
6. **Secrets are encrypted at rest, never plaintext.** Channel tokens (Telegram bot token, Meta page access token, WhatsApp token) live in `ChannelConfiguration.credentials` as an **AES-256-GCM envelope**, not raw JSON:
   ```jsonc
   // what is actually stored in the Json column — ciphertext, never the token itself
   { "v": 1, "alg": "aes-256-gcm", "iv": "<base64>", "authTag": "<base64>", "data": "<base64 ciphertext of the real credentials object>" }
   ```
   The encryption key comes from the `CREDENTIALS_ENCRYPTION_KEY` environment variable (32 bytes, base64) and never touches the database. Decryption happens only in server-side channel modules. No credential column is ever selected into a DTO sent to the frontend — admin settings APIs return masked values (`"••••••••1234"`).
7. **Dedupe is a database guarantee, not application hope.** Webhooks are at-least-once: Telegram, Meta, and WhatsApp all retry. `Message.@@unique([channelId, externalMessageId])` and `WebhookEvent.@@unique([channelType, externalEventId])` make duplicate deliveries fail safely at the DB layer (pattern in the queries doc §24).
8. **Indexes follow the queries, not habit.** Every index in the schema exists because a named query in `05-DATABASE-QUERIES.md` needs it; §6 of this document maps each index to that query. Composite indexes are ordered most-selective / leftmost-prefix-first for the inbox and reporting queries.
9. **Money is `Decimal`, never `Float`.** Lead budgets and service starting prices use `Decimal @db.Decimal(12, 2)` to avoid binary floating-point drift in reports.
10. **IDs are CUIDs** (`@default(cuid())`) — URL-safe, non-sequential (no tenant-size leakage), and sortable enough for debugging. MySQL has no native UUID type benefit here.

---

## 2. Conventions used in the schema

| Convention | Rule |
|---|---|
| Primary keys | `id String @id @default(cuid())` on every model |
| Tenant scoping | `businessId String` + relation to `Business`, plus `@@index([businessId, …])` composites |
| Long text | `@db.Text` (message bodies, descriptions, system prompts, raw errors) |
| Money | `Decimal @db.Decimal(12, 2)` |
| Enums | Native Prisma enums → MySQL `ENUM`; values are `SCREAMING_SNAKE_CASE` |
| Optional vs required | Contact PII (email/phone) is optional — chat users often share neither; identity comes from `ContactIdentity` |
| Booleans | `isActive`, `isRead`, `isDefault` style, always with a `@default` |

### 2.4 Embeddings in MySQL (important)

MySQL 8 has **no native vector type and no ANN index**. The platform therefore stores embeddings as a **`Json` column holding a `number[]`** on `KnowledgeChunk` (Qwen3-Embedding / nomic-embed-text via Ollama produce 768–1024 dimensions; a 1024-dim float array is ≈ 8–14 KB of JSON — acceptable at business-knowledge scale). Retrieval is: SQL pre-filter (business + active documents) → fetch candidate chunk vectors → **cosine similarity in the application layer** → top-K into the prompt. Full rationale, code, and the "when to move to Qdrant/pgvector" thresholds are in `05-DATABASE-QUERIES.md` §22–23 and `06-AI-ENGINE.md`.

---

## 3. Complete Prisma schema (`prisma/schema.prisma`)

```prisma
// ============================================================
// Unified Multi-Channel AI Business Chatbot Platform
// MySQL 8 + Prisma — complete schema
// ============================================================

generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "mysql"
  url      = env("DATABASE_URL") // mysql://user:pass@host:3306/chatbot?connection_limit=10
}

// ------------------------------------------------------------
// ENUMS
// ------------------------------------------------------------

enum UserRole {
  ADMIN
  AGENT
}

enum MembershipRole {
  OWNER
  ADMIN
  AGENT
}

enum ChannelType {
  TELEGRAM
  FACEBOOK
  WHATSAPP
  WEBSITE
}

enum ChannelStatus {
  ACTIVE
  INACTIVE
  ERROR
}

enum ConversationStatus {
  OPEN
  PENDING
  RESOLVED
}

enum ConversationMode {
  AI
  HUMAN
}

enum MessageDirection {
  INBOUND
  OUTBOUND
}

enum MessageSenderType {
  CONTACT
  AI
  AGENT
  SYSTEM
}

enum MessageContentType {
  TEXT
  IMAGE
  AUDIO
  VIDEO
  DOCUMENT
  LOCATION
  STICKER
  TEMPLATE
  SYSTEM
}

enum LeadCategory {
  ON_PAGE_SEO
  OFF_PAGE_SEO
  TECHNICAL_SEO
  LOCAL_SEO
  MERN_DEVELOPMENT
  PHP_DEVELOPMENT
  REACT_DEVELOPMENT
  REACT_NATIVE_DEVELOPMENT
  FLUTTER_DEVELOPMENT
  OTHER
}

enum LeadStatus {
  NEW
  CONTACTED
  QUALIFIED
  PROPOSAL_SENT
  IN_PROGRESS
  WON
  LOST
}

enum LeadPriority {
  LOW
  MEDIUM
  HIGH
  URGENT
}

enum ServiceCategory {
  ON_PAGE_SEO
  OFF_PAGE_SEO
  TECHNICAL_SEO
  LOCAL_SEO
  WEB_DEVELOPMENT
  MOBILE_DEVELOPMENT
  CUSTOM_SOFTWARE
  OTHER
}

enum KnowledgeDocumentStatus {
  PROCESSING
  READY
  FAILED
}

enum AIProviderType {
  OLLAMA
  OPENAI
  GROK
  ANTHROPIC
  CUSTOM
}

enum ConversationEventType {
  CREATED
  MESSAGE_RECEIVED
  AI_REPLIED
  TAKEOVER_REQUESTED
  TAKEN_OVER
  RELEASED_TO_AI
  ASSIGNED
  UNASSIGNED
  STATUS_CHANGED
  LEAD_CREATED
  NOTE_ADDED
}

enum WebhookEventStatus {
  RECEIVED
  PROCESSING
  PROCESSED
  FAILED
  DUPLICATE
}

enum NotificationType {
  NEW_LEAD
  TAKEOVER_REQUESTED
  HUMAN_MESSAGE_WAITING
  CONVERSATION_ASSIGNED
  CHANNEL_ERROR
  SYSTEM
}

// ------------------------------------------------------------
// USERS & BUSINESSES (multi-tenancy core)
// ------------------------------------------------------------

model User {
  id           String   @id @default(cuid())
  name         String
  email        String   @unique
  passwordHash String // Argon2id — never plaintext, never returned by APIs
  role         UserRole @default(AGENT) // global fallback role; per-business role lives on BusinessMembership
  isActive     Boolean  @default(true)
  lastLoginAt  DateTime?
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt

  memberships          BusinessMembership[]
  assignedConversations Conversation[]      @relation("ConversationAssignee")
  sentMessages         Message[]            @relation("MessageSender")
  assignmentsMade      ConversationAssignment[] @relation("AssignmentAssigner")
  assignmentsReceived  ConversationAssignment[] @relation("AssignmentAssignee")
  assignedLeads        Lead[]               @relation("LeadAssignee")
  conversationEvents   ConversationEvent[]
  notifications        Notification[]

  @@index([role, isActive])
}

model Business {
  id          String    @id @default(cuid())
  name        String
  slug        String    @unique // used in widget embed + future SaaS subdomains
  description String?   @db.Text
  logoUrl     String?
  website     String?
  email       String?
  phone       String?
  timezone    String    @default("UTC")
  isActive    Boolean   @default(true)
  deletedAt   DateTime? // soft delete
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt

  memberships       BusinessMembership[]
  channels          Channel[]
  channelConfigs    ChannelConfiguration[]
  contacts          Contact[]
  contactIdentities ContactIdentity[]
  conversations     Conversation[]
  messages          Message[]
  leads             Lead[]
  services          Service[]
  portfolioItems    Portfolio[]
  knowledgeDocs     KnowledgeDocument[]
  knowledgeChunks   KnowledgeChunk[]
  aiConfiguration   AIConfiguration?
  webhookEvents     WebhookEvent[]
  notifications     Notification[]
}

model BusinessMembership {
  id         String         @id @default(cuid())
  businessId String
  userId     String
  role       MembershipRole @default(AGENT)
  isActive   Boolean        @default(true)
  createdAt  DateTime       @default(now())
  updatedAt  DateTime       @updatedAt

  business Business @relation(fields: [businessId], references: [id], onDelete: Cascade)
  user     User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([businessId, userId]) // a user has exactly one role per business
  @@index([userId])
}

// ------------------------------------------------------------
// CHANNELS
// ------------------------------------------------------------

model Channel {
  id          String        @id @default(cuid())
  businessId  String
  type        ChannelType
  name        String // e.g. "Main Telegram Bot", "WhatsApp +92 3xx"
  status      ChannelStatus @default(INACTIVE)
  externalId  String? // bot id / Page id / WhatsApp phone_number_id / widget site key
  isActive    Boolean       @default(true)
  lastError   String?       @db.Text
  createdAt   DateTime      @default(now())
  updatedAt   DateTime      @updatedAt

  business      Business             @relation(fields: [businessId], references: [id], onDelete: Cascade)
  configuration ChannelConfiguration?
  conversations Conversation[]
  messages      Message[]
  identities    ContactIdentity[]

  @@unique([businessId, type, externalId]) // one row per connected account per business
  @@index([businessId, type, status])
}

model ChannelConfiguration {
  id          String   @id @default(cuid())
  businessId  String
  channelId   String   @unique // 1—1 with Channel
  // AES-256-GCM ENVELOPE — see §1 principle 6. Shape:
  // { v, alg, iv, authTag, data } — `data` is base64 ciphertext of the real
  // credentials object ({ botToken } / { pageAccessToken, appSecret, verifyToken } /
  // { accessToken, phoneNumberId, wabaId } / { widgetSecret }).
  credentials Json
  settings    Json? // non-secret per-channel settings (welcome text, widget color/position, allowed domains)
  webhookUrl  String?
  updatedById String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  business Business @relation(fields: [businessId], references: [id], onDelete: Cascade)
  channel  Channel  @relation(fields: [channelId], references: [id], onDelete: Cascade)

  @@index([businessId])
}

// ------------------------------------------------------------
// CONTACTS
// ------------------------------------------------------------

model Contact {
  id              String    @id @default(cuid())
  businessId      String
  name            String?
  email           String?
  phone           String? // E.164 where known
  avatarUrl       String?
  language        String? // last detected language code, e.g. "en", "ur"
  notes           String?   @db.Text
  firstSeenAt     DateTime  @default(now())
  lastSeenAt      DateTime  @default(now())
  deletedAt       DateTime? // soft delete
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  business      Business          @relation(fields: [businessId], references: [id], onDelete: Cascade)
  identities    ContactIdentity[]
  conversations Conversation[]
  leads         Lead[]

  @@index([businessId, lastSeenAt])
  @@index([businessId, email])
  @@index([businessId, phone])
}

model ContactIdentity {
  id           String      @id @default(cuid())
  businessId   String
  contactId    String
  channelId    String
  channel      ChannelType // denormalized from Channel for fast identity lookups
  externalId   String // Telegram user id / FB PSID / WhatsApp wa_id / widget visitor id
  username     String? // @handle or display name on that channel
  profileJson  Json? // raw channel profile snapshot (name, photo, locale)
  createdAt    DateTime    @default(now())
  updatedAt    DateTime    @updatedAt

  businessRel Business @relation(fields: [businessId], references: [id], onDelete: Cascade)
  contact     Contact  @relation(fields: [contactId], references: [id], onDelete: Cascade)
  channelRel  Channel  @relation(fields: [channelId], references: [id], onDelete: Cascade)

  // Core dedupe rule: one external id maps to exactly one contact per business+channel.
  // (Strengthens the plain [channel, externalId] rule for multi-tenancy: FB PSIDs are
  // Page-scoped, so the same PSID string can legitimately exist under two businesses.)
  @@unique([businessId, channel, externalId])
  @@index([contactId])
  @@index([channelId])
}

// ------------------------------------------------------------
// CONVERSATIONS & MESSAGES
// ------------------------------------------------------------

model Conversation {
  id              String             @id @default(cuid())
  businessId      String
  contactId       String
  channelId       String
  status          ConversationStatus @default(OPEN)
  mode            ConversationMode   @default(AI)
  assignedToId    String?
  subject         String?
  externalThreadId String? // channel-side thread id where the platform exposes one
  unreadCount     Int                @default(0) // denormalized; maintained in the message-ingest transaction
  lastMessageAt   DateTime           @default(now())
  lastMessagePreview String?         @db.VarChar(300)
  resolvedAt      DateTime?
  createdAt       DateTime           @default(now())
  updatedAt       DateTime           @updatedAt

  business    Business               @relation(fields: [businessId], references: [id], onDelete: Cascade)
  contact     Contact                @relation(fields: [contactId], references: [id], onDelete: Cascade)
  channelRel  Channel                @relation(fields: [channelId], references: [id], onDelete: Restrict)
  assignedTo  User?                  @relation("ConversationAssignee", fields: [assignedToId], references: [id], onDelete: SetNull)
  messages    Message[]
  assignments ConversationAssignment[]
  events      ConversationEvent[]
  leads       Lead[]

  @@index([businessId, status, lastMessageAt]) // unified inbox: open first, recent first
  @@index([businessId, channelId, lastMessageAt]) // inbox filtered by channel
  @@index([businessId, assignedToId, status]) // "my conversations" agent view
  @@index([contactId, status]) // find-or-create open conversation for a contact
  @@index([businessId, mode, status]) // unanswered / AI-handled queues
}

model Message {
  id                String             @id @default(cuid())
  businessId        String
  conversationId    String
  channelId         String
  direction         MessageDirection
  senderType        MessageSenderType
  sentByUserId      String? // set when senderType = AGENT
  contentType       MessageContentType @default(TEXT)
  body              String?            @db.Text
  mediaUrl          String? // our storage URL — never a short-lived channel CDN URL
  mediaMimeType     String?
  mediaFileName     String?
  externalMessageId String? // Telegram message_id / Meta mid / WhatsApp wamid / widget client id
  replyToExternalId String?
  isRead            Boolean            @default(false) // for INBOUND: read by an agent
  readAt            DateTime?
  aiMetadata        Json? // model, tokens, latencyMs, knowledgeChunkIds used — AI replies only
  providerMetadata  Json? // raw channel-specific extras (reactions, delivery status)
  createdAt         DateTime           @default(now())

  business     Business     @relation(fields: [businessId], references: [id], onDelete: Cascade)
  conversation Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  channelRel   Channel      @relation(fields: [channelId], references: [id], onDelete: Restrict)
  sentBy       User?        @relation("MessageSender", fields: [sentByUserId], references: [id], onDelete: SetNull)

  // WEBHOOK DEDUPE: a redelivered webhook hits this unique constraint instead of
  // creating a second message. NULL externalMessageId (agent-typed replies created
  // before send confirmation) is exempt — MySQL treats NULLs as distinct.
  @@unique([channelId, externalMessageId])
  @@index([conversationId, createdAt]) // thread fetch, chronological + cursor pagination
  @@index([businessId, createdAt]) // reporting / retention scans
  @@index([businessId, direction, isRead]) // unread counts
}

model ConversationAssignment {
  id             String    @id @default(cuid())
  businessId     String
  conversationId String
  assignedToId   String
  assignedById   String? // null = system/auto-assignment
  note           String?   @db.Text
  unassignedAt   DateTime? // null = current assignment; set when superseded
  createdAt      DateTime  @default(now())

  conversation Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  assignedTo   User         @relation("AssignmentAssignee", fields: [assignedToId], references: [id], onDelete: Cascade)
  assignedBy   User?        @relation("AssignmentAssigner", fields: [assignedById], references: [id], onDelete: SetNull)

  @@index([conversationId, unassignedAt]) // current-assignment lookup + history
  @@index([businessId, assignedToId, unassignedAt])
}

model ConversationEvent {
  id             String                @id @default(cuid())
  businessId     String
  conversationId String
  type           ConversationEventType
  actorUserId    String? // null = system / AI / contact-triggered
  actorType      MessageSenderType     @default(SYSTEM)
  payload        Json? // { fromStatus, toStatus, fromMode, toMode, reason, leadId, … }
  createdAt      DateTime              @default(now())

  conversation Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  actor        User?        @relation(fields: [actorUserId], references: [id], onDelete: SetNull)

  @@index([conversationId, createdAt]) // conversation audit timeline
  @@index([businessId, type, createdAt]) // takeover / handover reporting
}

// ------------------------------------------------------------
// LEADS
// ------------------------------------------------------------

model Lead {
  id                  String       @id @default(cuid())
  businessId          String
  contactId           String?
  conversationId      String? // conversation the lead was qualified in, if any
  category            LeadCategory @default(OTHER)
  status              LeadStatus   @default(NEW)
  priority            LeadPriority @default(MEDIUM)
  name                String?
  email               String?
  phone               String?
  projectType         String? // free-text refinement of category, e.g. "POS for retail chain"
  description         String?      @db.Text // collected requirements summary
  budget              Decimal?     @db.Decimal(12, 2)
  budgetCurrency      String?      @db.VarChar(3) // ISO 4217, e.g. "PKR", "USD"
  expectedDeliveryDate DateTime?
  sourceChannel       ChannelType?
  assignedAgentId     String?
  qualificationData   Json? // the Q&A the AI collected (website, city, GBP?, keywords, platform…)
  lostReason          String?
  wonAt               DateTime?
  deletedAt           DateTime? // soft delete
  createdAt           DateTime     @default(now())
  updatedAt           DateTime     @updatedAt

  business      Business      @relation(fields: [businessId], references: [id], onDelete: Cascade)
  contact       Contact?      @relation(fields: [contactId], references: [id], onDelete: SetNull)
  conversation  Conversation? @relation(fields: [conversationId], references: [id], onDelete: SetNull)
  assignedAgent User?         @relation("LeadAssignee", fields: [assignedAgentId], references: [id], onDelete: SetNull)

  @@index([businessId, status, createdAt]) // pipeline board + leads-by-status report
  @@index([businessId, category, createdAt]) // leads-by-category report + filter
  @@index([businessId, assignedAgentId, status])
  @@index([businessId, sourceChannel, createdAt]) // channel ROI reporting
  @@index([contactId])
}

// ------------------------------------------------------------
// SERVICES & PORTFOLIO (AI reads these — never hardcode services in prompts)
// ------------------------------------------------------------

model Service {
  id              String          @id @default(cuid())
  businessId      String
  category        ServiceCategory @default(OTHER)
  name            String
  slug            String
  description     String          @db.Text
  technologies    Json? // string[] — e.g. ["React", "Node.js", "MongoDB"]
  startingPrice   Decimal?        @db.Decimal(12, 2)
  priceCurrency   String?         @db.VarChar(3)
  priceNote       String? // "per project" / "per month" / "starting from"
  estimatedDelivery String? // free text, e.g. "4–6 weeks" — AI quotes this verbatim, never invents
  isActive        Boolean         @default(true)
  sortOrder       Int             @default(0)
  deletedAt       DateTime? // soft delete
  createdAt       DateTime        @default(now())
  updatedAt       DateTime        @updatedAt

  business  Business    @relation(fields: [businessId], references: [id], onDelete: Cascade)
  portfolio Portfolio[]

  @@unique([businessId, slug])
  @@index([businessId, isActive, sortOrder]) // AI service lookup + admin list
  @@index([businessId, category])
}

model Portfolio {
  id          String    @id @default(cuid())
  businessId  String
  serviceId   String?
  title       String
  description String?   @db.Text
  imageUrl    String?
  projectUrl  String?
  technologies Json? // string[]
  isActive    Boolean   @default(true)
  sortOrder   Int       @default(0)
  deletedAt   DateTime?
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt

  business Business @relation(fields: [businessId], references: [id], onDelete: Cascade)
  service  Service? @relation(fields: [serviceId], references: [id], onDelete: SetNull)

  @@index([businessId, isActive, sortOrder])
  @@index([serviceId])
}

// ------------------------------------------------------------
// KNOWLEDGE BASE (RAG)
// ------------------------------------------------------------

model KnowledgeDocument {
  id         String                  @id @default(cuid())
  businessId String
  title      String
  sourceType String // "manual" | "faq" | "url" | "file"
  content    String                  @db.Text // full source text, kept for re-chunking
  status     KnowledgeDocumentStatus @default(PROCESSING)
  chunkCount Int                     @default(0)
  error      String?                 @db.Text
  deletedAt  DateTime?
  createdAt  DateTime                @default(now())
  updatedAt  DateTime                @updatedAt

  business Business        @relation(fields: [businessId], references: [id], onDelete: Cascade)
  chunks   KnowledgeChunk[]

  @@index([businessId, status])
}

model KnowledgeChunk {
  id         String   @id @default(cuid())
  businessId String
  documentId String
  chunkIndex Int // position within the document — preserves reading order
  content    String   @db.Text // the chunk text injected into prompts
  // Embedding vector as a JSON number[]. MySQL 8 has no vector type (see §2.4).
  // Dimensions must match AIConfiguration.embeddingModel (e.g. 768 for nomic-embed-text,
  // 1024+ for qwen3-embedding). Validated in the ingestion job, never in SQL.
  embedding  Json?
  tokenCount Int?
  createdAt  DateTime @default(now())

  business Business          @relation(fields: [businessId], references: [id], onDelete: Cascade)
  document KnowledgeDocument @relation(fields: [documentId], references: [id], onDelete: Cascade)

  @@unique([documentId, chunkIndex])
  @@index([businessId, documentId]) // candidate fetch for similarity search
}

// ------------------------------------------------------------
// AI CONFIGURATION
// ------------------------------------------------------------

model AIProvider {
  id           String        @id @default(cuid())
  type         AIProviderType
  name         String // "Local Ollama", "Grok (xAI)", "OpenAI"
  baseUrl      String? // Ollama: http://127.0.0.1:11434 — server-side only, never public
  // Same AES-256-GCM envelope as ChannelConfiguration.credentials; null for local Ollama.
  apiKeyCipher Json?
  isActive     Boolean       @default(true)
  createdAt    DateTime      @default(now())
  updatedAt    DateTime      @updatedAt

  configurations AIConfiguration[]

  @@index([type, isActive])
}

model AIConfiguration {
  id              String   @id @default(cuid())
  businessId      String   @unique // exactly one AI config per business
  providerId      String
  isEnabled       Boolean  @default(true)
  chatModel       String   @default("qwen3:4b")
  embeddingModel  String   @default("nomic-embed-text")
  systemPrompt    String?  @db.Text
  personality     String? // e.g. "professional, friendly, concise"
  temperature     Float    @default(0.4)
  maxTokens       Int      @default(600)
  historyLimit    Int      @default(20) // messages of history sent with each prompt
  topKChunks      Int      @default(5) // RAG chunks injected per reply
  minSimilarity   Float    @default(0.35) // below this, the AI must say it doesn't know / hand over
  autoHandoverOnLowConfidence Boolean @default(true)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  business Business   @relation(fields: [businessId], references: [id], onDelete: Cascade)
  provider AIProvider @relation(fields: [providerId], references: [id], onDelete: Restrict)

  @@index([providerId])
}

// ------------------------------------------------------------
// WEBHOOK LOG & NOTIFICATIONS
// ------------------------------------------------------------

model WebhookEvent {
  id              String             @id @default(cuid())
  businessId      String? // null until the payload is matched to a channel/business
  channelType     ChannelType
  externalEventId String? // Telegram update_id / Meta entry id + mid / WhatsApp message id
  payload         Json // RAW payload, stored before any processing — the debugging source of truth
  headers         Json?
  status          WebhookEventStatus @default(RECEIVED)
  error           String?            @db.Text
  receivedAt      DateTime           @default(now())
  processedAt     DateTime?

  business Business? @relation(fields: [businessId], references: [id], onDelete: SetNull)

  // IDEMPOTENCY: the same delivery retried by the platform hits this constraint and is
  // recorded as a no-op instead of re-processing. NULL externalEventId rows are exempt.
  @@unique([channelType, externalEventId])
  @@index([status, receivedAt]) // worker pickup + stuck-event sweeps
  @@index([businessId, receivedAt])
}

model Notification {
  id         String           @id @default(cuid())
  businessId String
  userId     String? // null = all admins/agents of the business
  type       NotificationType
  title      String
  body       String?          @db.Text
  entityType String? // "Lead" | "Conversation" | "Channel"
  entityId   String?
  isRead     Boolean          @default(false)
  readAt     DateTime?
  createdAt  DateTime         @default(now())

  business Business @relation(fields: [businessId], references: [id], onDelete: Cascade)
  user     User?    @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([businessId, isRead, createdAt]) // notification bell: unread first
  @@index([userId, isRead, createdAt])
}
```

---

## 4. Entity-relationship diagram

```mermaid
erDiagram
    User ||--o{ BusinessMembership : "is member via"
    Business ||--o{ BusinessMembership : "has members"
    Business ||--o{ Channel : "owns"
    Channel ||--|| ChannelConfiguration : "configured by"
    Business ||--o{ Contact : "owns"
    Business ||--o{ ContactIdentity : "scopes"
    Contact ||--o{ ContactIdentity : "has identities"
    Channel ||--o{ ContactIdentity : "identifies on"
    Contact ||--o{ Conversation : "participates in"
    Channel ||--o{ Conversation : "carries"
    User ||--o{ Conversation : "assigned to"
    Conversation ||--o{ Message : "contains"
    Channel ||--o{ Message : "delivered via"
    User ||--o{ Message : "sends (agent)"
    Conversation ||--o{ ConversationAssignment : "assignment history"
    User ||--o{ ConversationAssignment : "assigned / assigner"
    Conversation ||--o{ ConversationEvent : "audit trail"
    User ||--o{ ConversationEvent : "acts in"
    Contact ||--o{ Lead : "becomes"
    Conversation ||--o{ Lead : "qualifies into"
    User ||--o{ Lead : "owns (agent)"
    Business ||--o{ Lead : "owns"
    Business ||--o{ Service : "offers"
    Service ||--o{ Portfolio : "showcased by"
    Business ||--o{ Portfolio : "owns"
    Business ||--o{ KnowledgeDocument : "owns"
    KnowledgeDocument ||--o{ KnowledgeChunk : "split into"
    Business ||--o{ KnowledgeChunk : "scopes"
    AIProvider ||--o{ AIConfiguration : "powers"
    Business ||--|| AIConfiguration : "configured by"
    Business ||--o{ WebhookEvent : "receives"
    Business ||--o{ Notification : "generates"
    User ||--o{ Notification : "receives"

    Business {
        string id PK
        string slug UK
        string name
        datetime deletedAt
    }
    User {
        string id PK
        string email UK
        enum role
    }
    Contact {
        string id PK
        string businessId FK
        string email
        string phone
        datetime lastSeenAt
    }
    ContactIdentity {
        string id PK
        string businessId FK
        enum channel
        string externalId
    }
    Conversation {
        string id PK
        string businessId FK
        enum status
        enum mode
        datetime lastMessageAt
        int unreadCount
    }
    Message {
        string id PK
        string conversationId FK
        string externalMessageId
        enum direction
        datetime createdAt
    }
    Lead {
        string id PK
        string businessId FK
        enum category
        enum status
        decimal budget
    }
    KnowledgeChunk {
        string id PK
        string documentId FK
        json embedding
        int chunkIndex
    }
```

---

## 5. Per-model reference

### 5.1 User
| | |
|---|---|
| **Purpose** | Dashboard login accounts (admins and agents). Authentication is global; authorization per business is on `BusinessMembership`. |
| **Key fields** | `email` (unique), `passwordHash` (Argon2id), `role` (global fallback), `isActive`, `lastLoginAt` |
| **Indexes & why** | `@@index([role, isActive])` — admin user-management list filters by role and active state. Email needs no extra index: `@unique` creates one. |

### 5.2 Business
| | |
|---|---|
| **Purpose** | The tenant. Phase 1 has exactly one row; the schema is SaaS-ready. Holds public profile data used by the widget and AI (name, website, timezone). |
| **Key fields** | `slug` (unique, widget/SaaS routing), `timezone` (all report date boundaries), `deletedAt` (soft delete) |
| **Indexes & why** | `slug @unique` doubles as the lookup index for widget script resolution. |

### 5.3 BusinessMembership
| | |
|---|---|
| **Purpose** | Join table User ↔ Business with the per-tenant role (OWNER/ADMIN/AGENT). Every permission check reads this table. |
| **Key fields** | `businessId`, `userId`, `role` |
| **Indexes & why** | `@@unique([businessId, userId])` — one role per user per business, and the leftmost `businessId` prefix serves "list members of business". `@@index([userId])` — "which businesses can I access?" at login. |

### 5.4 Channel
| | |
|---|---|
| **Purpose** | One connected account per row: a Telegram bot, a Facebook Page, a WhatsApp number, or the website widget. |
| **Key fields** | `type`, `externalId` (bot id / Page id / phone_number_id / widget key), `status`, `lastError` |
| **Indexes & why** | `@@unique([businessId, type, externalId])` — prevents connecting the same Page/bot twice. `@@index([businessId, type, status])` — integrations settings page and health checks. |

### 5.5 ChannelConfiguration
| | |
|---|---|
| **Purpose** | Secrets and non-secret settings for a channel, kept off the `Channel` row so list queries never drag ciphertext around. |
| **Key fields** | `channelId` (unique, 1—1), `credentials` (AES-256-GCM envelope Json — §1.6), `settings` (widget color/position, allowed domains, welcome message) |
| **Indexes & why** | `channelId @unique` is the fetch path (webhook handler → channel → config). `@@index([businessId])` for settings screens. |

### 5.6 Contact
| | |
|---|---|
| **Purpose** | One human, once. Channel-agnostic profile assembled from conversations and lead qualification. |
| **Key fields** | `name`, `email`, `phone` (all optional), `language`, `firstSeenAt`, `lastSeenAt`, `deletedAt` |
| **Indexes & why** | `[businessId, lastSeenAt]` — contacts list, recent first. `[businessId, email]` and `[businessId, phone]` — **explicit matching only**: when a customer types the same email/phone on a second channel, an admin (or the customer, via a verification flow) can link identities. Similar names are **never** auto-merged (per requirements). |

### 5.7 ContactIdentity
| | |
|---|---|
| **Purpose** | Maps a channel-native ID (Telegram user id, FB PSID, WhatsApp `wa_id`, widget visitor id) to a `Contact`. This is the first lookup of every webhook. |
| **Key fields** | `channel`, `externalId`, `username`, `profileJson` |
| **Indexes & why** | `@@unique([businessId, channel, externalId])` — the identity resolution query (`businessId + channel + externalId` → contact) and the guarantee against duplicate contacts from retried webhooks. `[contactId]` — "all channels for this customer" view. |

### 5.8 Conversation
| | |
|---|---|
| **Purpose** | One thread between one contact and the business on one channel. Carries inbox state: status, AI/HUMAN mode, assignee, denormalized unread count and last-message preview so the inbox list never joins `Message` to render. |
| **Key fields** | `status`, `mode`, `assignedToId`, `unreadCount`, `lastMessageAt`, `lastMessagePreview`, `resolvedAt` |
| **Indexes & why** | `[businessId, status, lastMessageAt]` — the unified inbox query (queries doc §1). `[businessId, channelId, lastMessageAt]` — channel filter in the inbox. `[businessId, assignedToId, status]` — agent's "my open conversations". `[contactId, status]` — find-or-create the open conversation on inbound message (§5 of queries). `[businessId, mode, status]` — unanswered/AI queue counts. |

### 5.9 Message
| | |
|---|---|
| **Purpose** | Immutable record of every message in both directions, from every sender type (contact, AI, agent, system). |
| **Key fields** | `direction`, `senderType`, `contentType`, `body`, `mediaUrl` (our storage — channel CDN URLs expire), `externalMessageId`, `isRead`/`readAt`, `aiMetadata` (model/tokens/latency/chunks used) |
| **Indexes & why** | `@@unique([channelId, externalMessageId])` — webhook dedupe (§7). `[conversationId, createdAt]` — thread fetch + cursor pagination. `[businessId, direction, isRead]` — unread aggregates. `[businessId, createdAt]` — date-range reporting and retention scans. A MySQL `FULLTEXT` index on `body` is added by raw migration SQL (Prisma cannot declare it) — see queries doc §25. |

### 5.10 ConversationAssignment
| | |
|---|---|
| **Purpose** | Append-only assignment history. `Conversation.assignedToId` is the current value; this table is the audit trail (who assigned whom, when, superseded when). |
| **Key fields** | `assignedToId`, `assignedById` (null = auto), `unassignedAt` (null = current) |
| **Indexes & why** | `[conversationId, unassignedAt]` — current assignment + history per conversation. `[businessId, assignedToId, unassignedAt]` — agent workload reports. |

### 5.11 ConversationEvent
| | |
|---|---|
| **Purpose** | Audit log for everything that is not a message: takeovers, releases to AI, status changes, assignments, lead creation. Powers the conversation timeline UI and handover analytics. |
| **Key fields** | `type`, `actorUserId`, `actorType`, `payload` (from/to values, reason) |
| **Indexes & why** | `[conversationId, createdAt]` — timeline fetch. `[businessId, type, createdAt]` — "takeovers this week" reporting. |

### 5.12 Lead
| | |
|---|---|
| **Purpose** | A qualified sales opportunity, usually born inside a conversation when the AI (or an agent) completes qualification. Denormalizes name/email/phone from the contact so the pipeline stays usable if the contact record is later merged or deleted. |
| **Key fields** | `category`, `status`, `projectType`, `description`, `budget` + `budgetCurrency`, `expectedDeliveryDate`, `sourceChannel`, `assignedAgentId`, `qualificationData` (the structured Q&A), `lostReason`, `wonAt` |
| **Indexes & why** | `[businessId, status, createdAt]` — pipeline board + status report. `[businessId, category, createdAt]` — category filter/report. `[businessId, assignedAgentId, status]` — agent's lead list. `[businessId, sourceChannel, createdAt]` — channel ROI. `[contactId]` — "all leads for this customer". |

### 5.13 Service
| | |
|---|---|
| **Purpose** | The business's sellable offerings. **The AI reads services from this table at prompt-build time — services are never hardcoded in prompts or code.** |
| **Key fields** | `category`, `name`, `slug`, `description`, `technologies`, `startingPrice` (nullable — absence means "ask for requirements, never quote a number"), `estimatedDelivery`, `isActive`, `sortOrder` |
| **Indexes & why** | `@@unique([businessId, slug])`. `[businessId, isActive, sortOrder]` — the exact AI/admin service lookup. `[businessId, category]` — admin filtering. |

### 5.14 Portfolio
| | |
|---|---|
| **Purpose** | Proof items the AI may reference and the admin can attach to services. The AI may only cite portfolio rows that exist here — never invented projects. |
| **Key fields** | `title`, `description`, `imageUrl`, `projectUrl`, `serviceId` (nullable) |
| **Indexes & why** | `[businessId, isActive, sortOrder]` — display/AI lookup. `[serviceId]` — per-service proof. |

### 5.15 KnowledgeDocument
| | |
|---|---|
| **Purpose** | A unit of business knowledge (company info, FAQ set, policy page, pasted text, imported URL/file) with ingestion status. `content` is kept whole so re-chunking with a new strategy never needs the original source again. |
| **Key fields** | `sourceType`, `content`, `status` (PROCESSING/READY/FAILED), `chunkCount` |
| **Indexes & why** | `[businessId, status]` — knowledge-base admin list + "only READY documents feed retrieval". |

### 5.16 KnowledgeChunk
| | |
|---|---|
| **Purpose** | A ~300–500-token slice of a document plus its embedding vector — the actual unit of RAG retrieval. Chunking strategy: split on headings/paragraphs first, then sliding window with ~50-token overlap; one FAQ Q&A = one chunk, never split. |
| **Key fields** | `chunkIndex`, `content`, `embedding` (Json `number[]`, see §2.4), `tokenCount` |
| **Indexes & why** | `@@unique([documentId, chunkIndex])` — idempotent re-ingestion (delete + recreate per document in a transaction). `[businessId, documentId]` — the candidate fetch before in-app cosine ranking. There is deliberately **no index on `embedding`** — MySQL cannot index vectors; the pre-filter keeps candidate sets small (queries doc §23 covers scale limits). |

### 5.17 AIProvider
| | |
|---|---|
| **Purpose** | A pluggable inference backend: local Ollama (default), Grok/xAI, OpenAI, Anthropic, or any OpenAI-compatible custom endpoint. Global (not per-business) because one Ollama server serves all tenants. |
| **Key fields** | `type`, `baseUrl` (server-side only), `apiKeyCipher` (envelope; null for Ollama) |
| **Indexes & why** | `[type, isActive]` — provider picker in admin. |

### 5.18 AIConfiguration
| | |
|---|---|
| **Purpose** | Per-business AI behavior: model, system prompt, personality, temperature, RAG parameters, and the low-confidence handover switch. |
| **Key fields** | `businessId` (unique — exactly one per business), `chatModel` (default `qwen3:4b`), `embeddingModel`, `topKChunks`, `minSimilarity`, `historyLimit` |
| **Indexes & why** | `businessId @unique` is the only lookup path (every AI reply loads it once, then it is cached in Redis). |

### 5.19 WebhookEvent
| | |
|---|---|
| **Purpose** | Raw, append-only log of every inbound webhook delivery, written **before** processing. Debugging source of truth and the idempotency gate. |
| **Key fields** | `channelType`, `externalEventId`, `payload` (raw Json), `status`, `error`, `processedAt` |
| **Indexes & why** | `@@unique([channelType, externalEventId])` — retried deliveries collide here and are dropped as duplicates (queries doc §24). `[status, receivedAt]` — BullMQ worker pickup and stuck-event sweeps. Hard-deleted by the retention job (default 30 days). |

### 5.20 Notification
| | |
|---|---|
| **Purpose** | In-app notifications for admins/agents (new lead, takeover requested, assignment, channel error). Telegram admin alerts are a channel send, not a row here — this table is the dashboard bell. |
| **Key fields** | `userId` (null = whole business), `type`, `entityType`/`entityId` (deep link target), `isRead` |
| **Indexes & why** | `[businessId, isRead, createdAt]` and `[userId, isRead, createdAt]` — unread-first bell queries for business-wide and personal notifications. |

---

## 6. Enums (complete list)

| Enum | Values | Used by |
|---|---|---|
| `UserRole` | ADMIN, AGENT | `User.role` |
| `MembershipRole` | OWNER, ADMIN, AGENT | `BusinessMembership.role` |
| `ChannelType` | TELEGRAM, FACEBOOK, WHATSAPP, WEBSITE | `Channel`, `ContactIdentity`, `Lead.sourceChannel`, `WebhookEvent` |
| `ChannelStatus` | ACTIVE, INACTIVE, ERROR | `Channel.status` |
| `ConversationStatus` | OPEN, PENDING, RESOLVED | `Conversation.status` |
| `ConversationMode` | AI, HUMAN | `Conversation.mode` |
| `MessageDirection` | INBOUND, OUTBOUND | `Message.direction` |
| `MessageSenderType` | CONTACT, AI, AGENT, SYSTEM | `Message.senderType`, `ConversationEvent.actorType` |
| `MessageContentType` | TEXT, IMAGE, AUDIO, VIDEO, DOCUMENT, LOCATION, STICKER, TEMPLATE, SYSTEM | `Message.contentType` |
| `LeadCategory` | ON_PAGE_SEO, OFF_PAGE_SEO, TECHNICAL_SEO, LOCAL_SEO, MERN_DEVELOPMENT, PHP_DEVELOPMENT, REACT_DEVELOPMENT, REACT_NATIVE_DEVELOPMENT, FLUTTER_DEVELOPMENT, OTHER | `Lead.category` |
| `LeadStatus` | NEW, CONTACTED, QUALIFIED, PROPOSAL_SENT, IN_PROGRESS, WON, LOST | `Lead.status` |
| `LeadPriority` | LOW, MEDIUM, HIGH, URGENT | `Lead.priority` |
| `ServiceCategory` | ON_PAGE_SEO, OFF_PAGE_SEO, TECHNICAL_SEO, LOCAL_SEO, WEB_DEVELOPMENT, MOBILE_DEVELOPMENT, CUSTOM_SOFTWARE, OTHER | `Service.category` |
| `KnowledgeDocumentStatus` | PROCESSING, READY, FAILED | `KnowledgeDocument.status` |
| `AIProviderType` | OLLAMA, OPENAI, GROK, ANTHROPIC, CUSTOM | `AIProvider.type` |
| `ConversationEventType` | CREATED, MESSAGE_RECEIVED, AI_REPLIED, TAKEOVER_REQUESTED, TAKEN_OVER, RELEASED_TO_AI, ASSIGNED, UNASSIGNED, STATUS_CHANGED, LEAD_CREATED, NOTE_ADDED | `ConversationEvent.type` |
| `WebhookEventStatus` | RECEIVED, PROCESSING, PROCESSED, FAILED, DUPLICATE | `WebhookEvent.status` |
| `NotificationType` | NEW_LEAD, TAKEOVER_REQUESTED, HUMAN_MESSAGE_WAITING, CONVERSATION_ASSIGNED, CHANNEL_ERROR, SYSTEM | `Notification.type` |

> **Lead pipeline semantics:** `NEW → CONTACTED → QUALIFIED → PROPOSAL_SENT → IN_PROGRESS → WON`, with `LOST` reachable from any stage (always capture `lostReason`). The AI creates leads at `QUALIFIED` when it completes the qualification question set, or `NEW` when a customer shows buying intent but the Q&A is incomplete — an agent upgrades them.

---

## 7. Cascading & delete rules

| Relation | onDelete | Why |
|---|---|---|
| Business → all tenant tables | `Cascade` | Deleting a tenant removes its data completely (SaaS off-boarding / GDPR-style erasure). Soft delete (`deletedAt`) is the normal path; hard cascade is the final purge. |
| Contact → ContactIdentity, Conversation | `Cascade` | Identities and threads are meaningless without the contact. (Contact deletion itself is soft first.) |
| Conversation → Message, ConversationAssignment, ConversationEvent | `Cascade` | The thread owns its contents and audit trail. |
| KnowledgeDocument → KnowledgeChunk | `Cascade` | Chunks are derived data; re-ingestion replaces them wholesale. |
| Channel → Conversation, Message | `Restrict` | **Deliberate:** you cannot delete a channel that carries conversation history. Disconnect = `status INACTIVE`; history survives. |
| Channel → ChannelConfiguration, ContactIdentity | `Cascade` | Config and identity mappings are channel-scoped derived data. (Only reachable once Restrict above permits channel deletion, i.e. no conversations exist.) |
| User → Conversation.assignedTo, Lead.assignedAgent, Message.sentBy | `SetNull` | Removing an agent must not delete business history; work simply becomes unassigned. Authorship of past messages is preserved via `ConversationEvent` payloads. |
| Lead → Contact, Conversation | `SetNull` | A lead outlives a merged/deleted contact or a purged conversation; its denormalized name/email/phone keep it usable. |
| Portfolio → Service | `SetNull` | Deleting a service must not delete proof items. |
| AIConfiguration → AIProvider | `Restrict` | Cannot delete a provider that businesses are configured to use. |
| WebhookEvent → Business | `SetNull` | The raw log survives tenant purge for platform-level debugging (payloads contain no credentials). |

---

## 8. Unique constraints (complete list)

| Constraint | Guards against |
|---|---|
| `User.email @unique` | Duplicate login accounts |
| `Business.slug @unique` | Widget embed / subdomain collisions |
| `BusinessMembership @@unique([businessId, userId])` | Two roles for one user in one business |
| `Channel @@unique([businessId, type, externalId])` | Connecting the same bot/Page/number twice |
| `ChannelConfiguration.channelId @unique` | More than one config per channel |
| `ContactIdentity @@unique([businessId, channel, externalId])` | Duplicate contacts from retried webhooks; two contacts claiming one channel identity |
| `Message @@unique([channelId, externalMessageId])` | Duplicate messages from at-least-once webhook delivery |
| `Service @@unique([businessId, slug])` | Duplicate service URLs/names per business |
| `KnowledgeChunk @@unique([documentId, chunkIndex])` | Partial/duplicate chunk ingestion |
| `AIConfiguration.businessId @unique` | Conflicting AI settings per business |
| `WebhookEvent @@unique([channelType, externalEventId])` | Processing the same platform delivery twice |

---

## 9. Seed data plan (`prisma/seed.ts`)

Run order matters (FK dependencies). All seed steps are **idempotent** — `upsert` on the unique keys above — so `npx prisma db seed` is safe to re-run.

1. **AIProvider — Ollama (default).** `upsert` on a fixed id: `{ type: OLLAMA, name: "Local Ollama", baseUrl: env("OLLAMA_BASE_URL") ?? "http://127.0.0.1:11434", apiKeyCipher: null }`. Optionally also seed inactive placeholder rows for GROK and OPENAI (no keys) so the admin provider picker is not empty.
2. **Business — the default business.** Placeholder values the owner edits in Settings: name `"Your Business Name"`, slug `"default"`, timezone `"Asia/Karachi"`. (Slug `default` is what the first widget embed uses.)
3. **Admin user (placeholder, must change on first login).** Email from `SEED_ADMIN_EMAIL` (default `admin@example.com`), password from `SEED_ADMIN_PASSWORD` env — **hashed with Argon2id in the seed script, never committed, never a literal in source**. If the env var is absent the seed prints a generated one-time password to the console once. Create the `BusinessMembership` with role `OWNER`.
4. **AIConfiguration for the default business.** Provider = Ollama row, `chatModel: "qwen3:4b"`, `embeddingModel: "nomic-embed-text"`, temperature 0.4, `topKChunks: 5`, `minSimilarity: 0.35`, `historyLimit: 20`, and a starter system prompt that: introduces the assistant as the business's support/sales assistant, forbids inventing prices/guarantees/rankings/testimonials/projects, instructs natural one-or-two-questions-at-a-time qualification, and defines the human-handover triggers.
5. **Channels (inactive shells, no credentials).** One row per type — TELEGRAM, FACEBOOK, WHATSAPP, WEBSITE — `status: INACTIVE`, so the Integrations page renders real rows to configure. The WEBSITE channel's `settings` seed: `{ color: "#2563eb", position: "bottom-right", welcomeMessage: "Hi! How can I help you today?", allowedDomains: [] }`.
6. **Services — development (12 from the platform brief).** All `isActive: true`, `startingPrice: null` (the owner sets prices; the AI must never quote an unseeded number), `estimatedDelivery: null` until set:
   MERN Stack Development, PHP Development, React Development, Next.js Development, React Native Applications, Flutter Applications, Android Applications, iOS Applications, Custom Software Development, POS Systems, Inventory Management Systems, API Development.
   Categories: MERN/React/Next.js → `WEB_DEVELOPMENT`; PHP → `WEB_DEVELOPMENT`; React Native/Flutter/Android/iOS → `MOBILE_DEVELOPMENT`; Custom Software/POS/Inventory → `CUSTOM_SOFTWARE`; API Development → `WEB_DEVELOPMENT`. Descriptions seeded from the business brief (stacks and deliverables), `technologies` arrays filled (e.g. MERN → `["MongoDB","Express.js","React.js","Node.js","REST APIs"]`; POS → `["React","Node.js","MySQL","Barcode/QR","Receipt Printing"]`).
7. **Services — SEO & marketing (from the business profile).**
   - **On-Page SEO** (`ON_PAGE_SEO`) — keyword research, meta/heading optimization, internal linking, image SEO, URL structure, search-intent optimization.
   - **Off-Page SEO** (`OFF_PAGE_SEO`) — backlink building, guest posting, directory submissions, competitor backlink analysis, outreach campaigns.
   - **Technical SEO** (`TECHNICAL_SEO`) — technical audits, Search Console setup, sitemap/robots.txt, indexing fixes, Core Web Vitals, speed, schema markup.
   - **Local SEO** (`LOCAL_SEO`) — Google Maps/local pack visibility, local keywords, location landing pages, local backlinks, competitor analysis.
   - **Google Business Profile Optimization** (`LOCAL_SEO`) — GBP setup/optimization, categories, photos, posts, review strategy, NAP consistency.
   - **Backlink & Guest Posting Packages** (`OFF_PAGE_SEO`) — packaged link-building campaigns (the package tiers are separate Service rows if the owner sells multiple tiers: e.g. "Guest Posting — Starter", each with its own slug).
   - **Citation Building** (`LOCAL_SEO`) — directory/citation creation and NAP cleanup.
8. **KnowledgeDocuments (starter set, status READY after ingestion job runs).**
   - "Company Overview" (manual) — what the business does, the three service categories, contact channels. Placeholder text the owner replaces.
   - "Services FAQ" (faq) — one Q&A per major service category, phrased as customers ask them.
   - "How We Work" (manual) — process: discovery → proposal → development → delivery → support; explicitly states that timelines and prices are confirmed in a written proposal (this is the document that stops the AI inventing either).
   - "Lead Qualification Guide" (manual) — the per-category question sets (SEO / Local SEO / Software / Mobile) from the business profile, so qualification behavior is data, not code.
9. **NOT seeded:** contacts, conversations, messages, leads, webhook events, notifications — the database starts empty of customer data. Portfolio rows are also left empty (the owner adds real projects; seeded fake portfolio would violate the never-invent-projects rule).

### Seed verification checklist
- [ ] `prisma migrate dev` applies cleanly on an empty MySQL 8 database
- [ ] `prisma db seed` runs twice in a row without unique-constraint errors
- [ ] Admin can log in and sees 1 business, 4 inactive channels, 19 services, 1 AI configuration
- [ ] Knowledge ingestion job moves all 4 starter documents to `READY` with `chunkCount > 0`
