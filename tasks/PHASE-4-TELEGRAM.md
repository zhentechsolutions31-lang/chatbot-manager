# PHASE 4 — TELEGRAM INTEGRATION

**Goal:** The first live channel working end-to-end: a customer messages the business's Telegram bot → the message appears in the unified inbox → the AI replies automatically (Phase 3 pipeline) → an agent can reply from the inbox and the customer receives it on Telegram → qualified chats create leads → the admin gets Telegram notifications for new leads and handover requests.

**Prerequisites:** Phase 3 complete and accepted (AI pipeline callable via `processInboundMessage`, lead extraction working, test console passing). Phase 2 inbox can send agent replies through the outbound adapter interface.

**References:** `docs/07-CHANNEL-INTEGRATIONS.md` (Telegram section: webhook flow, payload mapping, adapter contract), `docs/05-API-SPEC.md` (webhook + channel settings endpoints), `docs/10-SECURITY.md` (webhook verification, token storage).

---

## Tasks

1. **Bot setup documentation + config storage.**
   - Admin UI: Integrations → Telegram card (`src/app/(dashboard)/integrations/page.tsx` section) with: bot token field (write-only, stored encrypted per doc 10), bot username display, webhook status, "Connect / Re-register webhook" and "Disconnect" actions, connection test result.
   - API: `GET/PATCH /api/settings/channels/telegram` (ADMIN only) per doc 05; saving a token triggers webhook registration (Task 3) and a `getMe` verification call — show the bot's real username from Telegram, never a typed-in guess.
   - Store config in `ChannelConfiguration` for the business's TELEGRAM channel; set channel status `CONNECTED` only after `getMe` + webhook registration both succeed.
   - Write the operator steps into `README.md` (BotFather → `/newbot` → token → paste in admin → done). No token in `.env` for the business bot (it is per-business DB config); the developer's own test bot token lives only in the admin UI/DB.

2. **Telegraf setup (server-side, webhook mode only).**
   - `src/modules/telegram/telegram.client.ts`: builds a Telegraf instance per business from stored config (cache instances, rebuild on config change). **No long-polling** — webhooks only, so it works behind the Next.js server model.
   - `telegram.adapter.ts` implementing the shared channel adapter contract from doc 07:
     - `normalizeInbound(rawUpdate) → NormalizedInboundMessage` (from `update.message`: `chat.id`, `from.id`, `from.first_name/last_name/username`, text/caption, attachments metadata for photo/document/voice — store file IDs + type; downloading media is out of scope unless doc 07 requires it, note it in DECISIONS.md if deferred).
     - `sendMessage(externalChatId, text) → externalMessageId` via Bot API, with Markdown/HTML parse-mode safety: default to plain text or escape correctly — a customer or AI message containing `_` or `*` must never cause a Telegram 400 error.
     - `sendTyping(externalChatId)` optional (used while AI generates).
   - Long AI replies: split messages over Telegram's 4096-char limit at paragraph boundaries.

3. **Webhook endpoint.**
   - Route: `POST /api/webhooks/telegram/[businessId]` (exact path per doc 07/05) registered with Telegram via `setWebhook` with a **`secret_token`** (generated per business, stored with the config).
   - Handler: verify the `X-Telegram-Bot-Api-Secret-Token` header against the stored secret → mismatch = 401, no processing. Parse with Zod (tolerant schema: ignore non-message updates — edited messages, callback queries, channel posts — with a 200 response).
   - **Idempotency:** store a `WebhookEvent` keyed by `update_id` (unique) before processing; duplicates return 200 immediately.
   - **Fast ACK:** return 200 within ~2s; do the heavy work (contact/conversation/message save + AI pipeline) in a BullMQ job (`inbound-message` queue) enqueued from the handler. Telegram retries on slow webhooks — slow ACK = duplicate messages.
   - Processing job: `findOrCreateByIdentity(TELEGRAM, from.id)` → find-or-create OPEN conversation for (business, contact, channel, chat id) → save Message (INBOUND/CUSTOMER, externalMessageId = Telegram message_id) → update conversation last-activity + contact last-interaction → if conversation mode is AI → `processInboundMessage(...)` → adapter sends the AI reply → save reply Message (OUTBOUND/AI).
   - Edited/deleted message updates: ignore (log event only).

4. **Agent replies from the inbox.**
   - Wire the Phase 2 `sendOutbound()` boundary for TELEGRAM: agent posts in inbox → adapter `sendMessage` → store returned Telegram message_id on the Message row → delivery failure (bot blocked, chat not found) marks the message `FAILED` with the error in metadata and shows a failure state in the inbox (never silently pretend it sent).
   - System messages in-thread for: conversation assigned, mode changed (visible to agents only — do not send internal events to the customer).

5. **Bot conversation starters.**
   - `/start` command → welcome message (from business config / knowledge default): greeting + what the business does + the service families as a simple list or inline buttons (Services / Talk to support). Buttons, if used, send their label as a normal customer message into the same pipeline (no separate logic path).
   - `/human` command (and the word patterns from doc 08) → handover flag path from Phase 3.
   - Any other `/command` → treat as a normal message to the AI, do not crash.

6. **Admin notifications via Telegram.**
   - `src/modules/notifications/`: `notifyAdmins(businessId, event)` — for `LEAD_CREATED` (qualified), `HANDOVER_REQUESTED`: send a Telegram message to the admin chat ID configured in Settings (admin links their own Telegram by messaging the bot a `/link <code>` flow or by storing their chat ID in settings — implement ONE simple method, document it) AND create an in-app `Notification` row (dashboard bell arrives in Phase 7; the row + Telegram message ship now).
   - Notification content: customer name/username, channel, category, one-line summary, link to the inbox conversation. No customer message bodies beyond a short preview; no secrets.

7. **End-to-end test script.**
   - `scripts/test-telegram-e2e.md` (a runbook) + optional automated checks: webhook secret rejection (curl with wrong secret → 401), duplicate update replay (same payload twice → one Message row), `getMe`/webhook info check (`getWebhookInfo` shows the correct URL and no pending backlog).
   - Manual test matrix executed with a real second Telegram account (see Testing Steps).

## Deliverables

- Telegram channel fully configurable from the admin UI; webhook registered and verified.
- Adapter + webhook route + BullMQ processing; messages flowing both directions.
- Inbox agent replies delivered to Telegram with failure states.
- Admin Telegram notifications for qualified leads + handover requests.
- E2E runbook in `scripts/test-telegram-e2e.md`; README bot-setup section.

## Acceptance Criteria

- [ ] From a fresh bot token pasted into the admin UI: `getMe` verifies, webhook registers, channel status shows CONNECTED with the correct bot username.
- [ ] A message from a real Telegram account appears in the inbox within seconds, under a contact whose Telegram identity (ID + username/name) is correct.
- [ ] The AI auto-replies on Telegram; the reply is also stored in the inbox thread as an AI message; conversation history context works across 3+ turns.
- [ ] A service-qualification chat on Telegram creates/updates a Lead visible in the Leads page with the right category.
- [ ] An agent reply typed in the inbox is received on Telegram; blocking the bot and replying again shows a FAILED state in the inbox with a readable error.
- [ ] Sending the same webhook payload twice (replay via curl) creates exactly one inbound Message.
- [ ] A webhook call with a wrong/missing secret token returns 401 and creates nothing.
- [ ] "I want to talk to a human" on Telegram stops AI replies, flips the conversation per the Phase 3 handover flag, and the admin receives a Telegram notification.
- [ ] A qualified lead triggers an admin Telegram notification containing the category and an inbox link.
- [ ] A 5,000-character AI reply is delivered as multiple Telegram messages, in order, with no 400 errors.

## Testing Steps

**Manual (real accounts):**
1. New customer account: `/start` → services list → ask about Local SEO → answer qualification questions → verify lead + inbox thread + admin notification.
2. Existing customer returns after an hour: same conversation continues (no duplicate conversation/contact).
3. Photo message and voice message: stored with attachment metadata, thread renders a sensible placeholder, AI receives a note that an attachment was sent (per doc 07) and responds gracefully.
4. Agent takeover from inbox mid-conversation, reply, hand back to AI mode, customer sends again → AI resumes.

**Edge cases:**
- Customer blocks the bot mid-conversation, then unblocks and messages again → processing recovers; failed sends were marked, not retried forever.
- Telegram sends a non-message update (callback query from the services buttons) → 200, no crash, no phantom message.
- Webhook flood: 20 rapid messages from one chat → queued, processed in order, no lost or duplicated messages.
- Bot token rotated in BotFather → admin updates token in UI → webhook re-registers → messages flow again.

## Common Pitfalls

- Long-polling examples from Telegraf tutorials — this project is webhook-only; polling breaks the serverless/Next.js model and double-processes.
- Processing the update inside the webhook request → Telegram timeouts and retries → duplicates. Always ACK fast + queue.
- Trusting the webhook URL path alone without the secret-token header check.
- Sending AI text with Telegram Markdown parse mode unescaped → random 400s on `_`/`*` in normal text.
- Creating a new conversation per message instead of keying on (business, channel, chat id).
- Storing the bot token in `.env` or client-visible config — it is encrypted DB config, ADMIN-only API.

## Definition of Done / Report Back

Stop after this phase. Report: (1) bot username + webhook URL registered (no token values), (2) the E2E runbook results — each Acceptance Criterion pass/fail with evidence (inbox screenshots description, lead created, notification received), (3) how admin Telegram notifications were linked, (4) deviations from doc 07 and DECISIONS.md entries, (5) known limitations (e.g. media download deferred) stated explicitly. Do not start Phase 5.
