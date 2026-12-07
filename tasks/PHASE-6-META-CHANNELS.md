# PHASE 6 — META CHANNELS (Facebook Messenger + WhatsApp Business Cloud API)

**Goal:** The remaining two channels live through the same adapter pattern: Facebook Messenger on a connected Page, and WhatsApp Business via the official Cloud API — both feeding the unified inbox + AI pipeline, both sending agent replies back out, with Meta's platform rules (signature verification, 24-hour messaging window, template messages) handled correctly. The phase ends with a full four-channel regression pass.

**Prerequisites:** Phase 5 complete and accepted (Telegram + Website channels live; adapter contract stable; pipeline + notifications working from two channel types).

**References:** `docs/07-CHANNEL-INTEGRATIONS.md` (Messenger + WhatsApp sections — authoritative for payloads, verification, windows, templates), `docs/05-API-SPEC.md`, `docs/10-SECURITY.md`. Meta's own developer documentation for app setup steps (the admin runbook in Task 1 summarizes; follow doc 07 where they differ).

---

## Tasks

1. **Meta app setup runbook (operator documentation).**
   - Write `scripts/meta-app-setup.md`: creating the Meta app (type: Business), adding Messenger + WhatsApp products, connecting a Facebook Page, adding a WhatsApp Business Account + phone number (test number first), generating Page Access Token / WhatsApp token + `phone_number_id` + `whatsapp_business_account_id`, setting the app webhook URL + verify token, subscribing the Page/WABA to webhook fields (`messages`, `messaging_postbacks` / WhatsApp `messages`), and the App Review / permissions notes (`pages_messaging`, WhatsApp messaging permissions) with what is needed for development mode vs live mode.
   - Be explicit in the runbook about development-mode limits (only app-role users can message) so testing expectations are correct.

2. **Shared Meta webhook plumbing.**
   - Routes per doc 07/05: `GET /api/webhooks/meta/[businessId]` (verification handshake: `hub.mode`, `hub.verify_token`, `hub.challenge` → echo challenge only when the token matches the stored per-business verify token) and `POST` on the same path for events (Messenger + WhatsApp payloads arrive on the same app webhook — route by payload shape/`object` field per doc 07).
   - **Signature verification on every POST:** validate `X-Hub-Signature-256` against the app secret (HMAC-SHA256 of the raw body) before parsing. Mismatch → 401, store nothing. (Raw-body access must be configured correctly in the Next.js route — parsed-then-re-serialized JSON will fail verification.)
   - Idempotency + fast ACK + BullMQ processing, identical pattern to Telegram: `WebhookEvent` keyed by platform message ID (`mid` / WhatsApp message `id`), 200 within ~2s, heavy work in the `inbound-message` queue.

3. **Facebook Messenger adapter** (`src/modules/facebook/`).
   - Config (Integrations → Facebook card, ADMIN): Page ID, Page Access Token (encrypted, write-only), app secret reference, verify token (generated), connect/disconnect, status via a test `GET /me` call with the Page token.
   - `facebook.adapter.ts`: normalize inbound (sender PSID → `externalUserId`, recipient Page ID, message text/attachments, postbacks treated per doc 07 — postback payloads mapped to defined intents or as their title text into the pipeline), `sendMessage(psid, text)` via the Send API, typing indicator (`sender_action: typing_on`) while AI generates, message splitting for Messenger length limits.
   - Contact identity: FACEBOOK channel, externalId = PSID (note in code/docs: PSIDs are Page-scoped — the same person on a different Page is a different identity; no cross-Page merging).
   - Echo messages (the Page's own sends echoed back by the webhook) and delivery/read receipts: store receipts as events/metadata, **never** treat echoes as inbound customer messages (infinite-loop guard — the same class of bug as answering your own AI messages).
   - Admin UI status: connected Page name (from the Graph API, not typed input), webhook subscribed state.

4. **WhatsApp Cloud API adapter** (`src/modules/whatsapp/`).
   - Config (Integrations → WhatsApp card, ADMIN): `phone_number_id`, `whatsapp_business_account_id`, access token (encrypted, write-only; document System User permanent token as the production recommendation in the runbook), verify token, connected number display (from the API), status check.
   - `whatsapp.adapter.ts`: normalize inbound (`from` = wa_id phone number → `externalUserId`, profile name from `contacts[]`, text/body, media metadata — media download via the Graph media endpoint is OPTIONAL in this phase: if deferred, store media ID + type and note it in DECISIONS.md; interactive replies (button/list) normalized to their title text per doc 07), `sendMessage(waId, text)` via `POST /{phone_number_id}/messages`.
   - **24-hour customer service window (hard platform rule):** track each WhatsApp conversation's window expiry (last customer message + 24h) on the conversation record. Free-form sends allowed only inside the window. Outside the window: free-form send is blocked in the service layer with a clear inbox error ("WhatsApp 24-hour window closed — send a template message"), and the agent UI offers **template sending** instead.
   - **Template messages:** admin can register template definitions (name, language, category — templates themselves are created/approved in Meta's console; the platform stores the approved name/language + parameter mapping), and agents can send an approved template from the inbox to reopen a conversation. Template sends are stored as OUTBOUND messages with template metadata. At minimum support text templates with up to the doc 07 parameter count; utility/marketing category is recorded (marketing templates follow Meta consent rules — flag in UI).
   - Status webhooks (`sent/delivered/read/failed`): update the outbound Message status; failures (e.g. window expired, invalid number) surface in the inbox with Meta's error message.
   - Contact identity: WHATSAPP channel, externalId = wa_id (phone). If the same phone exists as a website/telegram contact, do NOT auto-merge (Phase 2 rule) — the agent may merge manually.

5. **AI + agent flows on both new channels.**
   - Inbound on Messenger/WhatsApp → same queue → same pipeline → AI reply out via the channel adapter (with typing indicators where supported).
   - Agent inbox replies route via each adapter's `sendOutbound`; failures (token expired, window closed, user blocked) produce FAILED message states with readable errors in the inbox.
   - Handover behaviour identical to other channels (mode HUMAN stops AI; the WhatsApp window keeps ticking — the inbox must show window time remaining on WhatsApp conversations so agents are not surprised).

6. **All-channel regression pass.**
   - Execute a single regression checklist across **Telegram, Website, Messenger, WhatsApp**: inbound → inbox → AI reply → agent reply → takeover → lead creation → admin notification, per channel, using the matrix in Testing Steps. Fix channel-specific divergences in the adapters, not in the shared pipeline.
   - Update `docs`-level runbooks: `scripts/meta-app-setup.md` finalized with the real steps taken; DECISIONS.md updated (media handling, template scope, any Meta quirks).

## Deliverables

- Messenger adapter + config UI + verified webhook; WhatsApp adapter + config UI + verified webhook + window tracking + template sending.
- Meta app setup runbook.
- Completed four-channel regression matrix.

## Acceptance Criteria

- [ ] Messenger: a message from a real Facebook account to the Page appears in the inbox (FACEBOOK contact, PSID identity), AI replies on Messenger, agent reply from inbox is received in Messenger.
- [ ] Messenger: webhook POST with an invalid `X-Hub-Signature-256` returns 401 and stores nothing; the verification GET handshake succeeds only with the correct verify token.
- [ ] Messenger: the Page's own outbound echoes do not create inbound messages or AI reply loops.
- [ ] WhatsApp: a message from a real phone to the business number appears in the inbox (WHATSAPP contact, wa_id identity, profile name shown), AI replies on WhatsApp, agent reply from inbox is received on WhatsApp.
- [ ] WhatsApp: with the window artificially expired (test by back-dating the last-customer-message timestamp), a free-form agent send is blocked with the window-closed explanation, and sending an approved template succeeds and reopens the conversation (customer reply then allows free-form again).
- [ ] WhatsApp: outbound message status progresses sent → delivered → read in the inbox from status webhooks.
- [ ] Duplicate Meta webhook deliveries (Meta retries) create no duplicate messages on either channel.
- [ ] A qualification chat on EACH of Messenger and WhatsApp creates a correctly categorized Lead + admin notification.
- [ ] Four-channel regression matrix: every row passes on all four channels (or a failure is documented with a channel-platform reason, e.g. a Meta development-mode restriction, and a fix path).
- [ ] No Meta token appears in client code, API GET responses, logs, or git.

## Testing Steps

**Manual regression matrix (run per channel: Telegram / Website / Messenger / WhatsApp):**
1. New customer first message → contact + conversation created correctly.
2. AI answers a knowledge question correctly (grounded, no invented price).
3. Qualification flow → lead with correct category/status.
4. Agent takeover → AI silent → agent replies arrive → hand back → AI resumes.
5. Human-request phrase → handover + admin notification.
6. Long message + attachment message → stored/rendered sanely.

**Edge cases:**
- Meta sends a batched webhook (multiple entries/changes in one POST) → all events processed once each.
- Access token invalidated (regenerate in Meta console) → sends fail with clear inbox errors; updating the token in admin restores flow without restart.
- WhatsApp message from an unsupported type (sticker/location) → stored with type metadata, AI responds gracefully (per doc 07 handling), no crash.
- Messenger user who previously blocked the Page unblocks and messages → normal processing resumes.
- Clock/window test: verify the window countdown shown in the inbox matches last-inbound + 24h.

## Common Pitfalls

- Verifying the Meta signature against re-serialized JSON instead of the **raw request body** — always fails or, worse, gets "fixed" by removing verification. Neither is acceptable.
- Treating Messenger echo events as customer messages → the bot replies to itself forever.
- Ignoring the WhatsApp 24-hour window until Meta rejects sends in production — the window is modelled in the DB and enforced in the service layer.
- Assuming a WhatsApp template is usable before Meta approves it — status must come from Meta, and unapproved templates must not be sendable.
- Using a temporary (24h) WhatsApp token in what is presented as production config — the runbook must call for a System User permanent token.
- Hardcoding the test phone number/Page into code — all channel config is per-business DB config.

## Definition of Done / Report Back

Stop after this phase. Report: (1) connected Page name + WhatsApp number (no tokens), (2) the full regression matrix results per channel per row, (3) template sending: which template was used and its approval state, (4) each Acceptance Criterion pass/fail, (5) deviations from doc 07, Meta development-mode limitations encountered, and DECISIONS.md entries. Do not start Phase 7.
