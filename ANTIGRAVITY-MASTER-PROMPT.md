# ANTIGRAVITY MASTER PROMPT — Unified Multi-Channel AI Business Chatbot Platform

> **How to use this file:** Paste this entire prompt into Antigravity as the FIRST message of the project, together with the `docs/` folder (docs 01–12) and the `tasks/` folder (Phase 1–7). Then instruct Antigravity phase by phase: "Start Phase 1" → wait for its report → "Start Phase 2" → and so on. Never let it skip ahead.

---

## 1. PROJECT SUMMARY

Build a **Unified Multi-Channel AI Business Chatbot Platform**: a production-oriented web application where a business manages customer conversations from **four channels — Telegram, Facebook Messenger, WhatsApp Business, and a website live-chat widget — in one admin dashboard**, with a central AI engine that answers questions, qualifies leads, collects project requirements, and hands conversations over to human agents when needed.

The platform is initially built for **one software/SEO services business**, but the architecture must be **multi-tenant-ready**: every business-specific record carries a `businessId`, so the same codebase can later serve many businesses as a SaaS product.

The AI is a **sales and lead-generation assistant**, not a generic chatbot. It must greet professionally, identify the customer's need, recommend the right service, ask qualification questions naturally (never interrogating — a few questions per conversation, woven into the chat), save qualified leads to the database, notify the admin, and offer a human representative at any time.

## 2. TECHNOLOGY STACK (FIXED — DO NOT SUBSTITUTE)

| Layer | Technology |
|---|---|
| Framework | Next.js (App Router), latest stable |
| Language | TypeScript (strict mode) |
| Styling | Tailwind CSS + shadcn/ui + Lucide React icons |
| Forms | React Hook Form + Zod |
| ORM / DB | Prisma ORM + MySQL 8 |
| Auth | NextAuth.js (credentials provider), bcrypt password hashing |
| Background jobs | Redis + BullMQ |
| AI (default, local) | Ollama running **Qwen3** (start with `qwen3:4b`) |
| AI (cloud, pluggable) | Groq (free tier), Google Gemini (free tier), OpenRouter (free models), xAI Grok — all behind one provider interface |
| Telegram | Telegraf (Telegram Bot API, webhook mode) |
| Facebook | Meta Messenger Platform (webhooks + Send API) |
| WhatsApp | WhatsApp Business Cloud API (official Meta API only) |
| Deployment | VPS + Nginx reverse proxy + HTTPS (Let's Encrypt) |

No mandatory OpenAI dependency. No Firebase. No MongoDB. No mock-data substitutes in production paths.

## 3. ARCHITECTURE RULES (NON-NEGOTIABLE)

1. **Modular structure.** Business logic lives in `src/modules/` (one folder per domain: `ai`, `telegram`, `facebook`, `whatsapp`, `website-chat`, `contacts`, `conversations`, `leads`, `notifications`, `knowledge`, `services`). API routes and pages stay thin — they call module services, they do not contain business logic.
2. **Provider abstraction for AI.** All AI calls go through a single `AIProvider` interface (`chat()`, `embed()` optional, `healthCheck()`). Ollama is the default implementation. Groq, Gemini, OpenRouter and Grok are separate implementations selected by admin settings / env. **Channel code must never call an AI SDK directly.**
3. **Normalized channel messages.** Every channel adapter converts its platform payload into ONE internal `NormalizedInboundMessage` shape (`channel`, `businessId`, `externalChatId`, `externalUserId`, `text`, `attachments`, `timestamp`, `rawPayload`) before anything touches the database or the AI. Outbound replies go through the same adapter in reverse. Adding a fifth channel must require only a new adapter + webhook route, nothing else.
4. **`businessId` everywhere.** Every business-owned table (contacts, conversations, messages, leads, services, knowledge, channel configs, AI configs) has a `businessId` foreign key, and every query is scoped by it. Tenant isolation is enforced in the service layer, not just the UI.
5. **Secrets server-side only.** Telegram bot tokens, Meta/WhatsApp tokens, AI API keys, `DATABASE_URL`, `NEXTAUTH_SECRET` live in environment variables or encrypted DB fields. They must **never** appear in client components, in `public/widget.js`, in API responses, or in git. The widget identifies a business by a public `businessId`/widget key only.
6. **Ollama is never public.** Ollama binds to localhost / private network only. The Next.js server calls it server-side. Never expose port 11434 through Nginx or a firewall.
7. **Validate everything.** Every API route and webhook handler validates input with **Zod** schemas. Webhooks additionally verify platform signatures/secrets (Telegram secret token, Meta `X-Hub-Signature-256`, WhatsApp verify token + signature) before processing.
8. **Prisma migrations only.** Schema changes go through `prisma migrate dev` / `migrate deploy`. Never hand-edit the database, never use `db push` in production.
9. **No mock data in production paths.** Seed data is allowed for the default business, services and admin user. Dashboards, inbox, leads and AI must read/write the real database. If an integration is not yet configured, show a clear "not configured" state — do not fake messages.
10. **The AI never invents business facts.** The AI must never invent prices, discounts, guarantees, ranking promises, timelines, testimonials or portfolio items. It may only state facts retrieved from the Services table and the Knowledge Base. If a price is not in the database, the AI says pricing depends on scope and offers a human quote. Starting prices are optional fields — if empty, the AI does not quote a number.
11. **Human handover is a hard state.** When a conversation is in `HUMAN` mode, the AI must not reply to it — enforced in the message-processing pipeline, not by a prompt instruction.
12. **Idempotent webhooks.** Every webhook event is stored in `WebhookEvent` with its platform event ID; duplicates are detected and dropped. Platforms retry webhooks — processing the same message twice is a bug.
13. **Errors are handled, not hidden.** AI timeouts, provider errors, and platform send failures are caught, logged (`ConversationEvent`), retried via BullMQ where appropriate, and surfaced in the admin UI. The customer must never receive a stack trace; the conversation must never be left in a broken state.
14. **Keep a DECISIONS.md.** At the project root, maintain `DECISIONS.md`: every significant choice (library, schema change, workaround, deviation from these docs) gets a dated entry with the reason. Update it in every phase.

## 4. BUSINESS PROFILE (WHAT THE AI SELLS)

The business provides three service families. Full detail is in `docs/02-BUSINESS-PROFILE.md`; this is the summary the AI's behaviour is built around.

**A. SEO Services**
- *On-Page SEO:* keyword research, content/meta/heading optimization, internal linking, image SEO, URL optimization, search-intent optimization.
- *Off-Page SEO:* backlink building, guest posting, citation building, directory submissions, competitor backlink analysis, outreach.
- *Technical SEO:* technical audits, Search Console setup, sitemap/robots.txt, indexing fixes, Core Web Vitals, speed, mobile usability, schema markup.

**B. Local SEO Services (major category)**
Google Business Profile optimization, Google Maps SEO, local keyword research, local citations + NAP consistency, local directories, local backlinks, location landing pages, Google reviews strategy, local competitor analysis.
Qualification questions: business name? website? city/locations targeted? has a Google Business Profile? which keywords?

**C. Software & Mobile Development**
- *MERN Stack:* MongoDB, Express, React, Next.js, Node.js, REST APIs, admin dashboards, e-commerce, custom web apps.
- *Frontend:* React, Next.js, TypeScript, Tailwind, responsive UIs, dashboards.
- *PHP:* Core PHP + MySQL, custom PHP apps, business systems, APIs.
- *React Native:* Android + iOS cross-platform apps, Firebase, push notifications, API integration, auth, real-time features, deployment assistance.
- *Flutter:* Android + iOS cross-platform apps, custom UIs, API/Firebase integration.

**Lead categories (exact enum — use these values):**
`ON_PAGE_SEO`, `OFF_PAGE_SEO`, `TECHNICAL_SEO`, `LOCAL_SEO`, `MERN_DEVELOPMENT`, `PHP_DEVELOPMENT`, `REACT_DEVELOPMENT`, `REACT_NATIVE_DEVELOPMENT`, `FLUTTER_DEVELOPMENT`, `OTHER`

**Lead statuses (exact enum):** `NEW`, `CONTACTED`, `QUALIFIED`, `PROPOSAL_SENT`, `IN_PROGRESS`, `WON`, `LOST`

**AI sales behaviour:** greet → identify need → recommend relevant service → explain benefit briefly → collect info naturally (name, contact, project/service details, budget, timeline — not all at once) → save/update the lead → notify admin → offer a human at any point. Trigger human handover when: the customer asks for a human, asks for a custom quotation, has a complex technical requirement, or the AI cannot answer confidently.

## 5. DOCUMENT INDEX (READ BEFORE CODING EACH PHASE)

| Doc | Contents |
|---|---|
| `docs/01-PRD.md` | Product requirements, scope, user roles, success criteria |
| `docs/02-BUSINESS-PROFILE.md` | Full business profile, services, qualification question sets per category |
| `docs/03-ARCHITECTURE.md` | System architecture, module map, message-processing pipeline, data flow |
| `docs/04-DATABASE-SCHEMA.md` | **Complete Prisma schema** — all 19 models, relations, indexes, enums |
| `docs/05-API-SPEC.md` | All REST endpoints, request/response shapes, Zod contracts |
| `docs/06-WIDGET-SPEC.md` | Website chat widget: embed, loader, UI, session, theming, security |
| `docs/07-CHANNEL-INTEGRATIONS.md` | Telegram, Messenger, WhatsApp: webhook flows, payloads, adapters, platform rules |
| `docs/08-AI-ENGINE.md` | AI provider interface, context assembly, intent detection, lead extraction, handover triggers |
| `docs/09-RAG-KNOWLEDGE-BASE.md` | Knowledge documents, chunking, embeddings, retrieval, grounding rules |
| `docs/10-SECURITY.md` | Auth, RBAC, encryption, webhook verification, rate limiting, audit, tenant isolation |
| `docs/11-UI-UX.md` | Dashboard pages, inbox behaviour, states (loading/empty/error), design rules |
| `docs/12-DEPLOYMENT.md` | VPS setup, Nginx, PM2/process model, Ollama on server, backups, go-live |

Phase task files live in `tasks/PHASE-1-FOUNDATION.md` … `tasks/PHASE-7-HANDOVER-LAUNCH.md`. Each phase file is the authoritative brief for that phase.

## 6. BUILD ORDER (STRICT)

Build **one phase at a time, in order 1 → 7**. For each phase:

1. Read the phase file completely, plus the docs it references.
2. Implement exactly that phase's tasks — no features from later phases.
3. Run the phase's **Acceptance Criteria** and **Testing steps** yourself.
4. **STOP.** Report back: what was built, which files were created/changed, acceptance criteria results (pass/fail per item), any deviations, and any DECISIONS.md entries added.
5. Wait for approval before starting the next phase.

| Phase | Delivers |
|---|---|
| 1 — Foundation | Next.js + Prisma/MySQL + auth + RBAC + dashboard shell + full DB schema + seed |
| 2 — Inbox & CRM | Contacts, conversations, messages, leads + unified inbox UI |
| 3 — AI Engine | Provider abstraction (Ollama + free cloud providers), RAG knowledge base, intent + lead extraction, AI test console |
| 4 — Telegram | Telegram bot end-to-end via webhook |
| 5 — Website Widget | Embeddable website chat widget end-to-end |
| 6 — Meta Channels | Facebook Messenger + WhatsApp Cloud API; all four channels live |
| 7 — Handover & Launch | Human takeover, analytics, notifications, security pass, production deployment |

## 7. CODING STANDARDS

- TypeScript strict; no `any` without a comment justifying it; prefer `unknown` + Zod parsing for external data.
- All external payloads (webhooks, API bodies, AI JSON output) are parsed with Zod before use.
- Server Components by default; Client Components only where interactivity requires them. No secrets in client code — ever.
- Every list page has loading, empty, and error states. Every form has validation errors in the UI.
- Consistent naming: modules in `src/modules/<domain>/` with `*.service.ts`, `*.schemas.ts`, `*.types.ts`; API routes under `src/app/api/...` mirror `docs/05-API-SPEC.md`.
- Small, focused commits per task if using git; commit messages reference the phase (e.g. `phase-2: unified inbox list + filters`).
- Comments explain *why*, not *what*. No commented-out dead code in delivered phases.
- Environment variables are documented in `.env.example` (names only, no real values) and validated at boot with a Zod env schema that fails fast with a clear message.

## 8. FINAL INSTRUCTION

Begin by confirming you have read this prompt and the document index, then wait for the instruction "Start Phase 1". Build carefully, phase by phase, and keep `DECISIONS.md` updated throughout. When in doubt between a shortcut and the architecture rules above, follow the architecture rules and log the decision.
