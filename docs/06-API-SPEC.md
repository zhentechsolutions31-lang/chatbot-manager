# 06 — REST API Specification

**Project:** Unified Multi-Channel AI Business Chatbot Platform
**Stack:** Next.js (App Router) API Routes · TypeScript · Prisma · MySQL · Redis/BullMQ
**Base URL:** `/api` (same origin as the dashboard) · Webhooks under `/api/webhooks`
**Version:** v1 — all routes are unversioned in the path; breaking changes ship under `/api/v2`.

This document is the contract between the admin dashboard, the website widget, the channel
webhooks, and the backend services. Channel-specific payload details live in
`07-CHANNEL-INTEGRATIONS.md`; the data model lives in `04-DATABASE-SCHEMA.md`.

---

## 1. Conventions

### 1.1 Authentication

| Caller | Mechanism | Header / Cookie |
|---|---|---|
| Dashboard (admins & agents) | NextAuth session cookie (JWT strategy) | `Cookie: next-auth.session-token=…` |
| Server-to-server / scripts | Bearer JWT (issued at login, 24 h expiry) | `Authorization: Bearer <token>` |
| Website widget (public) | Publishable widget key + visitor session token | `X-Widget-Key: wk_pub_…`, `X-Visitor-Token: <jwt>` |
| Channel webhooks (public) | Platform signature (HMAC) — see §11 | Platform-specific headers |

Roles: `ADMIN` (full access, settings, user management, channel credentials) and `AGENT`
(inbox, contacts, leads; no settings, no credential access). Every authenticated route
declares its minimum role in the endpoint table. A route marked **ADMIN** returns `403`
for agents.

**Business scoping:** every authenticated request is scoped to the caller's active
`businessId` (from the session / `BusinessMembership`). All queries filter by
`businessId`; a resource belonging to another business returns `404` (never `403`, to
avoid leaking existence). Tenant isolation is enforced in the service layer, not only in
route handlers.

### 1.2 Request / response format

- All bodies are JSON (`Content-Type: application/json`) unless noted (CSV export).
- All request bodies are validated with Zod schemas; unknown fields are stripped.
- IDs are CUIDs (`clx…`) unless they are platform IDs (Telegram chat id, WhatsApp `wa_id`, …).
- Timestamps are ISO 8601 UTC strings (`2026-11-29T10:15:30.000Z`).
- Money is stored as integer minor units or `Decimal`; the API returns amounts as
  strings (`"499.00"`) plus a `currency` field to avoid float errors.

### 1.3 Success envelope

Single resource:

```json
{
  "data": { "id": "clx9…", "name": "Acme Studio" }
}
```

List (cursor paginated):

```json
{
  "data": [ { "id": "clx9…" }, { "id": "clx8…" } ],
  "page": {
    "nextCursor": "clx8…",
    "hasMore": true,
    "limit": 25
  }
}
```

### 1.4 Pagination convention (cursor-based)

All list endpoints use **cursor pagination** — offset pagination is not used anywhere
(it breaks under real-time inserts in the inbox).

| Query param | Type | Default | Notes |
|---|---|---|---|
| `cursor` | string | — | `id` of the last item of the previous page; omit for page 1 |
| `limit` | int | 25 | Min 1, max 100 |
| `sort` | string | per-resource | e.g. `lastMessageAt:desc`, `createdAt:desc` |

Response always includes `page.nextCursor` (`null` when `hasMore` is `false`).
Ordering is stable: primary sort field + `id` as tiebreaker, both in the same direction.

### 1.5 Error format

Every error, from every route, uses this shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable summary.",
    "details": [
      { "field": "email", "message": "Invalid email address" }
    ],
    "requestId": "req_01J…"
  }
}
```

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Zod validation failed; see `details[]` |
| 400 | `BAD_REQUEST` | Malformed JSON, missing required param |
| 401 | `UNAUTHENTICATED` | No / expired session or token |
| 403 | `FORBIDDEN` | Authenticated but role insufficient |
| 404 | `NOT_FOUND` | Resource missing **or** belongs to another business |
| 409 | `CONFLICT` | Unique constraint, duplicate, invalid state transition |
| 422 | `UNPROCESSABLE` | Well-formed but business rule violated (e.g. WhatsApp 24 h window closed) |
| 429 | `RATE_LIMITED` | Too many requests; honour `Retry-After` |
| 500 | `INTERNAL_ERROR` | Unhandled error; details logged server-side only |
| 502 | `UPSTREAM_ERROR` | Channel / AI provider call failed |
| 503 | `AI_UNAVAILABLE` | Ollama unreachable or timed out (AI routes only) |

### 1.6 Rate limits

| Surface | Limit | Key |
|---|---|---|
| Auth (`/api/auth/login`, register) | 10 req / min | IP |
| Widget public API | 60 msg / min per visitor session; 300 req / min per widget key | visitor token / key |
| Webhooks | No app-level limit (platforms retry aggressively); signature check is cheap and first | — |
| Dashboard API | 600 req / min | user id |
| AI test endpoint | 20 req / min | user id |

Rate-limited responses return `429` with a `Retry-After` header (seconds).

### 1.7 Idempotency & deduplication

- **Inbound channel messages** are deduplicated on `(businessId, channel, externalMessageId)`
  — a unique index in MySQL. Platforms deliver at-least-once; duplicate webhook calls
  return `200` and are dropped after the `WebhookEvent` log write (see §11).
- **Outbound agent replies**: clients may send `Idempotency-Key: <uuid>` on
  `POST /api/conversations/:id/messages`. The key is stored for 24 h; a replay returns the
  original message with `200` instead of creating a duplicate.
- **Lead conversion** (`POST /api/conversations/:id/convert-to-lead`) is naturally
  idempotent: if a lead already exists for the conversation it returns that lead with `200`.
- Webhook handlers always return `200` quickly (after logging) and process asynchronously
  via BullMQ — a slow handler causes platform retries and duplicates.

---

## 2. Endpoint Index

### Auth & Users

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/auth/register` | Public (first user) / ADMIN | Create account |
| POST | `/api/auth/login` | Public | Email + password login, returns JWT |
| POST | `/api/auth/logout` | Session | Invalidate session |
| GET | `/api/auth/me` | Session | Current user + memberships |
| GET | `/api/users` | ADMIN | List team users |
| POST | `/api/users` | ADMIN | Invite / create user |
| PATCH | `/api/users/:id` | ADMIN | Update role / status |
| DELETE | `/api/users/:id` | ADMIN | Deactivate user |

### Dashboard

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/dashboard/overview` | AGENT+ | All headline metrics |
| GET | `/api/dashboard/activity` | AGENT+ | Recent customer activity feed |

### Conversations & Messages

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/conversations` | AGENT+ | List with filters + cursor pagination |
| GET | `/api/conversations/:id` | AGENT+ | Thread detail + messages |
| POST | `/api/conversations/:id/messages` | AGENT+ | Send reply as agent (human message) |
| PATCH | `/api/conversations/:id` | AGENT+ | Update status / assignment (partial) |
| POST | `/api/conversations/:id/assign` | AGENT+ | Assign to an agent |
| POST | `/api/conversations/:id/status` | AGENT+ | Set OPEN / PENDING / RESOLVED |
| POST | `/api/conversations/:id/takeover` | AGENT+ | Human takes over from AI |
| POST | `/api/conversations/:id/return-to-ai` | AGENT+ | Hand conversation back to AI |
| POST | `/api/conversations/:id/mark-read` | AGENT+ | Clear unread counter |

### Contacts

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/contacts` | AGENT+ | List / search contacts |
| GET | `/api/contacts/:id` | AGENT+ | Contact detail + identities + history |
| PATCH | `/api/contacts/:id` | AGENT+ | Update name / email / phone / notes |
| POST | `/api/contacts/merge` | ADMIN | Manual merge of two contacts |

### Leads

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/leads` | AGENT+ | List with filters |
| POST | `/api/leads` | AGENT+ | Create lead manually |
| GET | `/api/leads/:id` | AGENT+ | Lead detail |
| PATCH | `/api/leads/:id` | AGENT+ | Update fields / status / assignee |
| DELETE | `/api/leads/:id` | ADMIN | Delete lead |
| GET | `/api/leads/export` | AGENT+ | Export filtered leads as CSV |
| POST | `/api/conversations/:id/convert-to-lead` | AGENT+ | Create lead from conversation |

### Services & Portfolio

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/services` | AGENT+ | List services |
| POST | `/api/services` | ADMIN | Create service |
| GET | `/api/services/:id` | AGENT+ | Service detail |
| PATCH | `/api/services/:id` | ADMIN | Update service |
| DELETE | `/api/services/:id` | ADMIN | Delete service |
| GET | `/api/portfolio` | AGENT+ | List portfolio items |
| POST | `/api/portfolio` | ADMIN | Create portfolio item |
| PATCH | `/api/portfolio/:id` | ADMIN | Update portfolio item |
| DELETE | `/api/portfolio/:id` | ADMIN | Delete portfolio item |

### Knowledge Base

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/knowledge` | AGENT+ | List knowledge documents |
| POST | `/api/knowledge` | ADMIN | Create document (triggers indexing) |
| GET | `/api/knowledge/:id` | AGENT+ | Document detail |
| PATCH | `/api/knowledge/:id` | ADMIN | Update document (re-indexes) |
| DELETE | `/api/knowledge/:id` | ADMIN | Delete document + its chunks |
| POST | `/api/knowledge/reindex` | ADMIN | Rebuild the whole index |

### Channels / Integrations

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/channels` | ADMIN | All channels + connection status |
| POST | `/api/channels/telegram/connect` | ADMIN | Save bot token, set webhook |
| POST | `/api/channels/telegram/disconnect` | ADMIN | Remove webhook + credentials |
| POST | `/api/channels/telegram/test` | ADMIN | `getMe` test call |
| POST | `/api/channels/facebook/connect` | ADMIN | Save Page ID + access token |
| POST | `/api/channels/facebook/disconnect` | ADMIN | Unsubscribe Page, remove credentials |
| POST | `/api/channels/facebook/test` | ADMIN | Page info test call |
| POST | `/api/channels/whatsapp/connect` | ADMIN | Save WABA / phone number IDs + token |
| POST | `/api/channels/whatsapp/disconnect` | ADMIN | Remove credentials |
| POST | `/api/channels/whatsapp/test` | ADMIN | Phone number info test call |
| GET | `/api/channels/website/config` | ADMIN | Widget configuration |
| PUT | `/api/channels/website/config` | ADMIN | Update widget config (domains, theme) |
| POST | `/api/channels/website/regenerate-key` | ADMIN | Rotate publishable widget key |

### AI Settings

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/ai/config` | ADMIN | Current AI configuration |
| PUT | `/api/ai/config` | ADMIN | Update AI configuration |
| GET | `/api/ai/providers` | ADMIN | Available providers + models + health |
| POST | `/api/ai/test` | ADMIN | Send a test prompt through the pipeline |

### Notifications

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/notifications` | AGENT+ | List notifications for current user |
| POST | `/api/notifications/:id/read` | AGENT+ | Mark one as read |
| POST | `/api/notifications/read-all` | AGENT+ | Mark all as read |

### Webhooks (public, signature-verified)

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/webhooks/telegram` | Secret-token header | Telegram updates |
| GET | `/api/webhooks/facebook` | Verify token | Meta webhook verification handshake |
| POST | `/api/webhooks/facebook` | `X-Hub-Signature-256` | Messenger events |
| GET | `/api/webhooks/whatsapp` | Verify token | Meta webhook verification handshake |
| POST | `/api/webhooks/whatsapp` | `X-Hub-Signature-256` | WhatsApp messages + statuses |

### Widget Public API (public, key + rate-limited)

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/widget/session` | Widget key + domain allowlist | Create / resume visitor session |
| POST | `/api/widget/messages` | Widget key + visitor token | Visitor sends a message |
| GET | `/api/widget/messages` | Widget key + visitor token | Poll for new messages |
| GET | `/api/widget/stream` | Widget key + visitor token | SSE stream of new messages |
| POST | `/api/widget/lead` | Widget key + visitor token | Submit the lead-capture form |

---

## 3. Auth & Users

### POST `/api/auth/register`

Creates the very first `ADMIN` for a new business (open registration), or — when called
with an ADMIN session — an additional user in the caller's business.

```json
// Request
{
  "name": "Mohammad Taha",
  "email": "taha@example.com",
  "password": "min-10-chars",
  "businessName": "Taha Digital Studio"
}
```

```json
// 201 Created
{
  "data": {
    "id": "clxuser1",
    "name": "Mohammad Taha",
    "email": "taha@example.com",
    "role": "ADMIN",
    "businessId": "clxbiz1",
    "createdAt": "2026-11-29T10:00:00.000Z"
  }
}
```

Passwords are hashed with bcrypt (cost 12). Plaintext passwords are never stored or logged.

### POST `/api/auth/login`

```json
// Request
{ "email": "taha@example.com", "password": "••••••••••" }
```

```json
// 200 OK — also sets the NextAuth-compatible session cookie
{
  "data": {
    "token": "eyJhbGciOi…",
    "expiresAt": "2026-11-30T10:00:00.000Z",
    "user": { "id": "clxuser1", "name": "Mohammad Taha", "role": "ADMIN" },
    "business": { "id": "clxbiz1", "name": "Taha Digital Studio" }
  }
}
```

`401 UNAUTHENTICATED` on bad credentials — the message is intentionally generic
("Invalid email or password") to avoid account enumeration.

### POST `/api/auth/logout` — Session. Invalidates the session/JWT denylist entry. `204`.

### GET `/api/auth/me` — Session.

```json
{
  "data": {
    "id": "clxuser1",
    "name": "Mohammad Taha",
    "email": "taha@example.com",
    "memberships": [
      { "businessId": "clxbiz1", "businessName": "Taha Digital Studio", "role": "ADMIN" }
    ],
    "activeBusinessId": "clxbiz1"
  }
}
```

### Admin user management

- `GET /api/users` — ADMIN. Cursor-paginated team list (id, name, email, role, status,
  lastActiveAt).
- `POST /api/users` — ADMIN. `{ "name", "email", "role": "AGENT" | "ADMIN", "password"? }`.
  If no password is given, an invite email flow is used (token link, 72 h expiry).
- `PATCH /api/users/:id` — ADMIN. Change `role`, `status` (`ACTIVE` | `DISABLED`), `name`.
  An admin cannot demote or disable themselves (`422`).
- `DELETE /api/users/:id` — ADMIN. Soft-deactivate (status `DISABLED`); conversations
  assigned to the user are unassigned, history is preserved.

---

## 4. Dashboard

### GET `/api/dashboard/overview`

Query params: `range` = `24h` | `7d` | `30d` (default `7d`) — applies to the time-series
and "new" counters; lifetime totals are unaffected.

```json
{
  "data": {
    "totals": {
      "conversations": 1284,
      "customers": 862,
      "leads": 197
    },
    "range": {
      "newLeads": 23,
      "newConversations": 141,
      "newCustomers": 96
    },
    "live": {
      "activeConversations": 17,
      "unansweredMessages": 5,
      "aiHandling": 12,
      "humanHandling": 5
    },
    "byChannel": [
      { "channel": "WHATSAPP", "conversations": 512, "share": 0.40 },
      { "channel": "TELEGRAM", "conversations": 388, "share": 0.30 },
      { "channel": "WEBSITE",  "conversations": 244, "share": 0.19 },
      { "channel": "FACEBOOK", "conversations": 140, "share": 0.11 }
    ],
    "leadConversion": {
      "leadsCreated": 23,
      "qualified": 11,
      "won": 4,
      "conversionRate": 0.174,
      "byStatus": { "NEW": 6, "CONTACTED": 5, "QUALIFIED": 4, "PROPOSAL_SENT": 3, "IN_PROGRESS": 1, "WON": 4, "LOST": 2 }
    }
  }
}
```

Definitions (fixed, so the UI never guesses):

- **Active conversation** — status `OPEN` or `PENDING` and last message within 24 h.
- **Unanswered** — conversations whose last message is inbound (`direction = IN`) with no
  outbound reply after it.
- **Conversion rate** — `WON / (leads created in range)`; `null` when denominator is 0.

### GET `/api/dashboard/activity`

Recent customer activity feed (new contact, new lead, takeover, resolved conversation),
cursor-paginated, newest first. Item shape: `{ id, type, actor, summary, conversationId?,
contactId?, createdAt }`.

---

## 5. Conversations & Messages

### GET `/api/conversations`

| Filter | Type | Notes |
|---|---|---|
| `channel` | enum | `TELEGRAM` \| `FACEBOOK` \| `WHATSAPP` \| `WEBSITE` |
| `status` | enum | `OPEN` \| `PENDING` \| `RESOLVED` |
| `mode` | enum | `AI` \| `HUMAN` (who is handling) |
| `assignedTo` | userId \| `me` \| `unassigned` | |
| `unanswered` | boolean | Only conversations awaiting a reply |
| `search` | string | Matches contact name, phone, email, message text |
| `cursor`, `limit` | | §1.4 |

Default sort: `lastMessageAt:desc` (inbox order).

```json
{
  "data": [
    {
      "id": "clxconv1",
      "channel": "WHATSAPP",
      "status": "OPEN",
      "mode": "AI",
      "assignedTo": null,
      "unreadCount": 2,
      "lastMessageAt": "2026-11-29T10:12:00.000Z",
      "lastMessagePreview": "What is the price of a React Native app?",
      "contact": {
        "id": "clxcontact1",
        "name": "Ahmed Raza",
        "phone": "+92 300 0000000",
        "avatarUrl": null
      },
      "leadCategory": null
    }
  ],
  "page": { "nextCursor": "clxconv1", "hasMore": true, "limit": 25 }
}
```

### GET `/api/conversations/:id`

Thread detail: conversation fields, contact (with all channel identities), assignment
history summary, and messages (cursor-paginated, oldest→newest within the page using
`before`/`after` cursors; default: latest 50).

```json
{
  "data": {
    "id": "clxconv1",
    "channel": "WHATSAPP",
    "status": "OPEN",
    "mode": "HUMAN",
    "assignedTo": { "id": "clxuser2", "name": "Agent Sara" },
    "contact": {
      "id": "clxcontact1",
      "name": "Ahmed Raza",
      "email": null,
      "phone": "+92 300 0000000",
      "identities": [
        { "channel": "WHATSAPP", "externalId": "923000000000", "username": null }
      ],
      "firstSeenAt": "2026-11-28T09:00:00.000Z",
      "lastSeenAt": "2026-11-29T10:12:00.000Z"
    },
    "messages": [
      {
        "id": "clxmsg1",
        "direction": "IN",
        "senderType": "CUSTOMER",
        "type": "TEXT",
        "body": "What is the price of a React Native app?",
        "externalMessageId": "wamid.HBg…",
        "deliveryStatus": "DELIVERED",
        "createdAt": "2026-11-29T10:12:00.000Z"
      },
      {
        "id": "clxmsg2",
        "direction": "OUT",
        "senderType": "AI",
        "type": "TEXT",
        "body": "Thanks for asking! Pricing depends on features…",
        "externalMessageId": "wamid.HBg…",
        "deliveryStatus": "SENT",
        "createdAt": "2026-11-29T10:12:20.000Z"
      }
    ]
  }
}
```

`senderType`: `CUSTOMER` | `AI` | `AGENT` | `SYSTEM`. `type`: `TEXT` | `IMAGE` | `AUDIO` |
`VIDEO` | `DOCUMENT` | `LOCATION` | `TEMPLATE` | `EVENT` (takeover/status events are
stored as messages of type `EVENT` so the thread tells the whole story).

### POST `/api/conversations/:id/messages` — send reply as agent

Sending a reply automatically switches the conversation to `mode: HUMAN` (implicit
takeover) so the AI never talks over an agent.

```json
// Request — supports Idempotency-Key header
{
  "type": "TEXT",
  "body": "Hi Ahmed, I can share a quote — could you tell me the main features you need?"
}
```

```json
// 201 Created — after the channel adapter confirms the send
{
  "data": {
    "id": "clxmsg3",
    "direction": "OUT",
    "senderType": "AGENT",
    "sentByUserId": "clxuser2",
    "type": "TEXT",
    "body": "Hi Ahmed, I can share a quote…",
    "externalMessageId": "wamid.HBg…",
    "deliveryStatus": "SENT",
    "createdAt": "2026-11-29T10:14:00.000Z"
  }
}
```

Errors: `422 UNPROCESSABLE` when the channel refuses the message (e.g. WhatsApp 24-hour
window closed — response `details` explains that a template message is required);
`502 UPSTREAM_ERROR` when the platform API fails (message is stored with
`deliveryStatus: FAILED` and queued for retry by BullMQ).

Media replies: `type: IMAGE|DOCUMENT` with `mediaUrl` (pre-uploaded, server-side URL)
and optional `caption`. File upload itself is out of scope for v1 — URLs only.

### POST `/api/conversations/:id/assign`

```json
{ "userId": "clxuser2" }        // or { "userId": null } to unassign
```

Creates a `ConversationAssignment` row + an `EVENT` message in the thread, notifies the
assignee. `422` if the user is not a member of the business.

### POST `/api/conversations/:id/status`

```json
{ "status": "RESOLVED" }        // OPEN | PENDING | RESOLVED
```

Reopening (`RESOLVED → OPEN`) is allowed and logged. New inbound messages on a `RESOLVED`
conversation automatically reopen it.

### POST `/api/conversations/:id/takeover`

Human takeover: sets `mode: HUMAN`, pauses AI replies for this conversation, records a
`ConversationEvent` (`TAKEOVER`) + thread `EVENT` message, notifies other admins.
Optionally assigns to the caller: `{ "assignToMe": true }`. Returns the updated
conversation. Idempotent — taking over an already-human conversation returns `200`.

### POST `/api/conversations/:id/return-to-ai`

Sets `mode: AI`, records `RETURN_TO_AI` event. The AI resumes from the next inbound
message (it does not retroactively reply to messages received during human handling
unless `replyPending: true` is passed).

### POST `/api/conversations/:id/mark-read`

Sets `unreadCount = 0` and `lastReadAt` for the conversation. `204`.

### PATCH `/api/conversations/:id`

Partial update convenience route accepting any of `{ status, assignedTo }` — same rules
as the dedicated routes above. Prefer the dedicated routes in new UI code.

---

## 6. Contacts

### GET `/api/contacts`

Filters: `search` (name / phone / email / external id), `channel` (has an identity on
that channel), `hasLead` (boolean), `cursor`, `limit`. Sort: `lastSeenAt:desc`.

```json
{
  "data": [
    {
      "id": "clxcontact1",
      "name": "Ahmed Raza",
      "email": "ahmed@example.com",
      "phone": "+92 300 0000000",
      "channels": ["WHATSAPP", "WEBSITE"],
      "conversationCount": 3,
      "leadCount": 1,
      "firstSeenAt": "2026-11-28T09:00:00.000Z",
      "lastSeenAt": "2026-11-29T10:12:00.000Z"
    }
  ],
  "page": { "nextCursor": null, "hasMore": false, "limit": 25 }
}
```

### GET `/api/contacts/:id`

Full detail: profile fields, all `ContactIdentity` rows (per channel: externalId,
username, profile name), notes, linked conversations (latest 10) and linked leads.

### PATCH `/api/contacts/:id`

```json
{ "name": "Ahmed Raza", "email": "ahmed@example.com", "phone": "+92 300 0000000", "notes": "Prefers Urdu." }
```

Changing `phone`/`email` does **not** merge or re-link identities — matching across
channels only happens through explicit identifiers (see merge below).

### POST `/api/contacts/merge` — ADMIN, manual only

```json
{ "primaryId": "clxcontact1", "duplicateId": "clxcontact9" }
```

Moves identities, conversations and leads from `duplicateId` onto `primaryId`, fills
empty profile fields on the primary from the duplicate, then deletes the duplicate.
The merge is written to the audit log. **There is no automatic merge endpoint and no
background auto-merge** — similar names alone never merge two contacts (per product
requirements). Returns the merged contact.

---

## 7. Leads

Lead object:

```json
{
  "id": "clxlead1",
  "businessId": "clxbiz1",
  "contactId": "clxcontact1",
  "conversationId": "clxconv1",
  "name": "Ahmed Raza",
  "email": "ahmed@example.com",
  "phone": "+92 300 0000000",
  "category": "REACT_NATIVE_DEVELOPMENT",
  "projectType": "Mobile App",
  "description": "Delivery app for a restaurant chain, Android + iOS",
  "budget": "3000.00",
  "currency": "USD",
  "expectedDeliveryDate": "2027-02-01",
  "channel": "WHATSAPP",
  "status": "QUALIFIED",
  "assignedTo": "clxuser2",
  "source": "AI",
  "createdAt": "2026-11-29T10:20:00.000Z",
  "updatedAt": "2026-11-29T10:25:00.000Z"
}
```

- `category` enum: `ON_PAGE_SEO`, `OFF_PAGE_SEO`, `TECHNICAL_SEO`, `LOCAL_SEO`,
  `MERN_DEVELOPMENT`, `PHP_DEVELOPMENT`, `REACT_DEVELOPMENT`,
  `REACT_NATIVE_DEVELOPMENT`, `FLUTTER_DEVELOPMENT`, `OTHER`.
- `status` enum: `NEW`, `CONTACTED`, `QUALIFIED`, `PROPOSAL_SENT`, `IN_PROGRESS`,
  `WON`, `LOST`.
- `source`: `AI` (auto-created by the assistant), `AGENT` (manual), `WIDGET_FORM`.

### GET `/api/leads`

Filters: `category`, `channel`, `status`, `assignedTo`, `dateFrom`, `dateTo` (on
`createdAt`), `search`. Cursor pagination, sort `createdAt:desc`.

### POST `/api/leads` — manual create. Requires `name` + at least one of
`email`/`phone`/`contactId`. `201`.

### GET / PATCH / DELETE `/api/leads/:id`

PATCH accepts any lead field including `status` and `assignedTo`; status changes are
audit-logged. DELETE is ADMIN-only, hard delete (leads have no soft-delete requirement).

### GET `/api/leads/export`

Same filters as `GET /api/leads`. Returns `text/csv` with
`Content-Disposition: attachment; filename="leads-2026-11-29.csv"`. Columns: id, name,
email, phone, category, projectType, description, budget, currency,
expectedDeliveryDate, channel, status, assignedTo, createdAt. Export ignores pagination
(hard cap 10,000 rows; `422` if the filter matches more — narrow the date range).

### POST `/api/conversations/:id/convert-to-lead`

Creates a lead from a conversation, pre-filled from the contact and (if the AI collected
them) the qualification fields stored on the conversation.

```json
// Request — all fields optional overrides
{ "category": "LOCAL_SEO", "budget": "500.00", "currency": "USD" }
```

```json
// 201 Created (or 200 with the existing lead — idempotent, §1.7)
{ "data": { "id": "clxlead1", "conversationId": "clxconv1", "status": "NEW", "source": "AGENT" } }
```

---

## 8. Services & Portfolio

Service object:

```json
{
  "id": "clxsvc1",
  "name": "Local SEO",
  "category": "LOCAL_SEO",
  "description": "Google Business Profile optimization, citations, Maps ranking…",
  "technologies": ["Google Business Profile", "Ahrefs", "BrightLocal"],
  "startingPrice": "299.00",
  "currency": "USD",
  "estimatedDelivery": "Monthly, ongoing",
  "imageUrl": "https://…/local-seo.png",
  "isActive": true,
  "sortOrder": 2
}
```

- `GET /api/services?activeOnly=true` — the AI engine reads services **only** through
  this service layer (never hardcoded), and only `isActive` services are offered to
  customers.
- `POST/PATCH/DELETE` — ADMIN only. Deleting a service does not affect historical leads
  (category is stored on the lead itself).

Portfolio object: `{ id, title, description, imageUrl, projectUrl, serviceId?,
technologies[], isActive, sortOrder }` with the same CRUD pattern
(`/api/portfolio`, `/api/portfolio/:id`, writes ADMIN-only).

---

## 9. Knowledge Base

Knowledge document object:

```json
{
  "id": "clxkb1",
  "title": "Pricing & Packages — 2026",
  "type": "PRICING",
  "content": "Our React Native packages start at…",
  "isActive": true,
  "chunkCount": 14,
  "indexedAt": "2026-11-29T09:00:00.000Z",
  "createdAt": "2026-11-28T15:00:00.000Z",
  "updatedAt": "2026-11-29T09:00:00.000Z"
}
```

`type`: `COMPANY` | `SERVICE` | `PRICING` | `FAQ` | `POLICY` | `PORTFOLIO` | `OTHER`.

- `POST /api/knowledge` — creates the document and enqueues a BullMQ `index-document`
  job (chunk → embed → store vectors). Response includes `indexStatus: "PENDING"`.
- `PATCH /api/knowledge/:id` — updates content and re-indexes that document only.
- `DELETE /api/knowledge/:id` — removes the document and all its chunks/embeddings.
- `POST /api/knowledge/reindex` — ADMIN. Rebuilds embeddings for every active document
  (e.g. after changing the embedding model). Returns `202 { "data": { "jobId": "…" } }`;
  poll `GET /api/knowledge` — each document's `indexStatus` flips to `INDEXED` when done.

The AI may only answer business questions from retrieved knowledge + services data.
If retrieval returns nothing relevant, the AI must say so / hand over — it must never
invent prices, guarantees or portfolio items (enforced in the system prompt, §10).

---

## 10. Channels / Integrations

### GET `/api/channels`

```json
{
  "data": [
    { "channel": "TELEGRAM", "status": "CONNECTED", "displayName": "@TahaStudioBot", "connectedAt": "2026-11-28T12:00:00.000Z", "lastEventAt": "2026-11-29T10:12:00.000Z" },
    { "channel": "FACEBOOK", "status": "CONNECTED", "displayName": "Taha Digital Studio", "connectedAt": "…", "lastEventAt": "…" },
    { "channel": "WHATSAPP", "status": "ERROR", "displayName": "+92 3xx xxxxxxx", "lastError": "Token expired (code 190)", "connectedAt": "…", "lastEventAt": "…" },
    { "channel": "WEBSITE", "status": "CONNECTED", "displayName": "Website widget", "connectedAt": "…", "lastEventAt": "…" }
  ]
}
```

Credentials are **never** returned — responses include only status/metadata. A channel
config row stores secrets encrypted at rest (AES-256-GCM, key from env).

### Telegram

- `POST /api/channels/telegram/connect` — `{ "botToken": "123456:ABC…" }`. Server calls
  `getMe` to validate, stores the token encrypted, generates a webhook secret token and
  calls `setWebhook` → `https://<domain>/api/webhooks/telegram`. Returns bot username.
- `POST /api/channels/telegram/test` — runs `getMe`; returns `{ ok, botUsername }`.
- `POST /api/channels/telegram/disconnect` — calls `deleteWebhook`, deletes credentials.

### Facebook Messenger

- `POST /api/channels/facebook/connect` —
  `{ "pageId": "1234567890", "pageAccessToken": "EAA…" }`. Server validates via
  `GET /{pageId}`, subscribes the Page to the app (`POST /{pageId}/subscribed_apps`),
  stores the token encrypted.
- `POST /api/channels/facebook/test` — Page info call; also returns token expiry if known.
- `POST /api/channels/facebook/disconnect` — unsubscribes the Page, deletes credentials.

### WhatsApp Business Cloud API

- `POST /api/channels/whatsapp/connect` —
  `{ "wabaId": "…", "phoneNumberId": "…", "accessToken": "EAA…", "displayPhoneNumber": "+92 …" }`.
  Server validates via `GET /{phoneNumberId}`.
- `POST /api/channels/whatsapp/test` — phone-number info call (quality rating, status).
- `POST /api/channels/whatsapp/disconnect` — deletes credentials (the number stays
  registered with Meta; this only detaches it from the platform).

### Website widget config

```json
// GET /api/channels/website/config  →  PUT with the same shape
{
  "data": {
    "businessId": "clxbiz1",
    "widgetKey": "wk_pub_9f2…",
    "allowedDomains": ["tahastudio.com", "www.tahastudio.com"],
    "theme": { "primaryColor": "#2563eb", "position": "bottom-right", "buttonLabel": "Chat with us" },
    "welcomeMessage": "Hi! 👋 How can we help you today?",
    "leadFormEnabled": true,
    "leadFormFields": ["name", "email", "phone", "projectType"],
    "embedSnippet": "<script src=\"https://chat.example.com/widget.js\" data-business-id=\"clxbiz1\" data-widget-key=\"wk_pub_9f2…\" async></script>"
  }
}
```

- `POST /api/channels/website/regenerate-key` — ADMIN. Rotates `widgetKey`; the old key
  stops working immediately (existing visitor sessions keep working until they expire).

---

## 11. AI Settings

### GET / PUT `/api/ai/config`

```json
{
  "data": {
    "enabled": true,
    "provider": "ollama",
    "baseUrl": "http://127.0.0.1:11434",
    "model": "qwen3:4b",
    "temperature": 0.4,
    "maxTokens": 600,
    "systemPrompt": "You are the assistant for {businessName}…",
    "personality": "professional",
    "mode": "AUTO",
    "handoverKeywords": ["human", "agent", "call me", "real person"],
    "lowConfidenceThreshold": 0.55,
    "knowledgeTopK": 5
  }
}
```

- `mode`: `AUTO` (AI replies to everything it can), `ASSIST` (AI drafts, agent sends —
  drafts appear in the inbox), `OFF` (AI never replies; inbox only).
- `baseUrl` is server-side only and is never exposed to the frontend after save
  (GET returns it masked for non-local URLs; Ollama must never be publicly exposed).
- PUT validates the provider is reachable before saving when `enabled` flips to `true`.

### GET `/api/ai/providers`

```json
{
  "data": [
    { "id": "ollama", "name": "Ollama (local)", "status": "HEALTHY", "models": ["qwen3:4b", "qwen3:8b", "llama3.1:8b"] },
    { "id": "grok", "name": "Grok (xAI)", "status": "NOT_CONFIGURED", "models": [] },
    { "id": "openai-compatible", "name": "OpenAI-compatible endpoint", "status": "NOT_CONFIGURED", "models": [] }
  ]
}
```

Provider health comes from a cached probe (60 s TTL) — this endpoint never blocks on a
live call. Adding a provider never changes channel code: channels talk to the AI service,
the AI service talks to the provider (see `05-AI-ENGINE.md`).

### POST `/api/ai/test`

Runs a prompt through the full pipeline (knowledge retrieval + provider) **without**
saving anything:

```json
// Request
{ "message": "Do you offer local SEO in Karachi?", "conversationId": null }

// 200 OK
{
  "data": {
    "reply": "Yes — our Local SEO service covers Google Business Profile optimization…",
    "intent": "SERVICE_INQUIRY",
    "confidence": 0.87,
    "retrievedChunks": [ { "documentId": "clxkb1", "title": "Services", "score": 0.81 } ],
    "suggestedAction": "REPLY",
    "latencyMs": 1420,
    "model": "qwen3:4b"
  }
}
```

`suggestedAction`: `REPLY` | `HANDOVER` | `CREATE_LEAD`. `503 AI_UNAVAILABLE` when the
provider is down — the inbox and channels keep working; only AI replies pause.

---

## 12. Notifications

Notification object: `{ id, type, title, body, conversationId?, leadId?, isRead,
createdAt }`. Types: `NEW_LEAD`, `TAKEOVER_REQUESTED`, `NEW_MESSAGE_HUMAN_MODE`,
`CHANNEL_ERROR`, `ASSIGNMENT`.

- `GET /api/notifications?unreadOnly=true` — for the current user, newest first, cursor
  pagination.
- `POST /api/notifications/:id/read`, `POST /api/notifications/read-all` — `204`.
- Admin notifications for Telegram-channel events can additionally be pushed to the
  configured admin Telegram chat (see `07-CHANNEL-INTEGRATIONS.md` §3.6).

---

## 13. Webhooks (public)

All webhook routes share the same contract:

1. **Verify first.** Signature/secret verification happens before any parsing of business
   logic. Failed verification → `401`, event not processed (still logged with
   `status: REJECTED` and the reason).
2. **Log everything.** The raw body + headers are written to `WebhookEvent`
   (`provider`, `eventType`, `externalEventId`, `payload`, `signatureValid`, `status`)
   before processing.
3. **Respond fast.** Return `200` as soon as the event is logged and enqueued in BullMQ
   (`process-webhook` job). Normalization, contact/conversation upsert and AI reply all
   happen in the worker. Target handler time < 500 ms.
4. **Dedupe.** If `(provider, externalEventId)` or the message-level
   `(businessId, channel, externalMessageId)` already exists → `200`, no reprocessing.

### POST `/api/webhooks/telegram`

- Auth: header `X-Telegram-Bot-Api-Secret-Token` must equal the secret generated at
  connect time (constant-time compare). Missing/mismatch → `401`.
- Body: a Telegram `Update` object. Only `message` / `edited_message` / `callback_query`
  updates are processed in v1; others are logged and ignored.
- Response: `200 { "ok": true }` (Telegram only needs the 200).

### GET `/api/webhooks/facebook` — verification handshake

Meta calls with `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`. If the token
matches the configured `META_WEBHOOK_VERIFY_TOKEN`, respond `200` with the raw
`hub.challenge` value as plain text; otherwise `403`.

### POST `/api/webhooks/facebook`

- Auth: `X-Hub-Signature-256: sha256=<hmac>` — HMAC-SHA256 of the **raw body** with the
  Meta app secret. Invalid → `401`.
- Body: Page entry events (`messaging[]`: messages, postbacks, delivery/read receipts).
  Message echoes (`is_echo`) are stored as outbound records, not treated as customer
  messages.
- Response: `200 "EVENT_RECEIVED"`.

### GET `/api/webhooks/whatsapp` — verification handshake

Same pattern as Facebook (shared Meta verify token).

### POST `/api/webhooks/whatsapp`

- Auth: `X-Hub-Signature-256` with the Meta app secret, as above.
- Body: `messages[]` (inbound), `statuses[]` (sent/delivered/read/failed updates —
  matched to outbound messages by `wamid`), contacts/profile metadata.
- Response: `200`.

Full per-platform payloads, signature details and failure handling:
`07-CHANNEL-INTEGRATIONS.md`.

---

## 14. Widget Public API

The widget runs on third-party websites, so this surface is public but locked down by
four independent checks on **every** request:

1. `X-Widget-Key` must be a valid publishable key (`wk_pub_…`) for the `businessId`.
2. `Origin` / `Referer` host must be in the business's `allowedDomains` (exact host
   match; subdomains must be listed explicitly).
3. CORS: responses carry `Access-Control-Allow-Origin` **only** for allowlisted origins.
4. Rate limits per §1.6.

The widget key is **publishable by design** (like a Stripe publishable key): it can only
create visitor sessions for its own business and read/write that visitor's own
conversation. It can never read admin data, other visitors, or channel credentials.
Private API keys are never embedded in `widget.js` or any client code.

### POST `/api/widget/session`

Creates or resumes a visitor session. Called once when the widget loads (resume) or when
the visitor opens the chat the first time.

```json
// Request
{
  "businessId": "clxbiz1",
  "visitorToken": null,
  "pageUrl": "https://tahastudio.com/services",
  "referrer": "https://www.google.com/"
}
```

```json
// 201 Created (new) / 200 OK (resumed)
{
  "data": {
    "visitorToken": "eyJhbGciOi…",
    "conversationId": "clxconv9",
    "expiresAt": "2026-12-29T10:00:00.000Z",
    "config": {
      "welcomeMessage": "Hi! 👋 How can we help you today?",
      "theme": { "primaryColor": "#2563eb", "position": "bottom-right" },
      "leadFormEnabled": true
    }
  }
}
```

- `visitorToken` is a signed JWT (`{ businessId, contactId, conversationId }`, 30-day
  expiry) that the widget persists in `localStorage`. Presenting a valid token resumes
  the same conversation; an expired/invalid token silently creates a new session.
- One open `WEBSITE` conversation per visitor token; the contact is created as an
  anonymous website contact and enriched later by the lead form or by details the visitor
  shares in chat.

### POST `/api/widget/messages`

```json
// Request (headers: X-Widget-Key, X-Visitor-Token)
{ "body": "I need a website for my restaurant", "clientMessageId": "9c2e…uuid" }

// 201 Created
{
  "data": {
    "id": "clxmsg50",
    "body": "I need a website for my restaurant",
    "createdAt": "2026-11-29T10:30:00.000Z",
    "status": "RECEIVED"
  }
}
```

`clientMessageId` (client-generated UUID) is the idempotency key — retries from the
widget never create duplicate messages. The AI reply is **not** returned synchronously;
it arrives via polling/streaming (below), because Ollama generation can take seconds and
must never block the widget.

### GET `/api/widget/messages?after=<messageId>` — polling

Returns all messages in the visitor's conversation created after `after` (exclusive),
oldest first. Recommended poll interval: 2.5 s while the chat window is open, backing off
to 10 s when idle/hidden. Response shape mirrors §1.3 with `data: [ …messages ]`.

### GET `/api/widget/stream` — Server-Sent Events (chosen transport)

**Decision: SSE is the primary delivery transport; polling is the fallback.**

Rationale:

- Replies are strictly **server → visitor** pushes — SSE's one-way model fits exactly;
  WebSockets would add connection state, sticky-session and scaling complexity the
  widget doesn't need.
- SSE rides plain HTTPS through every proxy/CDN the host website may sit behind, and the
  browser `EventSource` API gives automatic reconnection with `Last-Event-ID` for free.
- The widget tries SSE first; if the connection errors twice (restrictive corporate
  proxies, old browsers), it transparently falls back to the polling endpoint with the
  same `after` cursor — both transports share one message model, so no UI code changes.

Events:

```
event: message
id: clxmsg51
data: {"id":"clxmsg51","direction":"OUT","senderType":"AI","type":"TEXT","body":"…","createdAt":"…"}

event: typing
data: {"state":"on"}

event: mode
data: {"mode":"HUMAN","agentName":"Sara"}
```

Heartbeat comment lines (`: ping`) are sent every 25 s to keep proxies from closing the
connection. The stream closes when the visitor token expires; the widget then calls
`POST /api/widget/session` to resume and reconnects with `Last-Event-ID`.

### POST `/api/widget/lead`

Lead-capture form (shown by the widget when configured, or offered by the AI mid-chat):

```json
// Request
{
  "name": "Ahmed Raza",
  "email": "ahmed@example.com",
  "phone": "+92 300 0000000",
  "projectType": "Website",
  "description": "Restaurant website with online menu"
}
```

Creates/updates the visitor's contact with the given details, creates a `Lead`
(`source: WIDGET_FORM`, category mapped from `projectType` when possible), notifies
admins, and returns `201 { "data": { "leadId": "clxlead9" } }`. The conversation
continues normally afterwards.

---

## 15. Status Code Summary

| Code | Used for |
|---|---|
| 200 | Reads, updates, idempotent replays, webhook acceptance |
| 201 | Created resources (messages, leads, contacts via merge excluded, sessions) |
| 202 | Accepted async work (knowledge re-index) |
| 204 | Logout, mark-read, notification reads |
| 400 / 401 / 403 / 404 / 409 / 422 / 429 / 500 / 502 / 503 | Per §1.5 |

---

## 16. Implementation Checklist (API)

- [ ] Zod schema per route; shared error envelope middleware.
- [ ] Session + role guard middleware; business scoping in the service layer.
- [ ] Cursor pagination helper used by every list route.
- [ ] Webhook routes: raw-body capture **before** JSON parsing (signature needs raw bytes).
- [ ] Webhook handlers enqueue only; all processing in BullMQ workers.
- [ ] Idempotency-Key handling on agent message send; `clientMessageId` on widget send.
- [ ] Rate limiting (Redis-backed) on auth, widget and AI-test routes.
- [ ] No route ever returns credentials, tokens, or another business's data.
