# PHASE 7 — HUMAN HANDOVER, ANALYTICS, NOTIFICATIONS, SECURITY & PRODUCTION LAUNCH

**Goal:** Finish the platform for real use: a complete human-takeover state machine with a polished agent workflow, in-app + Telegram admin notifications, real analytics on the Overview dashboard, a full security-hardening pass against `docs/10`, and a production deployment on a VPS per `docs/12` — ending in a verified go-live with all four channels.

**Prerequisites:** Phase 6 complete and accepted (all four channels live, regression matrix passing, leads + AI working everywhere).

**References:** `docs/08-AI-ENGINE.md` (handover triggers), `docs/10-SECURITY.md` (the hardening checklist — this phase executes it), `docs/12-DEPLOYMENT.md` (VPS, Nginx, process model, backups, go-live), `docs/11-UI-UX.md` (dashboard + notifications UI), `docs/01-PRD.md` (success criteria for launch sign-off).

---

## Tasks

1. **Handover state machine (formalize + complete).**
   - States on a conversation: handling mode `AI` | `HUMAN`, plus handover metadata (requestedAt, reason, takenOverBy, returnedAt). Implement as explicit transitions in `conversations.service.ts` — no ad-hoc flag flips:
     - `AI → HUMAN` triggers: (a) customer asks for a human (extraction flag from Phase 3 / `/human` / widget button), (b) customer requests a custom quotation, (c) AI low-confidence or repeated failure on a complex query (threshold per doc 08), (d) agent manually takes over from the inbox, (e) admin rule: conversation assigned to an agent implies HUMAN until returned.
     - `HUMAN → AI` only by an explicit agent action ("Return to AI" button) — never automatic, never on a timer in this phase.
   - Enforcement: the AI pipeline checks mode at processing time (a message queued while in AI mode but processed after takeover must NOT get an AI reply — re-check mode inside the job, not only at enqueue).
   - Every transition writes a `ConversationEvent` (HANDOVER_REQUESTED / TAKEOVER / RETURNED_TO_AI) with actor + reason; the customer gets a polite system message on their channel ("You're now connected with our team…" / on return, a brief note) per doc 08 wording — internal reasons are never sent to the customer.
   - Inbox UX: takeover button prominent in the thread header; HUMAN conversations show the owning agent; a "Needs attention" inbox filter (handover requested + unassigned, or HUMAN + last message inbound older than X minutes); visual state so an agent can see at a glance which conversations the AI is handling vs waiting on a human.
   - Race guard: two agents taking over simultaneously → first wins, second sees "already taken by <name>".

2. **Notifications (complete the system).**
   - In-app: `Notification` rows for LEAD_CREATED (qualified), HANDOVER_REQUESTED, CONVERSATION_UNANSWERED_SLA (threshold configurable, default per doc 11), AI_FAILURE_SPIKE (optional if simple: repeated provider failures). Dashboard header bell with unread count, dropdown list, mark-as-read / mark-all, click-through to the conversation/lead. Poll-based refresh is fine (reuse the Phase 2 realtime mechanism).
   - Telegram admin alerts (from Phase 4) extended to the same event set; per-business notification settings (which events, which admin chat) in Settings → Notifications; quiet behaviour: no duplicate in-app + Telegram spam for the same event (one Notification row, Telegram is a delivery of it — record delivery status).
   - Notifications are per-business and per-role: AGENTs see notifications for their assigned/unassigned pool per doc 11; ADMINs see all. A user never sees another business's notifications.

3. **Analytics on the Overview dashboard.**
   - Replace remaining placeholders with real aggregates (all business-scoped, date-range selectable: today / 7d / 30d):
     - Cards: total conversations, total customers (contacts), new leads, active conversations, unanswered messages — now with range deltas.
     - Conversations by channel (Telegram / Messenger / WhatsApp / Website) — counts + share.
     - Lead funnel: counts by status (NEW → CONTACTED → QUALIFIED → PROPOSAL_SENT → IN_PROGRESS → WON / LOST) + conversion % (WON / total closed), and leads by category (the 10 categories).
     - AI performance: AI-handled vs human-handled conversations, handover count + top handover reasons, average AI response latency (from ConversationEvent metadata), AI failure count.
     - Recent activity feed: latest conversations/leads/events.
   - Implementation: aggregation queries in a `modules/analytics` service (no loading all rows into memory); simple chart components (shadcn-friendly, e.g. bar/donut built from the existing component set or a small chart lib — log the choice in DECISIONS.md). Empty-range states handled.
   - Numbers must reconcile: pick one conversation and one lead and hand-verify dashboard counts against the DB during testing.

4. **Security hardening pass (execute `docs/10-SECURITY.md` end-to-end).**
   - Auth/session: bcrypt cost, session cookie flags (httpOnly, secure in prod, sameSite), login rate limiting + lockout/backoff, no user-enumeration in errors.
   - RBAC sweep: every API route checked for session + role + business scoping (write a route inventory and test the AGENT-forbidden set: settings, channel configs, AI keys, user management, lead delete).
   - Secrets: channel tokens + AI keys encrypted at rest (verify the DB actually contains ciphertext), `.env` not in git, no secrets in logs (grep logs for token patterns during testing), Settings GET endpoints never return secret values.
   - Webhooks: Telegram secret, Meta signature, WhatsApp verification — re-run the negative tests from Phases 4/6 (wrong secret/signature → 401) against the production-like config.
   - Public widget endpoints: rate limits active, allowlist enforced, session tokens expire, CORS locked to allowlisted origins.
   - Input/output safety: Zod on all inputs (spot-check every route), React escaping verified with `<script>` payloads in chat messages (widget + inbox render as text), Prisma parameterization (no raw SQL string building), file/attachment metadata treated as untrusted.
   - Headers & transport: HTTPS everywhere in prod, HSTS + basic security headers via Nginx/Next config per doc 10/12, CSRF posture for cookie-session mutations reviewed (SameSite + origin checks where doc 10 requires).
   - Audit: admin actions (settings changes, merges, deletions, takeovers) present in events/logs; audit log viewable by ADMIN (simple list is enough).
   - Dependency + config check: `npm audit` reviewed (critical/high fixed or documented), debug/dev endpoints (`/api/dev/*` from Phase 2) confirmed disabled in production mode.

5. **Production deployment (per `docs/12-DEPLOYMENT.md`).**
   - VPS setup: Node LTS, MySQL 8 (or managed), Redis, PM2 (or systemd) process model for the Next.js app + the BullMQ worker process (workers must run as their own process — define it in the process config, not inside the web process), Nginx reverse proxy, Let's Encrypt HTTPS, firewall (only 80/443 + SSH; MySQL/Redis/Ollama bound to localhost/private).
   - Ollama on the server: installed as a service, `qwen3:4b` (+ embedding model) pulled, bound to localhost only — verified unreachable from the public internet (external port check) while the app reaches it internally.
   - Production env: separate `.env.production` values, `NEXTAUTH_URL` = the real domain, strong `NEXTAUTH_SECRET`, seed run once for the real admin (then seed credentials rotated/removed from any shared doc), `prisma migrate deploy` in the release steps.
   - Webhooks re-pointed to production URLs: Telegram `setWebhook` to the prod domain, Meta app webhook URL updated + re-verified, widget embed snippet updated with the prod domain; all four channels re-tested live on production.
   - Backups: automated MySQL backups (daily, retention per doc 12) + a documented restore drill executed once on a scratch database; backup of `.env`/config in the owner's password manager (note in runbook, not the values).
   - `docs`-aligned runbook: `DEPLOYMENT-RUNBOOK.md` in the project root — deploy steps, rollback steps (previous build + migrate caution), log locations, restart commands, webhook re-registration commands.

6. **Go-live verification + handover pack.**
   - Execute the Go-Live Checklist below on production with real accounts.
   - Update `README.md` (production URLs, admin guide pointers), finalize `DECISIONS.md`, and write a short `ADMIN-GUIDE.md`: daily workflows (inbox, takeover, leads, adding knowledge, adding a service, reading analytics, what to do when AI is wrong — edit knowledge/service, not code).

## Deliverables

- Complete handover state machine + inbox UX + notifications (in-app + Telegram) with settings.
- Live analytics Overview dashboard.
- Security pass evidence: route/RBAC inventory, negative webhook tests, secret-storage verification.
- Production deployment on VPS + `DEPLOYMENT-RUNBOOK.md` + backup/restore proof.
- `ADMIN-GUIDE.md`; go-live checklist results.

## Acceptance Criteria

- [ ] Takeover by each trigger (customer request, quote request, agent manual) flips the conversation to HUMAN, stops AI replies (including a message queued before the flip), notifies the admin, and "Return to AI" resumes AI replies — on at least two different channels.
- [ ] Dashboard bell shows a handover + a qualified-lead notification within seconds of the event; clicking one opens the right conversation/lead; unread count decrements on read; an AGENT does not see notifications outside their scope.
- [ ] Overview analytics reconcile with the database for a hand-checked sample (conversations by channel, lead funnel counts, handover count) in the 7-day view.
- [ ] Security: AGENT receives 403 on every route in the admin-only inventory; wrong-signature/wrong-secret webhook calls return 401 on production config; channel tokens in the DB are ciphertext; a `<script>alert(1)</script>` chat message renders as inert text in widget and inbox.
- [ ] Production: the site loads over HTTPS with valid cert; Ollama's port is unreachable from outside (verified with an external check) while AI replies work on the live site.
- [ ] All four channels pass the Phase 6 regression matrix again **on production**.
- [ ] A database backup is taken and successfully restored into a scratch database with matching row counts for conversations/messages/leads.
- [ ] Dev-only endpoints return 404/disabled in production mode.
- [ ] Rollback drill: redeploying the previous build works and the app serves normally (documented in the runbook).

## Testing Steps

**Manual:**
1. Full go-live script per channel on production: new customer → AI chat → qualification → lead → notification → agent takeover in inbox → reply → return to AI → resolution.
2. Analytics day-in-the-life: generate a known set of conversations/leads across channels, then verify every Overview number.
3. Notification settings: disable Telegram alerts → event creates in-app notification only; re-enable → both fire.

**Edge cases:**
- Handover requested while the AI is mid-generation → the in-flight reply is suppressed or clearly handled per doc 08 (no AI message lands after the takeover notice).
- Agent returns a conversation to AI while the customer is typing → next customer message gets an AI reply; no double handling.
- AI provider down in production → conversations queue, admin gets a failure notification, customers get the configured graceful behaviour (no errors leaked), recovery is automatic when the provider returns.
- Traffic spike simulation: 50 near-simultaneous widget messages → queue drains in order, no lost messages, dashboard stays responsive.

## Common Pitfalls

- Checking handling mode only when the message is enqueued — the takeover race means the check must happen again at processing time.
- Analytics computed by loading entire tables into the app — use SQL aggregates; the dashboard must stay fast as data grows.
- Shipping to production with development webhook URLs, test tokens, or the dev sample-data endpoint still enabled.
- Exposing Ollama "temporarily" through the firewall for debugging and forgetting to close it — it must never be public, debug via SSH tunnel instead.
- Backups configured but never restore-tested — an untested backup is not a backup.
- Treating go-live as "it loads" — go-live is the full per-channel customer journey on production, nothing less.

## Go-Live Checklist (all must be ✅ before declaring launch)

- [ ] Domain + HTTPS valid; HTTP redirects to HTTPS.
- [ ] Production env reviewed; secrets strong + stored safely; seed admin password changed from any default.
- [ ] Migrations applied on production DB; backup taken pre-launch and restore-tested.
- [ ] Telegram webhook → production URL, secret set, live message test passed.
- [ ] Meta webhook → production URL, signature verified, Messenger live test passed.
- [ ] WhatsApp number live, template(s) approved, window + template test passed.
- [ ] Widget installed on the real business website, allowlist = real domains only (no localhost), live test passed.
- [ ] AI provider(s) configured for production; Ollama local-only verified; fallback provider tested by stopping Ollama.
- [ ] Admin notifications reaching the real admin (in-app + Telegram).
- [ ] Analytics showing real production data.
- [ ] Runbook + admin guide delivered; owner knows how to add knowledge/services and handle takeovers.

## Definition of Done / Report Back

Final report: (1) production URL + deployment summary (processes, backup schedule), (2) every Go-Live Checklist item with evidence, (3) security pass results (route inventory count, negative tests, secret-storage verification), (4) analytics reconciliation result, (5) all Acceptance Criteria pass/fail, (6) final DECISIONS.md summary and known limitations / recommended next steps (e.g. SaaS multi-business onboarding, additional channels). This completes the 7-phase build.
