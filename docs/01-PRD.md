# 01 — Product Requirements Document (PRD)

**Product:** Unified Multi-Channel AI Business Chatbot Platform
**Version:** 1.0
**Stack:** Next.js (App Router) + TypeScript + MySQL + Prisma + Ollama (Qwen3 4B default), provider abstraction for free hosted AI APIs
**Channels:** Telegram Bot, Facebook Messenger, WhatsApp Business Cloud API, Website Live Chat Widget

---

## 1. Vision

Businesses lose customers because conversations are scattered across apps, answered slowly, and forgotten. This platform gives a business **one place** to receive, answer, and learn from every customer conversation — with an AI assistant that handles routine questions and lead qualification around the clock, and humans who can step in at any moment.

**Long-term vision:** a multi-tenant SaaS platform where any business can connect its channels, load its knowledge base, and get an AI sales/support assistant in under an hour — without giving up human control.

**Immediate vision (v1):** the owner's own digital-services business (SEO, Local SEO, software & mobile development) runs entirely on the platform: every inquiry from Telegram, Messenger, WhatsApp, and the website lands in one inbox, is answered by AI or a human, and qualified inquiries become tracked leads.

---

## 2. Product Goals

| # | Goal | How we know it worked |
|---|------|------|
| G1 | Never miss a customer message | 100% of channel messages appear in the unified inbox with full history |
| G2 | Answer instantly, 24/7 | AI first-response time under a few seconds for FAQ/service questions |
| G3 | Turn conversations into leads | AI collects qualification data and creates structured leads automatically |
| G4 | Keep humans in control | One-click takeover; AI never replies while a human owns the conversation |
| G5 | Single source of truth | Services, prices, FAQs, and policies live in the dashboard; AI answers only from that data |
| G6 | Be channel-agnostic | Adding a channel later requires a new adapter, not changes to inbox/AI/CRM |
| G7 | Be SaaS-ready | All data tenant-scoped by `businessId`; no single-business assumptions in code |
| G8 | Run cheaply | Default AI path (Ollama local) has zero per-message API cost; free hosted tiers as fallback |

### Non-goals for v1

- No drag-and-drop flow builder.
- No outbound bulk/broadcast messaging campaigns.
- No voice calls or voice notes transcription.
- No native mobile admin app (the dashboard is responsive web).
- No automatic merging of contacts based on similar names.

---

## 3. Target Users

### 3.1 Business Owner / Administrator

The person who owns the business account. Configures channels, services, knowledge base, AI behaviour, and team access. Reviews leads and performance. In v1 this is the platform owner himself; in SaaS mode, one owner per tenant business.

**Needs:** quick setup, confidence the AI represents the business correctly, visibility into leads, control over when AI vs. humans answer.

### 3.2 Agent (Support / Sales Staff)

A team member who works the unified inbox: replies to customers, takes over conversations from the AI, updates lead statuses, and follows up.

**Needs:** a fast inbox, full conversation history across channels, clear AI/human status, assignment and status workflows that match how they actually work.

### 3.3 End Customer

A prospect or client who contacts the business on Telegram, Messenger, WhatsApp, or the website widget. They never see the platform itself — only the channel they already use.

**Needs:** fast, accurate, natural answers; an easy path to a human; no repeated questions; their details remembered within the conversation.

---

## 4. Personas

### Persona A — "The Owner" (Admin)

- Runs a digital-services business selling SEO, Local SEO, and development services.
- Personally answers most inquiries today, across four different apps, often late.
- Wants the AI to qualify prospects (budget, timeline, target market) before he spends time on a call.
- Checks the dashboard each morning for new leads and unanswered conversations.
- Success = more qualified leads with less manual chatting, and zero inquiries lost in a channel he forgot to check.

### Persona B — "The Agent" (Support/Sales)

- Handles day-to-day replies and follow-ups.
- Juggles customers who message on WhatsApp in the morning and Facebook in the evening.
- Wants one queue, clear ownership ("this conversation is mine"), and the ability to hand a conversation back to the AI for routine follow-ups.
- Success = no double-replies, no missed follow-ups, full context on every conversation.

### Persona C — "The Local Business Prospect" (End Customer)

- Owns a local business (e.g., a dental clinic, restaurant, or home-services company).
- Finds the business on Google or Facebook and messages: "Do you do Google Maps ranking? How much?"
- Expects an answer in minutes, in simple language, possibly outside office hours.
- Success = gets a clear explanation of Local SEO, is asked sensible questions (city, GBP status, services), and either receives next steps or is connected to a human.

### Persona D — "The Startup Founder" (End Customer)

- Wants a mobile app built; messages via the website widget or Telegram.
- Asks about technologies, timelines, and process; has a rough budget.
- Success = the AI identifies React Native vs Flutter fit, collects platform/features/budget/timeline, creates a qualified lead, and the owner follows up with a proposal.

---

## 5. User Stories by Module

### 5.1 Dashboard (Overview)

- As an **Admin**, I want to see total conversations, total customers, new leads, active conversations, and unanswered messages at a glance, so I know the state of my business every morning.
- As an **Admin**, I want conversation volume broken down by channel, so I know which channels actually bring customers.
- As an **Admin**, I want lead conversion statistics (by status and category), so I can see which services sell.
- As an **Agent**, I want a "recent activity" feed, so I can pick up where work is happening.

### 5.2 Unified Inbox

- As an **Agent**, I want all conversations from all channels in one list, so I never switch apps.
- As an **Agent**, I want to filter by channel, status, assignment, and AI/human handling, so I can work my queue.
- As an **Agent**, I want to open a conversation and see the complete history, so I never ask a customer to repeat themselves.
- As an **Agent**, I want to reply from the dashboard and have the message delivered on the customer's original channel.
- As an **Agent**, I want to take over a conversation from the AI with one action, so the AI stops replying while I talk.
- As an **Agent**, I want to return a conversation to AI mode, so routine follow-ups are automated again.
- As an **Admin**, I want to assign conversations to specific agents and mark them Open / Pending / Resolved.

### 5.3 Contacts

- As an **Agent**, I want each customer stored once as a contact with name, phone, email, and their channel identities (Telegram ID, Facebook ID, WhatsApp ID), so I have one customer record.
- As an **Admin**, I want contacts to record source channel, first interaction, and last interaction, so I understand where customers come from.
- As an **Admin**, I want cross-channel identity linking only via reliable identifiers or my explicit action — never an automatic merge because two names look alike.

### 5.4 Leads

- As an **Admin**, I want a lead automatically created when a customer expresses project interest, with name, contact details, service category, description, budget, timeline, channel, and status.
- As an **Agent**, I want to edit, assign, search, and filter leads by status, category, channel, and date.
- As an **Admin**, I want to export leads (CSV) for follow-up outside the platform.
- As an **Admin**, I want to be notified immediately when a new qualified lead is created.

### 5.5 Services Management

- As an **Admin**, I want to add/edit/enable/disable services and packages (SEO packages, Local SEO packages, backlink packages, development services) with descriptions, technologies, optional starting price, and optional delivery estimate.
- As an **Admin**, I want the AI to always use the current database services — if I change a price or disable a service, the AI's answers change without a code deploy.

### 5.6 Knowledge Base

- As an **Admin**, I want to add company information, FAQs, policies, portfolio summaries, timelines, and technology notes as knowledge documents.
- As an **Admin**, I want the AI to answer from this knowledge (RAG) and to say it doesn't know — or hand over — rather than invent an answer.

### 5.7 Channels

- As an **Admin**, I want to connect a Telegram bot by token and receive/send messages via webhook.
- As an **Admin**, I want to connect a Facebook Page and receive Messenger conversations in the inbox.
- As an **Admin**, I want to connect a WhatsApp Business number via the Cloud API, including sending approved templates when the 24-hour window requires them.
- As an **Admin**, I want a website widget I can embed with one script tag, with my brand colour, position, welcome message, and allowed domains.

### 5.8 AI Engine

- As an **Admin**, I want to choose the AI provider and model (Ollama/Qwen3 by default; Groq, Gemini free tier, OpenRouter free models, or Grok as alternatives) without changing any channel code.
- As an **Admin**, I want to configure the system prompt, personality, temperature, and maximum response length.
- As a **Customer**, I want the AI to understand my context across the conversation and respond in my language.
- As a **Customer**, I want the AI to ask natural qualification questions — not a rigid form — and to stop asking when I stop cooperating.

### 5.9 Human Handover

- As a **Customer**, I want to reach a human by simply asking ("talk to a person"), requesting a custom quotation, or describing something complex.
- As an **Admin/Agent**, I want to be notified the moment a conversation needs a human.
- As an **Agent**, I want all takeover and hand-back events recorded in the conversation timeline.

### 5.10 Settings & Team

- As an **Admin**, I want business profile settings (name, logo, description, website, email, phone, timezone).
- As an **Admin**, I want channel and AI credentials stored securely, server-side, never visible in the frontend after saving.
- As an **Admin**, I want role-based access: Admins manage settings; Agents work conversations and leads.

---

## 6. Functional Requirements

### 6.1 Platform & Tenancy

- FR-1.1 The system shall support multiple businesses (tenants); every business-owned record shall carry `businessId`.
- FR-1.2 All data access shall be scoped to the authenticated user's business(es). Cross-tenant access shall be impossible via API manipulation.
- FR-1.3 A user may belong to a business through a membership with a role (extensible: OWNER, ADMIN, AGENT).

### 6.2 Dashboard

- FR-2.1 Show totals: conversations, contacts, leads; counts of active conversations and unanswered messages.
- FR-2.2 Show conversations by channel and lead statistics by status and category.
- FR-2.3 Show recent customer activity (latest messages, new leads, handovers).

### 6.3 Unified Inbox & Conversations

- FR-3.1 Ingest messages from all connected channels into unified conversations.
- FR-3.2 Conversation states: `OPEN`, `PENDING`, `RESOLVED`; handling mode: AI or HUMAN; assignment to an agent.
- FR-3.3 Agents can reply from the dashboard; replies are delivered through the originating channel's API.
- FR-3.4 Real-time (or near-real-time) inbox updates without manual refresh.
- FR-3.5 Search conversations by customer name/identifier and message content; filter by channel/status/assignee/handling mode.
- FR-3.6 Full message history with direction, channel, timestamps, and delivery/read state where the channel provides it.

### 6.4 Contacts & Identity

- FR-4.1 Store contact fields: name, phone, email, source channel, first/last interaction timestamps.
- FR-4.2 Store per-channel identities (Telegram ID, Facebook PSID, WhatsApp ID) linked to a contact.
- FR-4.3 Link identities across channels only on reliable identifiers (exact phone/email match captured in conversation, or channel-provided identifiers) or explicit admin merge action. **Name similarity alone must never trigger a merge.**
- FR-4.4 Admins can manually merge/split contacts; merges are recorded as events.

### 6.5 Leads

- FR-5.1 Auto-create a lead when the AI (or an agent) detects project interest, capturing: name, email, phone, service category, project description/requirements, budget, expected delivery date/timeline, source channel, conversation link.
- FR-5.2 Lead categories (enum): `ON_PAGE_SEO`, `OFF_PAGE_SEO`, `TECHNICAL_SEO`, `LOCAL_SEO`, `MERN_DEVELOPMENT`, `PHP_DEVELOPMENT`, `REACT_DEVELOPMENT`, `REACT_NATIVE_DEVELOPMENT`, `FLUTTER_DEVELOPMENT`, `OTHER`.
- FR-5.3 Lead statuses (enum): `NEW`, `CONTACTED`, `QUALIFIED`, `PROPOSAL_SENT`, `IN_PROGRESS`, `WON`, `LOST`.
- FR-5.4 CRUD, assignment, search, filters (category/channel/date/status), and CSV export.
- FR-5.5 New-lead notification to admin(s) (in-app; channel admin alerts, e.g. Telegram, where configured).

### 6.6 Services & Knowledge Base

- FR-6.1 Admin CRUD for services: name, category, description, technologies, optional starting price, optional estimated delivery time, portfolio images, active/inactive.
- FR-6.2 The AI shall read services from the database at answer time (no hard-coded catalogue in prompts beyond structure).
- FR-6.3 Admin CRUD for knowledge documents (company info, FAQs, pricing notes, portfolio, timelines, technologies, policies, contact info).
- FR-6.4 Retrieval (RAG): relevant knowledge chunks are retrieved per question and supplied to the AI as context; answers must be grounded in retrieved content.

### 6.7 AI Engine

- FR-7.1 Central AI service used identically by all channels; channels never call providers directly.
- FR-7.2 Provider abstraction with a common interface; default provider Ollama (Qwen3 4B); configurable alternates: Groq, Google Gemini free tier, OpenRouter free models, xAI Grok.
- FR-7.3 Context-aware replies using conversation history (bounded window) + retrieved knowledge + service data.
- FR-7.4 Intent detection and lead qualification per service category using the question sets in `docs/02-FEATURES.md`.
- FR-7.5 Configurable system prompt, personality, temperature, max response length; per-business AI configuration.
- FR-7.6 Language-aware responses: reply in the customer's language where the model supports it.
- FR-7.7 Graceful degradation: on provider timeout/error, the customer gets a polite fallback message, the conversation is flagged for human attention, and the failure is logged — never a silent drop or a fabricated answer.
- FR-7.8 The AI must never invent prices, guarantees, rankings, timelines, testimonials, or portfolio items.

### 6.8 Channels

- FR-8.1 Telegram: webhook receive, AI + human replies, service display, requirement collection, lead creation, admin notifications.
- FR-8.2 Facebook Messenger: Page connection, webhook receive, Send API replies, inbox sync, human takeover; compliant with Meta messaging policy.
- FR-8.3 WhatsApp Cloud API: number connection, webhook receive, replies within the 24-hour customer service window, approved template messages outside it, conversation history, lead collection, takeover.
- FR-8.4 Website widget: floating button + expandable window, welcome message, AI chat, history for returning visitors, info collection, lead generation, brand colour/position config, domain allow-list, embed via a single script tag with a public business key (never a private API key).

### 6.9 Human Handover

- FR-9.1 Triggers: customer asks for a human; customer requests a custom quotation; complex technical requirement; AI low confidence / cannot answer; agent manually takes over.
- FR-9.2 On takeover: AI replies pause for that conversation, admin/agent is notified, the event is stored.
- FR-9.3 Agents can return the conversation to AI mode; the event is stored.

### 6.10 Settings, Security & Jobs

- FR-10.1 Settings sections: General, Channels, AI — with secrets write-only in the UI and encrypted at rest.
- FR-10.2 Webhook signature verification for Meta and WhatsApp; secret-token verification for Telegram; widget origin checks.
- FR-10.3 Background processing with Redis + BullMQ for webhook handling, AI replies, sending, notifications, and retries with backoff.
- FR-10.4 Audit trail: conversation events and webhook events are stored (including failed/duplicate deliveries, which must be deduplicated idempotently).

---

## 7. Non-Functional Requirements

| Area | Requirement |
|---|---|
| **Performance** | Webhook endpoints acknowledge within ~2s (work is queued). Dashboard pages load interactively on a typical VPS. AI reply latency is dominated by the model; the UI must show typing/pending states rather than blocking. |
| **Reliability** | Webhook processing is idempotent (duplicate deliveries from Meta/Telegram must not duplicate messages). Failed sends/AI calls retry with backoff via BullMQ and surface in logs. |
| **Scalability** | Stateless Next.js app + external MySQL/Redis so the app tier can scale horizontally; workers scale independently of web processes. Tenant scoping keeps SaaS growth a data problem, not a code problem. |
| **Security** | AuthN/AuthZ on every admin route; RBAC; Zod validation on every API input; rate limiting on public endpoints (widget, webhooks); CSRF protection where applicable; secrets encrypted at rest and never sent to the client; Ollama bound to localhost/private network only. |
| **Privacy** | Customer data is tenant-isolated; exports are admin-only; credentials/tokens are never logged in plaintext. |
| **Maintainability** | Modular architecture (`src/modules/*`), strict TypeScript, Prisma migrations for all schema changes, no business logic in route handlers beyond orchestration. |
| **Observability** | Structured logs for webhooks, AI calls (provider, latency, error), and job failures; conversation/webhook event tables double as an audit trail. |
| **Cost** | Default path must run with zero AI API spend (local Ollama). Hosted providers are opt-in per business and must be selectable without code changes. |
| **Compatibility** | Dashboard works on current Chrome/Edge/Firefox/Safari; widget works on modern mobile and desktop browsers and does not break host-page CSS/JS. |

---

## 8. Scope

### 8.1 In Scope (v1)

- Admin dashboard: Overview, Unified Inbox, Contacts, Leads, Services, Knowledge Base, Integrations/Channels, AI Settings, General Settings, Notifications.
- All four channels with real, tested integrations.
- Central AI engine with provider abstraction, RAG knowledge retrieval, intent detection, lead qualification, and human handover.
- Multi-tenant data model (`businessId` everywhere) with single-business operation in v1 UI.
- Redis + BullMQ background processing; VPS + Nginx deployment with HTTPS.

### 8.2 Out of Scope (v1) — candidates for later

- Public SaaS signup, billing/subscriptions, and tenant self-onboarding UI.
- Broadcast/campaign messaging and marketing automation sequences.
- Voice, calls, and media transcription.
- Native mobile apps for admins/agents.
- Additional channels (Instagram DMs, email, SMS) — the adapter architecture must not prevent them.
- Advanced BI/reporting beyond the Overview metrics and lead statistics.
- Automated contact merging by fuzzy matching (explicitly excluded for data-safety reasons).

---

## 9. Success Metrics

| Metric | Target (first 90 days of live use) |
|---|---|
| Message capture | 100% of channel messages present in the inbox (verified against channel apps) |
| AI first-response time | < 10 seconds end-to-end for standard questions on the default Ollama setup |
| AI resolution share | ≥ 50% of FAQ/service-information conversations completed without human help |
| Lead capture completeness | ≥ 80% of AI-created leads include category + at least one contact method + a requirement summary |
| Handover reliability | 100% of explicit "human" requests trigger takeover + admin notification |
| Missed-message rate | 0 conversations left unanswered > 24h without an inbox flag |
| AI factual errors | 0 invented prices/guarantees in sampled conversation reviews (weekly spot-check) |
| Owner time saved | Owner reports fewer manual first-response chats week over week |

---

## 10. Assumptions

- A VPS with enough RAM/CPU (or a separate private host) is available to run Ollama + Qwen3 4B at acceptable latency; otherwise a free hosted provider is configured as the default for that business.
- The business has (or will create): a Telegram bot via BotFather, a Facebook Page + Meta app, and a WhatsApp Business account with a registered number.
- Admin users are trusted team members; v1 RBAC is coarse (Admin vs Agent).
- Customers initiate conversations (inbound-first product); outbound contact respects each platform's rules.
- English is the primary business language, with language-aware AI replies where customers write in other languages.

---

## 11. Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| **Meta app review & permissions** — Messenger/WhatsApp features may require app review; approval timelines are outside our control. | Channel launch delay | Start Meta app setup early (Phase 6 prep during earlier phases); build/test in development mode with test users/numbers; keep Telegram + widget launch independent of Meta. |
| **WhatsApp template & window policy** — Business-initiated messages outside the 24h window require approved templates and may incur per-message charges; policy violations can restrict the number. | Messages blocked; account quality rating drops | Design flows to be inbound-first; implement template management and window checks in the WhatsApp adapter; never send unsolicited bulk messages; surface Meta's quality/status in settings. |
| **Ollama hosting & performance** — A small VPS may run Qwen3 4B slowly; exposing Ollama publicly would be a serious security hole. | Slow replies; security incident | Bind Ollama to localhost/private network only, fronted solely by the app server; set timeouts + graceful fallback; allow per-business switch to Groq/Gemini free tiers if local inference is too slow. |
| **Free-tier AI limits** — Groq/Gemini/OpenRouter free tiers have rate limits and changing terms; Grok availability/pricing may change. | Throttled or failed replies | Provider abstraction with configurable fallback order; queue + retry; log provider errors; never hard-code one vendor's limits into business logic. |
| **AI hallucination** — The model may invent prices, timelines, or results. | Reputational/legal harm | RAG grounding; explicit system-prompt prohibitions (see `docs/09-AI-PROMPTS-AND-FLOWS.md`); low-confidence handover; weekly spot-checks of conversations. |
| **Webhook duplication/out-of-order delivery** — Platforms retry and reorder events. | Duplicate messages, confused history | Idempotency keys per channel event; store raw webhook events; order by platform timestamps where available. |
| **Token/credential leakage** | Full channel compromise | Encrypt secrets at rest; server-side only; write-only settings UI; never log secrets; rotate on suspicion. |
| **Scope creep toward full SaaS in v1** | Delayed launch | v1 UI is single-business; multi-tenancy exists in the data model and access control only. Billing/onboarding are explicitly out of scope. |

---

## 12. Acceptance Criteria (Product Level)

- [ ] A customer can message on each of the four channels and see their conversation appear in the unified inbox.
- [ ] The AI answers service/FAQ questions on every channel using Services + Knowledge Base data only.
- [ ] A qualified inquiry on any channel creates a lead with the correct category and notifies the admin.
- [ ] An agent can take over any conversation, reply, and hand it back to the AI; all events are recorded.
- [ ] Changing a service price/description in the dashboard changes subsequent AI answers with no deploy.
- [ ] No secret is visible in any frontend response, page source, or log line.
- [ ] Duplicate webhook deliveries do not create duplicate messages.
- [ ] With Ollama stopped, the system degrades gracefully (fallback message + human flag) instead of failing silently.

*End of 01-PRD. Next: `docs/02-FEATURES.md`.*
