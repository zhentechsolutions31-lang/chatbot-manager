# 03 — System Architecture

**Product:** Unified Multi-Channel AI Business Chatbot Platform
**Stack:** Next.js (App Router) + TypeScript · MySQL + Prisma · Redis + BullMQ · Ollama (Qwen3 4B) behind a provider abstraction · VPS + Nginx

---

## 1. Architecture Principles

1. **Channels are adapters, not silos.** Telegram, Messenger, WhatsApp, and the website widget each translate their platform's payloads into one normalized internal format. Nothing downstream knows or cares which platform a message came from.
2. **The AI engine is a single, channel-independent service.** Context building, RAG retrieval, intent detection, lead extraction, and handover decisions live in exactly one place.
3. **Webhooks are thin; workers are thick.** Webhook endpoints verify, persist, enqueue, and acknowledge — fast. All slow work (AI inference, outbound sends, notifications) happens in BullMQ workers with retries.
4. **Everything is tenant-scoped.** Every business-owned row carries `businessId`; every query filters by it. Single-business today, SaaS tomorrow, same code.
5. **Data is the product's memory.** Services and knowledge live in MySQL and are edited in the dashboard. Prompts contain structure and rules — never the catalogue.
6. **Secrets never leave the server.** Channel tokens and provider keys are encrypted at rest, decrypted only in server-side modules, and never serialized to the client.
7. **Failure is a designed state.** AI down, channel API down, duplicate webhooks — each has an explicit, logged, recoverable behaviour.

---

## 2. High-Level Architecture

```mermaid
flowchart TB
    subgraph Customers["Customers"]
        TG_C[Telegram user]
        FB_C[Messenger user]
        WA_C[WhatsApp user]
        WEB_C[Website visitor]
    end

    subgraph Channels["Channel Platforms"]
        TG[Telegram Bot API]
        FB[Meta Messenger Platform]
        WA[WhatsApp Business Cloud API]
        WIDGET[Website Chat Widget<br/>public/widget.js]
    end

    subgraph App["Next.js Application (VPS, behind Nginx + HTTPS)"]
        WH[Webhook Endpoints<br/>/api/webhooks/telegram<br/>/api/webhooks/facebook<br/>/api/webhooks/whatsapp<br/>/api/widget/*]
        ADAPTERS[Channel Adapters<br/>verify → normalize → dedupe]
        API[Dashboard & Internal APIs<br/>inbox · contacts · leads · services · settings]
        UI[Admin Dashboard UI<br/>Overview · Inbox · Contacts · Leads<br/>Services · Knowledge · Settings]
        CORE[Core Services<br/>Conversations · Contacts/Identity<br/>Leads · Notifications]
        AI[AI Engine<br/>context · RAG · intent · qualification · handover]
        PROVIDERS[AI Provider Abstraction]
    end

    subgraph Workers["Background Workers (BullMQ)"]
        W_MSG[Message Processing Worker]
        W_AI[AI Reply Worker]
        W_SEND[Channel Send Worker]
        W_NOTIF[Notification Worker]
    end

    subgraph Data["Data & Infrastructure"]
        MYSQL[(MySQL 8<br/>Prisma ORM)]
        REDIS[(Redis<br/>queues · rate limits · locks)]
        OLLAMA[Ollama — private only<br/>Qwen3 4B]
        HOSTED[Hosted AI APIs<br/>Groq · Gemini · OpenRouter · Grok]
    end

    TG_C --> TG
    FB_C --> FB
    WA_C --> WA
    WEB_C --> WIDGET

    TG -->|webhook| WH
    FB -->|webhook| WH
    WA -->|webhook| WH
    WIDGET -->|HTTPS API| WH

    WH --> ADAPTERS
    ADAPTERS -->|enqueue| REDIS
    REDIS --> W_MSG
    W_MSG --> CORE
    CORE --> MYSQL
    CORE -->|AI mode| W_AI
    W_AI --> AI
    AI --> MYSQL
    AI --> PROVIDERS
    PROVIDERS --> OLLAMA
    PROVIDERS --> HOSTED
    W_AI -->|reply job| W_SEND
    CORE -->|agent reply| W_SEND
    W_SEND -->|channel send API| TG
    W_SEND --> FB
    W_SEND --> WA
    W_SEND --> WIDGET
    CORE --> W_NOTIF
    W_NOTIF -->|admin alerts| TG

    UI --> API
    API --> CORE
    API --> MYSQL
```

**Reading the diagram:** customers only ever touch their channel platform. The Next.js app receives webhooks, normalizes them, and queues work. Workers drive the core services and the AI engine. The dashboard is a client of the same internal APIs — there is no separate "admin backend" with different rules.

---

## 3. Component Breakdown

### 3.1 Next.js Application

| Component | Responsibility |
|---|---|
| **App Router UI** (`src/app/dashboard`, `inbox`, `contacts`, `leads`, `services`, `knowledge-base`, `integrations`, `settings`) | Admin dashboard pages; server components for data-heavy views, client components for the live inbox |
| **API routes** (`src/app/api`) | Dashboard APIs, widget APIs, webhook endpoints; thin orchestration over modules/services — no business logic in handlers |
| **Auth** (`src/lib/auth.ts`) | Admin/agent sessions, password hashing, RBAC checks, tenant resolution from session |
| **Validation** (`src/lib/validation`) | Zod schemas shared by forms and API routes; every inbound payload is validated |

### 3.2 Channel Webhook Adapters (`src/modules/{telegram,facebook,whatsapp,website-chat}`)

Each adapter owns exactly four jobs:

1. **Verify** the request is genuinely from the platform (signature/secret checks — see §9).
2. **Normalize** the platform payload into the internal message format (§5.1).
3. **Deduplicate** using the platform's event/message ID (stored in `WebhookEvent`).
4. **Hand off** — persist + enqueue; never call the AI or a send API inline.

Each adapter also owns the **outbound** side: translating an internal outbound message into the platform's send API call (including channel specifics such as WhatsApp template fallback outside the 24h window).

| Adapter | Inbound | Outbound | Platform specifics owned by the adapter |
|---|---|---|---|
| Telegram (Telegraf) | Bot API webhook | `sendMessage` etc. | Chat ID mapping, bot commands (`/start`), admin alert chat |
| Facebook Messenger | Meta webhook (Page subscription) | Send API | PSID mapping, `X-Hub-Signature-256` verification, messaging-policy windows |
| WhatsApp Cloud API | Meta webhook | Messages API | WABA/phone-number IDs, 24h window logic, template messages, media handling |
| Website widget | Widget REST API (session-based) | Widget polling/streaming response channel | Public business key, domain allow-list, visitor session identity |

### 3.3 Message Pipeline (Core)

The pipeline is the heart of the system. It is implemented by the conversations/contacts modules plus BullMQ workers:

```
Webhook → Verify → Normalize → Dedupe → Persist (Message + WebhookEvent)
        → Resolve Contact/Identity → Attach to Conversation
        → Decide handler (AI vs HUMAN vs assigned agent)
        → [AI] Build context → RAG retrieve → Provider call → Post-process
                 (intent, lead extraction, handover check)
        → Persist AI message → Enqueue channel send → Deliver
        → [HUMAN] Notify/flag in inbox; agent reply follows the same send path
```

### 3.4 AI Engine (`src/modules/ai`)

Channel-independent service with these sub-responsibilities:

| Sub-component | Responsibility |
|---|---|
| **Context builder** | Assembles: system prompt (per-business config), retrieved knowledge chunks, current service data, bounded conversation history, contact/lead state |
| **Provider layer** | Calls the configured provider through the common interface (§7); handles timeouts, retries, and fallback order |
| **Intent & qualification** | Detects service intent, tracks which qualification fields are known/missing per category, decides the next natural question |
| **Lead extraction** | When qualification thresholds are met (or an agent requests it), creates/updates a Lead linked to contact + conversation |
| **Handover policy** | Evaluates takeover triggers (explicit request, custom quote, complexity, low confidence, repeated failure) and flips conversation handling mode + notifies |
| **Response guardrails** | Enforces "never invent prices/guarantees/testimonials"; grounds answers in retrieved data; produces a safe fallback when grounding is absent |

### 3.5 RAG (Knowledge Retrieval)

- Knowledge documents (admin-managed) are chunked and indexed for retrieval (keyword/full-text search in MySQL for v1; the retrieval interface is designed so a vector store can replace it without touching the AI engine).
- Per question, the engine retrieves the top relevant chunks for that `businessId` and injects them as context with an instruction to answer only from provided material.
- Services are retrieved the same way from the `Service` table — always current, never hard-coded.

### 3.6 Background Workers (BullMQ)

| Queue / Worker | Jobs | Why separate |
|---|---|---|
| `message-processing` | Persist normalized events, resolve contacts, attach to conversations | Keeps webhooks fast and idempotent under platform retries |
| `ai-reply` | Context build, provider call, lead extraction, handover evaluation | AI inference is slow and variable; must never block a webhook or an HTTP request |
| `channel-send` | Deliver outbound messages via channel APIs | Per-channel rate limits and retries are isolated; one failing channel never blocks others |
| `notifications` | Admin alerts (in-app, Telegram admin chat), lead notifications | Non-critical path; safe to retry/delay |
| `maintenance` (scheduled) | Stale-conversation flags, token health checks, cleanup | Keeps time-based logic out of request paths |

### 3.7 Data Stores

| Store | Holds | Notes |
|---|---|---|
| **MySQL 8** (via Prisma) | All business data: users, businesses, channels, contacts, identities, conversations, messages, leads, services, knowledge, AI config, events, notifications | Single source of truth; migrations only |
| **Redis** | BullMQ queues, rate-limit counters, short-lived locks, widget session cache | Never the source of truth for business data |
| **Filesystem/object storage** (later) | Portfolio images, knowledge attachments | Referenced by URL from MySQL |

---

## 4. Message Flow — Sequence

### 4.1 Incoming customer message (AI-handled)

```mermaid
sequenceDiagram
    autonumber
    participant C as Customer
    participant P as Channel Platform<br/>(Telegram/Meta/WhatsApp/Widget host)
    participant WH as Webhook Endpoint
    participant AD as Channel Adapter
    participant Q as Redis / BullMQ
    participant W as Message Worker
    participant DB as MySQL
    participant AIW as AI Reply Worker
    participant AI as AI Engine
    participant LLM as AI Provider<br/>(Ollama default)
    participant SW as Send Worker

    C->>P: Sends message
    P->>WH: Webhook POST (signed)
    WH->>AD: Verify signature / secret
    AD->>AD: Normalize to internal format + dedupe key
    AD->>DB: Store WebhookEvent (raw + dedupe key)
    AD->>Q: Enqueue message-processing job
    WH-->>P: 200 OK (fast ack)
    Q->>W: Process job
    W->>DB: Resolve Contact + Identity, find/create Conversation
    W->>DB: Persist Message
    alt Conversation in HUMAN mode
        W->>DB: Flag unanswered; notify assigned agent
    else Conversation in AI mode
        W->>Q: Enqueue ai-reply job
        Q->>AIW: Run AI reply
        AIW->>AI: Generate response (conversationId)
        AI->>DB: Load history + services + knowledge (RAG)
        AI->>LLM: Chat completion (context + rules)
        LLM-->>AI: Response (+ intent/lead signals)
        AI->>DB: Update lead state / create Lead if qualified
        alt Handover trigger detected
            AI->>DB: Set handling mode = HUMAN, store event
            AI->>Q: Enqueue admin notification
        else Normal reply
            AI->>DB: Persist outbound Message
            AI->>Q: Enqueue channel-send job
            Q->>SW: Deliver
            SW->>P: Channel Send API call
            P-->>C: AI reply delivered
        end
    end
```

### 4.2 Human reply from the dashboard

```mermaid
sequenceDiagram
    participant A as Agent (Dashboard)
    participant API as Next.js API
    participant DB as MySQL
    participant Q as Redis / BullMQ
    participant SW as Send Worker
    participant P as Channel Platform
    participant C as Customer

    A->>API: POST reply (conversationId, text)
    API->>API: Auth + RBAC + tenant check + Zod validation
    API->>DB: Persist Message (sender = AGENT)
    API->>Q: Enqueue channel-send job
    API-->>A: 200 OK (message shown optimistically as sending)
    Q->>SW: Deliver
    SW->>P: Channel Send API call
    P-->>C: Reply delivered on original channel
    SW->>DB: Update delivery status from platform response
```

**Key property of both flows:** the send path is identical for AI and humans. Takeover is therefore trivially safe — flipping the handling mode changes *who authors* the next message, not *how* messages are stored or delivered.

---

## 5. Normalized Channel Message Format

Every adapter converts platform payloads into this internal shape before persistence:

```ts
// Conceptual shape (see docs/04-DATABASE-SCHEMA.md and docs/06-API-SPEC.md for the full contract)
interface NormalizedInboundMessage {
  businessId: string;            // resolved from channel configuration
  channel: 'TELEGRAM' | 'FACEBOOK' | 'WHATSAPP' | 'WEBSITE';
  externalMessageId: string;     // platform message ID — dedupe key (with channel)
  externalConversationId: string;// platform thread/chat identifier
  externalSenderId: string;      // Telegram user id / PSID / WhatsApp id / widget session id
  senderDisplayName?: string;
  type: 'TEXT' | 'IMAGE' | 'FILE' | 'AUDIO' | 'VIDEO' | 'LOCATION' | 'OTHER';
  text?: string;
  mediaUrl?: string;             // platform-hosted reference, fetched/proxied per channel rules
  sentAt: Date;                  // platform timestamp where available
  rawPayload: unknown;           // original JSON, stored on WebhookEvent for audit/debugging
}
```

**Why normalize:** the inbox UI, conversation logic, AI context builder, lead extraction, and analytics all operate on one shape. Adding a fifth channel later means writing one adapter — zero changes to the core. Platform quirks (WhatsApp's nested `entry/changes` payload, Telegram's `update_id`, Meta's PSID scoping) stay inside the adapter that understands them.

---

## 6. Multi-Tenancy Design

### 6.1 Model

- `Business` is the tenant. `User` joins a business via `BusinessMembership` with a role.
- Every tenant-owned model carries `businessId`: Channel, ChannelConfiguration, Contact, ContactIdentity, Conversation, Message, Lead, Service, Portfolio, KnowledgeDocument, AIConfiguration, AIProvider config, Notification, WebhookEvent.
- Channel configurations are per-business: Business A's Telegram bot token can never receive or send for Business B, because inbound webhooks resolve the tenant **from the channel configuration that the platform credential maps to**, never from client-supplied input.

### 6.2 Isolation rules

1. **Tenant resolution is server-side only** — from the admin session (dashboard APIs) or from the matched channel configuration (webhooks/widget). A `businessId` in a request body is never trusted.
2. **Every repository/service query includes `businessId`** in its `where` clause. Composite indexes lead with `businessId` (see `docs/04-DATABASE-SCHEMA.md`).
3. **Widget public key ≠ tenant secret.** The widget identifies a business with a public, domain-restricted key; it grants no data access beyond that business's widget conversations.
4. **Cross-tenant IDs are indistinguishable from non-existent IDs** — lookups by ID always also filter by tenant, returning 404 rather than leaking existence.
5. **Uniqueness is per-tenant where the domain requires it** (e.g., a channel identity is unique per business + channel, not globally), so two businesses can serve the same customer independently.

### 6.3 SaaS evolution path

Because tenancy is enforced in data and access control from v1, the SaaS step later adds only: public signup/onboarding UI, plan/billing, and per-tenant provider quotas. No schema or pipeline redesign is required.

---

## 7. AI Provider Abstraction

### 7.1 Interface

```ts
// Conceptual interface (full spec in docs/08-AI-ENGINE.md)
interface AIProvider {
  id: 'ollama' | 'groq' | 'gemini' | 'openrouter' | 'grok';
  chat(input: {
    systemPrompt: string;
    messages: { role: 'user' | 'assistant'; content: string }[];
    model: string;
    temperature: number;
    maxTokens: number;
    timeoutMs: number;
  }): Promise<{ text: string; usage?: unknown; latencyMs: number }>;
  healthCheck(): Promise<boolean>;
}
```

### 7.2 Rules

- **Configuration is data**: provider, model, endpoint, and (encrypted) API key live in `AIConfiguration`/`AIProvider` rows per business. Switching Ollama → Groq is a settings change, not a deploy.
- **Default**: Ollama with Qwen3 4B, called over the private network only.
- **Hosted options**: Groq, Google Gemini free tier, OpenRouter free models, xAI Grok — all behind the same interface; free-tier rate limits are handled by queue backpressure + retry, not by special-case code.
- **Fallback**: a per-business ordered fallback list may be configured. On timeout/error the engine tries the next provider; if all fail, the graceful-degradation path runs (polite customer message + conversation flagged for a human + error logged). The engine never fabricates a response when providers fail.
- **No channel coupling**: channel modules import nothing from provider code. Only the AI engine talks to providers.

---

## 8. Folder Structure

```
src/
  app/
    dashboard/            # Overview + admin shell
    inbox/                # Unified inbox UI
    contacts/
    leads/
    services/
    knowledge-base/
    integrations/         # Channel connection UI
    settings/             # General / Channels / AI settings
    api/                  # REST + webhook route handlers (thin)
  components/
    dashboard/
    inbox/
    chat-widget/          # Widget-facing components (preview/admin)
    forms/
    ui/                   # shadcn/ui primitives
  lib/
    prisma.ts             # Prisma client singleton
    auth.ts               # Sessions, RBAC, tenant resolution
    crypto.ts             # Secret encryption/decryption (server-only)
    validation/           # Zod schemas
    queue.ts              # BullMQ queue registration
  modules/
    ai/                   # AI engine: context, RAG, intent, leads, handover, providers/
    telegram/             # Telegraf adapter (webhook + send)
    facebook/             # Messenger adapter
    whatsapp/             # WhatsApp Cloud API adapter
    website-chat/         # Widget session + message service
    contacts/             # Contacts + identity resolution
    conversations/        # Conversation lifecycle, assignment, events
    leads/                # Lead CRUD, export, notifications trigger
    notifications/        # In-app + admin-channel notifications
  services/               # Cross-module application services (orchestration)
  types/                  # Shared TypeScript types (incl. normalized message format)
prisma/
  schema.prisma
  migrations/
public/
  widget.js               # Embeddable widget loader (no secrets, public business key only)
workers/                  # BullMQ worker entrypoints (may live under src/workers per tooling)
```

**Module boundary rule:** modules may call `services/` and `lib/`; channel modules may call `conversations`/`contacts` services through the pipeline; only `modules/ai` may call AI providers; only adapters may call channel platform APIs.

---

## 9. Security Architecture (Summary — full detail in `docs/10-SECURITY.md`)

| Concern | Mechanism |
|---|---|
| Webhook authenticity | Telegram: secret token header. Meta/WhatsApp: `X-Hub-Signature-256` HMAC verification against the app secret. Widget: public key + domain allow-list + rate limits |
| Secret storage | Channel tokens & provider keys encrypted at rest (server-side key), write-only in settings UI, never returned by any API |
| Ollama exposure | Bound to localhost/private interface; only the app server calls it; Nginx never proxies it publicly |
| Admin access | Hashed passwords, session-based auth, RBAC (Admin/Agent), tenant checks on every route |
| Input safety | Zod validation on all APIs; rate limiting on public endpoints; CSRF protection on state-changing dashboard routes where applicable |
| Auditability | `WebhookEvent` (raw inbound), `ConversationEvent` (assignments, takeovers, status changes), structured logs without secrets |

---

## 10. Scaling Considerations

| Bottleneck | Today (v1) | Scale path |
|---|---|---|
| **AI inference** | Single Ollama host, Qwen3 4B; BullMQ queue absorbs bursts | Add Ollama hosts / larger models; shift selected tenants to hosted providers; per-tenant provider config already supports this |
| **Webhook spikes** | Fast ack + queue; workers scale by adding processes | Horizontal worker scaling; per-channel queues already isolate load |
| **MySQL** | Composite indexes led by `businessId`; cursor pagination in inbox | Read replicas for analytics; archive old messages; the schema avoids cross-tenant hot spots |
| **Redis** | Queues + rate limits on one instance | Redis persistence on; cluster only when queue volume demands |
| **Next.js app** | Single VPS process behind Nginx | Stateless app → multiple instances behind the same Nginx/load balancer; sessions and jobs already externalized |
| **Widget traffic** | Lightweight loader; session API rate-limited | CDN-serve `widget.js`; cache headers; API remains origin-only |

**Deliberate v1 simplifications** (safe to defer because the seams are in place): MySQL full-text retrieval instead of a vector database; in-app + Telegram notifications instead of email/SMS; single-region deployment.

---

## 11. Key Architectural Decisions & Rationale

| # | Decision | Rationale |
|---|---|---|
| D1 | **Separate BullMQ workers for AI replies and sends** | AI inference takes seconds and varies wildly; channel APIs rate-limit independently. Inline processing would blow webhook timeouts (Meta expects a fast 200), duplicate work on platform retries, and let one slow channel stall all others. Queues give retries, backoff, and independent scaling. |
| D2 | **Normalized channel message format** | Four platforms = four payload shapes, four ID schemes, four delivery semantics. Normalizing at the edge keeps the inbox, AI, CRM, and analytics platform-blind and makes future channels an adapter-only change. |
| D3 | **Ollama is never publicly exposed** | A public LLM endpoint is free compute for anyone who finds it and a data-leak risk. Ollama binds to localhost/private networking; the only caller is the app server on the same host/network. |
| D4 | **Provider abstraction instead of hard-coding Ollama (or any vendor)** | Free tiers, model quality, and pricing change constantly (Groq/Gemini/OpenRouter/Grok). The business must be able to switch per tenant from settings. Channels and conversation logic stay untouched. |
| D5 | **Services & knowledge in the database (RAG), not in prompts** | Prices and offerings change; prompts shouldn't. DB-driven data means admin edits take effect immediately and the AI can be held to "answer only from provided data," which is the main hallucination control. |
| D6 | **`businessId` on every tenant record from day one** | Retrofitting tenancy is one of the most expensive refactors in SaaS. Leading every index and query with the tenant key costs little now and makes the SaaS step an additive feature. |
| D7 | **Idempotent webhook processing with stored raw events** | Meta and Telegram retry deliveries. Storing `WebhookEvent` with a unique (channel, external ID) dedupe key makes retries harmless and gives a complete audit/debugging trail. |
| D8 | **One send path for AI and human messages** | Takeover becomes a mode flag, not a second system. History, delivery status, and retries behave identically regardless of author. |
| D9 | **Conservative identity resolution** | Wrongly merging two customers leaks one person's conversation to another — a trust-destroying error. The system links identities only on reliable identifiers or explicit admin action (see `docs/02-FEATURES.md` §4). |
| D10 | **Next.js API routes + modular monolith (not microservices)** | One deployable, one codebase, shared types end-to-end — the right size for v1. Module boundaries (`src/modules/*`) preserve the option to extract workers/services later without a rewrite. |

---

*End of 03-ARCHITECTURE. Related: `docs/04-DATABASE-SCHEMA.md` (data model), `docs/06-API-SPEC.md` (contracts), `docs/08-AI-ENGINE.md` (AI design).*
