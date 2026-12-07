# PHASE 2 — INBOX & CRM (Contacts, Conversations, Messages, Leads)

**Goal:** The CRM core working end-to-end with manually created data: contacts with multi-channel identities, conversations and messages in the database, a real unified inbox UI where an agent can read and reply to conversations, take assignment and change status — plus full lead management (CRUD, filters, CSV export). No AI and no live channels yet; this phase proves the data model and the inbox that every channel will feed.

**Prerequisites:** Phase 1 complete and accepted (schema migrated, auth + RBAC working, dashboard shell live, seed data present).

**References:** `docs/04-DATABASE-SCHEMA.md` (Contact/ContactIdentity/Conversation/Message/Lead models), `docs/05-API-SPEC.md` (contacts/conversations/messages/leads endpoints), `docs/11-UI-UX.md` (inbox behaviour).

---

## Tasks

1. **Contacts module** (`src/modules/contacts/`).
   - `contacts.service.ts`: create, get, list (search by name/email/phone, paginate), update, soft-archive. All queries scoped by `businessId`.
   - `ContactIdentity` handling: a contact has one identity per channel (`channel` + `externalId`, unique together). Service method `findOrCreateByIdentity(businessId, channel, externalId, profileHints)` — used by every channel adapter later; implement and unit-test it now.
   - **Matching rule (strict):** match on reliable identifiers only (same channel external ID, or an explicitly confirmed phone/email match performed by an agent in the UI). **Never auto-merge two contacts because names look similar.** Provide an admin-only manual "merge" action that moves identities/conversations/leads to the surviving contact and logs a `ConversationEvent`/audit entry.
   - API: `GET/POST /api/contacts`, `GET/PATCH /api/contacts/[id]` per doc 05, Zod-validated.
   - UI: `src/app/(dashboard)/contacts/page.tsx` — searchable table (name, channels badges, phone, email, first/last interaction), contact detail drawer/page showing identities, conversations, and leads for that contact.

2. **Conversations + Messages module** (`src/modules/conversations/`).
   - `conversations.service.ts`: create conversation (per business + contact + channel), list with filters, get with message history (cursor pagination, newest page first, load-older support), post a message (agent reply), set status, set handling mode, assign agent.
   - Message rules: `direction` (INBOUND/OUTBOUND), `senderType` (CUSTOMER/AI/AGENT/SYSTEM), body, attachments JSON, `externalMessageId` nullable, timestamps. Posting an agent message sets `senderType = AGENT` and — for now — stores only (no channel exists to send through yet; mark the service boundary clearly: `sendOutbound()` is a stub interface that Phase 4+ adapters implement; in this phase the inbox works with internally created conversations).
   - Status workflow: `OPEN → PENDING → RESOLVED` (+ reopen to OPEN). Handling mode: `AI` | `HUMAN` (toggle stored; AI does not exist yet, but the field and UI ship now).
   - Assignment: `ConversationAssignment` records (assign/unassign/reassign history), "assign to me" shortcut, filter by assignee including Unassigned.
   - Every state change writes a `ConversationEvent` (STATUS_CHANGED, ASSIGNED, MODE_CHANGED, MESSAGE_CREATED is optional) for the audit trail.
   - API per doc 05: `GET /api/conversations` (filters: channel, status, handlingMode, assignee, search, unanswered-only), `GET /api/conversations/[id]`, `POST /api/conversations/[id]/messages`, `PATCH /api/conversations/[id]` (status/mode/assignee).

3. **Unified Inbox UI** (`src/app/(dashboard)/inbox/page.tsx` + `src/components/inbox/`).
   - Three-pane layout (desktop): conversation list | message thread | contact/context panel. Single-column with navigation on mobile.
   - Conversation list: channel icon, contact name, last message preview, relative time, unread badge, status + AI/Human badge; filters (channel tabs: All/Telegram/Messenger/WhatsApp/Website, status, assignee, search box, "unanswered" toggle); sorted by last activity desc.
   - Thread view: full history, direction-aware bubbles, sender labels (Customer / AI / Agent name / System), timestamps, status + assignment controls, handling-mode toggle, reply composer (textarea, Enter-to-send with Shift+Enter newline, disabled states, optimistic append with rollback on API error).
   - Context panel: contact details + identities, quick link to contact, that contact's leads, conversation events timeline.
   - **Realtime decision (make it, log it in DECISIONS.md):** implement **short polling** (e.g. 5s for the open thread + list, paused when tab hidden) OR **SSE** via a `/api/inbox/stream` route. Pick ONE, implement it cleanly behind a `useInboxRealtime()` hook so it can be swapped later; document the choice and its trade-off. No WebSocket server in this phase.
   - Empty states: no conversations, no results for filters, no messages in thread. Loading skeletons for list and thread.

4. **Leads module** (`src/modules/leads/` + UI).
   - `leads.service.ts`: create, get, list, update, delete (soft), with filters: category (the 10-value `LeadCategory` enum), status (7-value `LeadStatus` enum), channel, assigned agent, date range, search (name/email/phone/project description).
   - Fields per doc 04: contact link (nullable → name/email/phone stored on the lead), project type, description, budget (free text/amount as per schema — do not force currency), expected delivery date, source channel, status, assigned agent, timestamps.
   - API per doc 05: `GET/POST /api/leads`, `GET/PATCH/DELETE /api/leads/[id]`, `GET /api/leads/export` → **CSV export** of the currently filtered set (correct headers, UTF-8, filename with date).
   - UI: `src/app/(dashboard)/leads/page.tsx` — filterable table + create/edit dialog (React Hook Form + Zod, enum selects), status quick-change dropdown, category badge, link to contact and to source conversation when present. Agents can edit leads assigned to them; only ADMIN can delete (RBAC check in service).
   - Status changes write a `ConversationEvent`-style audit (use `Lead` history per doc 04 if specified, otherwise an events entry) — at minimum `updatedAt` + changed-by tracking per schema.

5. **Test data helper (dev only).**
   - A seed extension or admin-only dev endpoint `POST /api/dev/sample-conversations` (blocked in production via env check) that creates a handful of contacts/conversations/messages across channels and a few leads in different categories/statuses, so the inbox can be exercised before real channels exist. This is **test fixture data, clearly labelled**, not a mock substitute in production paths.

6. **Overview page wiring (partial).**
   - Replace Phase 1 placeholder cards with real counts from the DB: total conversations, total contacts, new leads (status NEW), active conversations (OPEN/PENDING), unanswered count (last message INBOUND with no outbound after it), conversations by channel. (Charts/conversion stats arrive in Phase 7.)

## Deliverables

- Contacts, conversations, messages, leads APIs per doc 05, all business-scoped and Zod-validated.
- Unified inbox UI with filters, thread, reply composer, assignment, status, AI/Human toggle, realtime (polling or SSE).
- Leads UI with filters + CSV export.
- Dev-only sample data generator; overview counts live.

## Acceptance Criteria

- [ ] Create a contact with two identities (e.g. TELEGRAM + WHATSAPP) via API; it appears once in the contacts list with both channel badges.
- [ ] Two contacts with the same display name are NOT auto-merged; manual merge moves identities + conversations to the survivor and is auditable.
- [ ] In the inbox: filter by channel, status, assignee and search each narrow the list correctly; "unanswered" shows only conversations whose last message is inbound.
- [ ] Agent can open a conversation, send a reply (stored as OUTBOUND/AGENT), change status OPEN→PENDING→RESOLVED→OPEN, assign to self, and toggle handling mode — each action persists after refresh and writes a ConversationEvent.
- [ ] A second browser session (or the other test user) sees a newly posted message without manual refresh (realtime mechanism works).
- [ ] Leads: create one in each of at least 3 categories; filter by category + status + date range; edit budget/status; CSV export downloads and contains exactly the filtered rows.
- [ ] AGENT cannot delete a lead (403); ADMIN can.
- [ ] Business B's user sees none of Business A's contacts/conversations/leads (tenant isolation re-tested on the new endpoints).
- [ ] Invalid payloads (bad enum, missing body) return 400 with field errors, not 500.

## Testing Steps

**Manual:**
1. Use the dev sample-data endpoint; walk the inbox end-to-end as ADMIN and as AGENT.
2. Long conversation (100+ messages): thread loads the latest page, "load older" works, scrolling stays stable.
3. Export leads CSV with filters applied; open in a spreadsheet and verify columns/rows.

**Edge cases:**
- Reply composer: empty message cannot be sent; very long message (10k chars) handled per schema limit with a UI error, not a crash.
- Contact with no email/phone (channel-only identity) displays cleanly everywhere.
- Simultaneous assignment: two agents open the same conversation; last assignment wins and the event log shows both actions.
- Filter combination returning zero results shows the empty state, not a spinner forever.

## Common Pitfalls

- N+1 queries on the conversation list (contact + last message per row) — use Prisma `include`/aggregates deliberately and check with a 200-conversation dataset.
- Auto-merging contacts on fuzzy name match — explicitly forbidden; only identifiers or agent-confirmed merges.
- Storing "unread" as a UI-only concept — unread/unanswered must be derivable from message data.
- Letting the reply composer post when the conversation belongs to another business (always scope by session businessId, never trust the ID in the URL alone).
- CSV export ignoring active filters — export must reflect the current filter set.

## Definition of Done / Report Back

Stop after this phase. Report: (1) endpoints and UI pages delivered, (2) the realtime choice made (polling or SSE) + DECISIONS.md entry, (3) each Acceptance Criterion pass/fail, (4) any schema/API deviation from docs 04/05 and why, (5) screenshots or a short walkthrough description of the inbox with sample data. Do not start Phase 3.
