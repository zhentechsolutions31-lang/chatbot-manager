# 07 — Channel Integrations

**Project:** Unified Multi-Channel AI Business Chatbot Platform
**Channels:** Telegram · Facebook Messenger · WhatsApp Business Cloud API · Website Widget
**Companion docs:** `06-API-SPEC.md` (endpoints), `04-DATABASE-SCHEMA.md` (models),
`05-AI-ENGINE.md` (reply generation)

Every channel — no matter how different its platform API is — runs through **one shared
pipeline** and speaks **one normalized message format**. Channel code is allowed to know
about its platform; everything downstream of normalization (contacts, conversations, AI,
inbox, leads) is channel-agnostic.

---

## 1. The Shared Pipeline

```
 ┌────────────┐   ┌──────────────┐   ┌───────────────┐   ┌────────────────┐
 │  Platform  │──▶│  Webhook     │──▶│  Verify       │──▶│  WebhookEvent  │
 │  (Telegram │   │  route       │   │  signature /  │   │  log (raw)     │
 │  Meta,     │   │  POST 200 OK │   │  secret       │   │                │
 │  widget)   │   └──────────────┘   └───────────────┘   └───────┬────────┘
 └────────────┘          ▲                                      │ enqueue
                         │                                      ▼
 ┌────────────┐   ┌──────┴───────┐   ┌───────────────┐   ┌────────────────┐
 │  Platform  │◀──│  Channel     │◀──│  AI engine /  │◀──│  BullMQ worker │
 │  Send API  │   │  adapter     │   │  human agent  │   │  normalize →   │
 └────────────┘   │  .sendText() │   │  (inbox)      │   │  upsert → save │
                  └──────────────┘   └───────────────┘   └────────────────┘
```

### 1.1 Step by step

| # | Step | Where | Notes |
|---|---|---|---|
| 1 | Platform POSTs the event to `/api/webhooks/<channel>` | Route handler | Handler does the minimum work possible |
| 2 | **Verify** signature / secret token against stored config | Route handler | Failure → `401`, logged as `REJECTED`, stop |
| 3 | **Log** raw body + headers to `WebhookEvent` | Route handler | Before any business logic — this row is the debugging source of truth |
| 4 | Return `200` immediately, enqueue `process-webhook` job | Route handler → BullMQ | Platforms retry on slow/non-200 responses; never process inline |
| 5 | **Normalize** the platform payload into the internal message format (§1.2) | Worker | One parser per channel, shared output type |
| 6 | **Dedupe** on `(businessId, channel, externalMessageId)` | Worker | Unique index; duplicates end here |
| 7 | **Upsert contact + identity** from the sender's platform id | Worker | `ContactIdentity` keyed by `(channel, externalId)` |
| 8 | **Find or create the open conversation** for that contact + channel | Worker | New inbound message reopens a `RESOLVED` conversation |
| 9 | **Save the message**, update conversation preview / unread count | Worker | Publish to inbox (SSE/websocket to dashboard) |
| 10 | **Decide reply path**: `mode = AI` → AI engine; `mode = HUMAN` → notify agents | Worker | Takeover state is read fresh from DB every time |
| 11 | **Send the reply** through the channel adapter; store outbound message with the platform's returned message id + delivery status | Worker / inbox action | Send failures retry via BullMQ with backoff |
| 12 | **Delivery receipts** (WhatsApp/Messenger statuses) update `Message.deliveryStatus` | Webhook → worker | Matched by platform message id |

### 1.2 The normalized message format

All channels produce and consume this exact shape. Nothing downstream ever sees a raw
Telegram `Update` or a Meta `entry` object.

```ts
// modules/messaging/normalized.ts
export interface NormalizedInboundMessage {
  businessId: string;
  channel: 'TELEGRAM' | 'FACEBOOK' | 'WHATSAPP' | 'WEBSITE';
  externalMessageId: string;        // platform message id — dedupe key
  externalConversationId: string;   // chat id / PSID thread / wa_id / widget conversationId
  sender: {
    externalId: string;             // Telegram user id, PSID, wa_id, visitor contact id
    name?: string;                  // profile name if the platform provides it
    username?: string;              // Telegram @username, etc.
    phone?: string;                 // WhatsApp provides wa_id = phone
  };
  type: 'TEXT' | 'IMAGE' | 'AUDIO' | 'VIDEO' | 'DOCUMENT' | 'LOCATION' | 'STICKER' | 'UNKNOWN';
  body?: string;                    // text body or media caption
  media?: {
    platformMediaId?: string;       // Telegram file_id, Meta attachment id…
    url?: string;                   // if the platform gives a direct URL
    mimeType?: string;
    fileName?: string;
  };
  location?: { latitude: number; longitude: number };
  replyToExternalId?: string;       // quoted/replied-to message, if any
  timestamp: string;                // ISO 8601 — platform send time
  raw: unknown;                     // original payload fragment, kept for debugging
}
```

Outbound is the mirror image — the conversation layer hands the adapter:

```ts
export interface OutboundMessage {
  businessId: string;
  channel: ChannelType;
  externalConversationId: string;   // where to send (from the conversation record)
  type: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'TEMPLATE';
  body?: string;
  mediaUrl?: string;
  caption?: string;
  template?: {                      // WhatsApp / Messenger template sends
    name: string;
    language: string;
    components?: unknown[];
  };
}
```

### 1.3 The ChannelAdapter interface

One adapter per channel in `modules/<channel>/adapter.ts`. The conversation service and
the AI engine depend **only** on this interface — adding a channel never touches them.

```ts
// modules/messaging/channel-adapter.ts
export interface SendResult {
  externalMessageId: string;        // id returned by the platform
  status: 'SENT' | 'FAILED';
  error?: string;                   // platform error, stored on the Message row
}

export interface ChannelAdapter {
  readonly channel: ChannelType;

  /** Verify an incoming webhook request. Must use the RAW body for HMAC checks. */
  verifySignature(req: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer;
    config: ChannelConfig;          // decrypted credentials/config for this business
  }): boolean;

  /** Convert one raw platform event into 0..n normalized messages. */
  parseIncoming(payload: unknown, businessId: string): NormalizedInboundMessage[];

  /** Send a text message. Throws on transport failure; returns FAILED on platform refusal. */
  sendText(msg: OutboundMessage, config: ChannelConfig): Promise<SendResult>;

  /** Optional: images/documents. Channels without it fall back to a text link. */
  sendMedia?(msg: OutboundMessage, config: ChannelConfig): Promise<SendResult>;

  /** Optional: WhatsApp templates / Messenger message tags. */
  sendTemplate?(msg: OutboundMessage, config: ChannelConfig): Promise<SendResult>;

  /** Validate stored credentials (used by the /test endpoints). */
  testConnection(config: ChannelConfig): Promise<{ ok: boolean; detail?: string }>;
}
```

Design rules:

- Adapters are **stateless**; credentials are passed in per call from the (decrypted)
  `ChannelConfiguration` row, so one process serves every business/tenant.
- `parseIncoming` never throws on unknown event types — it returns `[]` and the event is
  still in `WebhookEvent` for inspection.
- The website widget has an adapter too (`sendText` publishes to the visitor's SSE
  stream / makes the message available to polling), so the inbox and AI treat it exactly
  like a platform channel.

### 1.4 Queues (BullMQ / Redis)

| Queue | Jobs | Retry policy |
|---|---|---|
| `process-webhook` | normalize → upsert → save → route reply | 5 attempts, exponential backoff 2s→60s |
| `send-message` | adapter sends (AI replies, agent replies, retries of FAILED) | 4 attempts, backoff 5s→120s; then mark `FAILED` + notify |
| `index-document` | knowledge chunking/embedding | 3 attempts |
| `notifications` | admin notifications (incl. Telegram admin chat) | 3 attempts |

Workers run in the same Next.js deployment as a separate process (`worker.ts`) so webhook
routes stay fast and AI latency never blocks a platform acknowledgement.

---

## 2. Telegram

**Library:** Telegraf (used for the API client + types; the webhook route itself is a
Next.js route handler that feeds updates into the shared pipeline — Telegraf's own
webhook middleware is not used, so all channels share one code path).

### 2.1 BotFather setup

1. Message **@BotFather** → `/newbot` → choose a display name and a username ending in
   `bot` (e.g. `TahaStudioBot`).
2. Copy the **bot token** (`123456789:AAE…`). This is a full-access credential — treat it
   like a password; it only ever lives in the encrypted `ChannelConfiguration` row and
   server-side env, never in client code or git.
3. Optional but recommended in BotFather:
   - `/setdescription`, `/setabouttext`, `/setuserpic` — branding shown before the chat.
   - `/setcommands` — e.g. `start`, `services`, `human` (talk to a person).
   - Disable **Group Privacy** only if the bot must read group messages (not needed v1).
4. In the platform dashboard: **Integrations → Telegram → Connect**, paste the token.
   The server validates it (`getMe`), generates a random **webhook secret token**, and
   registers the webhook automatically (§2.2).

### 2.2 Webhook registration

The connect flow calls:

```
POST https://api.telegram.org/bot<TOKEN>/setWebhook
{
  "url": "https://chat.example.com/api/webhooks/telegram",
  "secret_token": "<random 64-char secret>",
  "allowed_updates": ["message", "edited_message", "callback_query"],
  "drop_pending_updates": true
}
```

- `secret_token` is Telegram's verification mechanism: Telegram sends it back on every
  update in the header `X-Telegram-Bot-Api-Secret-Token`. The route compares it
  (constant-time) with the stored value. There is no HMAC for Telegram — the secret
  token + HTTPS is the authenticity check.
- One webhook URL serves **all businesses**: the route identifies the business from the
  secret token (each business's connect generates its own). A bot token belongs to
  exactly one business in the platform.
- Re-running connect re-calls `setWebhook` (safe/idempotent). Disconnect calls
  `deleteWebhook`.
- Local development: Telegram requires a public HTTPS URL — use a tunnel (e.g.
  `ngrok http 3000`) and re-connect with the tunnel URL, or use long-polling in a dev
  script (never in production).

### 2.3 Identity & conversation mapping

| Telegram concept | Platform field |
|---|---|
| Sender | `message.from.id` → `ContactIdentity.externalId` |
| Conversation | `message.chat.id` → `externalConversationId` (for private chats, `chat.id == from.id`) |
| Message id | `message.message_id` — **only unique per chat**, so the dedupe key is `telegram:<chatId>:<messageId>` |
| Display name | `from.first_name + last_name`; `from.username` stored as identity username |
| Text | `message.text`; captions in `message.caption` |
| Media | `photo[]` (take the largest size), `document`, `voice`, `video` → `file_id`; download via `getFile` when needed |
| `/start` payload | `message.text === "/start <payload>"` — deep-link payload can carry a campaign/source tag, stored on the contact |

### 2.4 Sending

- `sendMessage` with `chat_id = externalConversationId`. Default `parse_mode` is plain
  text (AI output is not trusted Markdown — Telegram rejects malformed entities and the
  whole send fails; if formatting is wanted, escape for `MarkdownV2` first).
- Long messages: Telegram caps at **4096 characters** — the adapter splits longer AI
  replies into sequential chunks.
- No messaging window or template concept on Telegram: the bot may message a user who
  has started the bot at any time (users can block the bot → API error 403, handled as a
  permanent send failure, conversation flagged).

### 2.5 Admin notification chat

Optionally, an admin's personal Telegram chat id is stored in settings. New-lead and
takeover notifications are sent there by the **same bot** (`sendMessage` to the admin
chat id) via the `notifications` queue. Setup: admin starts the bot, sends `/adminlink`,
and the bot replies with the chat id to paste into settings. Notifications never include
credentials or full customer message history — just a summary + dashboard link.

### 2.6 Telegram testing checklist

- [ ] `getMe` via the dashboard **Test** button returns the correct bot username.
- [ ] `getWebhookInfo` shows our URL, the secret set, and `pending_update_count` near 0.
- [ ] Send a message to the bot → `WebhookEvent` row created, signature `valid`.
- [ ] Message appears in the unified inbox within ~2 s; contact created with Telegram id.
- [ ] AI replies in the same chat; reply stored with Telegram's message id.
- [ ] Send the same update twice (replay from `WebhookEvent`) → no duplicate message.
- [ ] Photo + document messages arrive with media placeholders and download correctly.
- [ ] `/human` (or takeover keyword) pauses AI; agent reply from inbox reaches Telegram.
- [ ] Wrong secret token in a manual POST → `401`, nothing processed.
- [ ] Admin chat receives a new-lead notification.

---

## 3. Facebook Messenger

### 3.1 Meta app & Page setup

1. Create an app at **developers.facebook.com** → type **Business** → add the
   **Messenger** product.
2. Connect the business's **Facebook Page** (the platform never uses personal profiles).
3. In Messenger settings, generate a **Page Access Token** for the Page (requires the
   Page admin to log in and grant the app access).
4. Subscribe the Page to the app: `POST /{page-id}/subscribed_apps` with
   `subscribed_fields=messages,messaging_postbacks,message_deliveries,message_reads`
   (the connect endpoint does this automatically).
5. Set the webhook (app level): callback URL `https://<domain>/api/webhooks/facebook`,
   verify token = the platform's `META_WEBHOOK_VERIFY_TOKEN`, subscribe the same fields.
6. In the platform dashboard: **Integrations → Facebook → Connect**, paste Page ID +
   Page Access Token. Stored encrypted.

### 3.2 Permissions & app review

| Permission / feature | Why | Review needed |
|---|---|---|
| `pages_messaging` | Send/receive Page messages | **Yes** — Advanced Access via App Review |
| `pages_manage_metadata` | Subscribe the Page to webhooks | Yes |
| `pages_read_engagement` | Page info, token validation | Standard for Page admins |
| `pages_show_list` | Page picker in OAuth flows | If using Login-based connect |

App Review realities to plan around:

- Until review passes, the app works in **Development mode**: only users with a role in
  the app (admins/developers/testers) can message the Page and be answered. This is the
  #1 cause of "it works for me but not for customers".
- Review requires: a working demo (screencast of a full conversation), a privacy policy
  URL, a clear explanation of how `pages_messaging` is used, and a Page the reviewer can
  test with.
- Re-review is needed if requested permissions/use-cases change. Budget days, not hours,
  for the first approval.
- **Business verification** of the owning Meta Business account may be required for
  Advanced Access.

### 3.3 Access tokens

| Token | Used for | Lifetime / handling |
|---|---|---|
| Page Access Token | Send API, Page subscription | Derive from a long-lived user token → effectively non-expiring while the admin's access lasts; store encrypted; a `190` error (expired/invalidated, e.g. admin changed password) flips the channel to `ERROR` and notifies admins |
| App Secret | Signature verification only | Server env/config; never sent anywhere |
| Verify Token | Webhook handshake | Random string we choose; shared with Meta app config |

### 3.4 Webhook verification (GET) & signatures (POST)

- **GET handshake:** Meta sends `hub.mode`, `hub.verify_token`, `hub.challenge`; if the
  token matches, return the challenge verbatim as `text/plain` with `200`.
- **POST signature:** header `X-Hub-Signature-256: sha256=<hex>` =
  HMAC-SHA256(**raw request body**, app secret). The Next.js route must read the raw body
  (`request.text()` / raw stream) **before** any JSON parsing — re-serialized JSON will
  not match the signature. Constant-time comparison.

### 3.5 Receiving & the Send API

- Events arrive as `entry[].messaging[]`. Sender = `sender.id` (**PSID** — Page-Scoped
  ID: the same person has a different PSID per Page, so it is stored as an identity for
  this business's Page only). Recipient = the Page id.
- `message.is_echo === true` means the Page itself sent it (e.g. from the Meta inbox) —
  store as outbound/agent message, never feed to the AI.
- Message id: `message.mid` (globally unique — direct dedupe key).
- Postbacks (`postback.payload`) are normalized to TEXT messages with the payload as a
  machine-readable body prefix so AI/intent rules can react (e.g. `GET_STARTED`).
- **Send API:** `POST /me/messages?access_token=<PAGE_TOKEN>` with
  `{ recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } }`.
  Text cap: 2000 characters — adapter chunks longer replies.

### 3.6 The 24-hour messaging window

Meta policy: after a customer's last message, the business has **24 hours** to reply
freely (`messaging_type: RESPONSE`). Outside the window:

- Only **message tags** for narrow allowed cases (e.g. `ACCOUNT_UPDATE`,
  `CONFIRMED_EVENT_UPDATE`, `HUMAN_AGENT`) or paid sponsored messages may be used.
- The `HUMAN_AGENT` tag extends the window to 7 days **for a human agent's reply** —
  it must never be used for automated/AI messages.
- Platform behaviour: the inbox checks `lastInboundAt` before an agent send; if the
  window is closed, the UI warns and the API returns `422` (per `06-API-SPEC.md` §5)
  instead of letting the send fail silently at Meta.
- Policy violations (spammy re-engagement) risk Page quality restrictions — the AI
  never initiates out-of-window messages on Messenger.

### 3.7 Facebook testing checklist

- [ ] Webhook GET handshake passes in the Meta app dashboard (challenge returned).
- [ ] Test event from Meta's webhook tester creates a `WebhookEvent` row, valid signature.
- [ ] A tampered body with the original signature → `401`.
- [ ] Message the Page as an app-role user → appears in inbox; AI replies.
- [ ] Message the Page as a non-role user → (expected: nothing, until App Review passes).
- [ ] Echo events (reply from Meta Business Suite inbox) show as agent messages, no AI double-reply.
- [ ] Postback from the Get Started button creates a conversation and triggers the welcome flow.
- [ ] Read/delivery receipts update message statuses.
- [ ] Token invalidated (regenerate in Meta) → channel flips to `ERROR`, admin notified.
- [ ] 24 h window: an aged test conversation shows the window warning in the inbox.

---

## 4. WhatsApp Business Cloud API

### 4.1 Meta app + WABA setup

1. In the same Meta app (or a dedicated one), add the **WhatsApp** product.
2. Create/select a **WhatsApp Business Account (WABA)** under the business's Meta
   Business Manager account (business verification may be required for higher limits).
3. Add a **phone number**: use Meta's test number for development; for production,
   register a real number (it must not be active on the regular WhatsApp app; a number
   can be migrated, which disconnects it from the app).
4. Note the three IDs: **WABA ID**, **Phone Number ID** (not the number itself), and the
   number in international format for display.
5. Create a **permanent access token**: Meta Business Settings → Users → **System Users**
   → add an admin system user → assign assets (the app + WABA) → generate token with
   `whatsapp_business_messaging` and `whatsapp_business_management` permissions.
   User tokens expire (~60 days); system-user tokens are the production choice.
6. Set the webhook (app's WhatsApp configuration): callback
   `https://<domain>/api/webhooks/whatsapp`, same verify token as Messenger, subscribe
   to the `messages` field on the WABA.
7. Dashboard: **Integrations → WhatsApp → Connect** with WABA ID, Phone Number ID,
   permanent token. Stored encrypted; validated with `GET /{phone-number-id}`.

### 4.2 Webhook verification & signatures

Identical to Messenger: GET handshake with the shared verify token; POST verified with
`X-Hub-Signature-256` (HMAC-SHA256 of the raw body with the app secret). One Meta app
secret covers both channels.

### 4.3 Receiving messages

Payload path: `entry[].changes[].value` with `metadata.phone_number_id` (routes the
event to the right business/number), `contacts[]` (profile name + `wa_id`), and
`messages[]`:

| WhatsApp field | Normalized field |
|---|---|
| `messages[].id` (`wamid.…`) | `externalMessageId` (dedupe key) |
| `messages[].from` | sender `externalId` = `wa_id` (phone in intl format, no `+`) |
| `messages[].type` = `text` | `TEXT`, `text.body` |
| `image` / `video` / `audio` / `document` / `sticker` | media types; media downloaded via `GET /{media_id}` with the token, stored, URL saved |
| `location` | `LOCATION` with lat/long |
| `button` / `interactive` | normalized to TEXT (button title / reply id) so intents can react |
| `messages[].context.id` | `replyToExternalId` (quoted message) |
| `statuses[]` | delivery updates: `sent` / `delivered` / `read` / `failed` (+ error) matched by `id` to outbound messages |

Media URLs from Meta are short-lived and require the access token to download — the
worker downloads and persists media at ingest time, never lazily at display time.

### 4.4 Sending, the 24-hour window, and templates

- **Customer service window:** free-form messages (text, media, interactive) may only be
  sent within **24 hours of the customer's last message**. The adapter checks the
  conversation's `lastInboundAt`; an AI or agent free-form send outside the window is
  refused locally with a clear error (`422` in the API) before calling Meta.
- **Template messages** are the only way to start or re-open a conversation outside the
  window (notifications, follow-ups, marketing). Templates:
  - Are pre-approved by Meta per language before use; categories: **Utility**
    (order updates, reminders — tied to an existing relationship/transaction) and
    **Marketing** (promotions, offers — strictest rules, requires opt-in).
  - Support header/body/footer, buttons, and `{{1}}` style body parameters.
  - Are managed in Meta's WhatsApp Manager; the platform stores template name/language
    metadata for the send API and never edits templates via API in v1.
  - A template send uses `type: "template"` with `template.name`, `language.code`, and
    `components` — exposed through the adapter's `sendTemplate`.
- **Pricing:** Meta charges per conversation category (utility / marketing /
  authentication / service). Replies inside a customer-initiated service conversation
  are the cheapest path; template-initiated marketing conversations cost the most.
  Rates vary by country — the platform does not hardcode prices anywhere.
- **Consent / opt-in:** businesses must have the customer's opt-in before sending
  template (especially marketing) messages, and must honour opt-outs immediately
  (`STOP` keyword handling: flag the contact `whatsappOptOut = true`, block future
  template sends). The AI never initiates template sends in v1 — templates are an
  agent/admin action only.
- **Limits & quality:** new numbers start with messaging limits (e.g. 250–1,000 unique
  users/24 h) that rise with good quality rating. Blocks/reports lower the quality
  rating and can restrict the number. The dashboard surfaces the phone number's quality
  rating from the test endpoint so problems are visible early.

### 4.5 WhatsApp testing checklist

- [ ] Test number: send "hi" from a personal phone → `WebhookEvent` + inbox conversation.
- [ ] Webhook signature failure test → `401`.
- [ ] AI reply arrives on the phone; `statuses` callbacks move it SENT → DELIVERED → READ.
- [ ] Image/voice/document inbound messages download and display in the inbox.
- [ ] Reply after simulating an expired window (backdate `lastInboundAt`) → local `422`, no Meta call.
- [ ] Approved utility template sends successfully outside the window.
- [ ] Unapproved/misspelled template name → error stored on the message, admin notified.
- [ ] `STOP` from the customer sets opt-out; a later template send is blocked locally.
- [ ] Permanent token survives (system user); channel test shows quality rating + limits.
- [ ] Duplicate delivery of the same `wamid` → single message in the thread.

---

## 5. Website Chat Widget

### 5.1 Embed design

One script tag on any page of the customer's website:

```html
<script src="https://chat.example.com/widget.js"
        data-business-id="clxbiz1"
        data-widget-key="wk_pub_9f2…"
        async></script>
```

- `public/widget.js` is a small, dependency-free loader (target < 30 KB gzipped). It
  creates an **iframe** pointing at `https://chat.example.com/widget/<businessId>` and a
  floating launcher button. The chat UI runs inside the iframe, so host-site CSS/JS can
  never break it (and it can never break the host site).
- Communication loader ↔ iframe uses `postMessage` with strict origin checks on both
  sides.
- **What the embed exposes:** `data-business-id` (public identifier) and
  `data-widget-key` (a *publishable* key, like Stripe's `pk_…`). **No private API key,
  channel token, or secret of any kind is ever in the snippet, the JS, or the page.**
  The key alone grants nothing beyond creating a visitor session for that one business,
  and only from allowlisted domains (§5.2).

### 5.2 Domain allowlist security

The publishable key is only half the check — the real gate is the domain:

1. Every widget API request's `Origin`/`Referer` host is compared to the business's
   `allowedDomains` (configured in Integrations → Website). Mismatch → `403`, no CORS
   headers, generic error (the widget shows "chat unavailable on this site").
2. CORS is answered **only** for allowlisted origins, per business.
3. Copying the snippet to another website therefore does nothing: the key is useless
   off-allowlist. Key rotation (§06) instantly cuts off a leaked/abused snippet.
4. The widget API cannot read anything except the visitor's own conversation — there is
   no endpoint that lists contacts, leads, or other conversations, with any key.

### 5.3 Session model (visitor token)

- First load: widget calls `POST /api/widget/session` → server creates an anonymous
  `Contact` (channel `WEBSITE`) + an open conversation, and returns a signed
  **visitor token** (JWT: `businessId`, `contactId`, `conversationId`; 30 days).
- The widget stores the token in `localStorage` on the host domain (inside the iframe's
  origin), so returning visitors resume the same conversation with full history.
- Every widget API call carries `X-Visitor-Token`; the server derives contact/conversation
  **from the token only** — request bodies can never name another conversation.
- Token expired/tampered → session endpoint issues a fresh conversation; the old one
  stays in the inbox untouched.
- Optional identity upgrade: when the visitor submits the lead form or gives an
  email/phone in chat, those fields are written onto the same contact — the website
  identity is then a normal `ContactIdentity` row, and a human can manually merge it
  with the same person's WhatsApp contact in the dashboard (never automatic).

### 5.4 Widget behaviour & theming

Configured per business (stored in the website channel config, returned by the session
endpoint so the widget renders correctly before any message is sent):

| Setting | Effect |
|---|---|
| `primaryColor` | Launcher button, header, visitor bubbles, links |
| `position` | `bottom-right` (default) or `bottom-left` |
| `buttonLabel` / icon | Launcher text/icon |
| `welcomeMessage` | First message shown (stored as a SYSTEM/AI message in the thread) |
| `leadFormEnabled` + fields | When the form appears (on open, after N messages, or AI-offered) |
| `offlineMessage` | Shown when AI is disabled and no agent is online |

Other behaviour: typing indicators and AI/HUMAN mode changes arrive over SSE
(`06-API-SPEC.md` §14), unread badge on the launcher when a reply arrives while closed,
full keyboard/screen-reader basics (labelled button, focus trap in the open panel), and
mobile layout = full-screen sheet under 480 px width.

### 5.5 Lead capture in the widget

Two paths, one destination (a `Lead` row + enriched contact):

1. **Form** — configured fields (name, email, phone, project type, description) →
   `POST /api/widget/lead`.
2. **Conversational** — the AI collects the qualification answers in chat (per the
   business-profile question sets) and creates the lead itself with `source: AI`.
   The form is offered as a shortcut, never as a wall in front of chatting.

### 5.6 Website widget testing checklist

- [ ] Snippet on an allowlisted domain loads the widget; same snippet on another domain → unavailable.
- [ ] First visit creates a session; refresh resumes the same conversation + history.
- [ ] Message sent → appears in the admin inbox as channel `WEBSITE` within ~2 s.
- [ ] AI reply streams in via SSE; with SSE blocked (proxy simulation), polling fallback delivers it.
- [ ] Agent takeover in the inbox: widget shows the "agent joined" mode event; AI stops.
- [ ] Lead form submission creates the lead and enriches the contact.
- [ ] Tampered visitor token → new session, no access to the previous conversation.
- [ ] Rate limit: scripted 100 messages/min → `429`s, other visitors unaffected.
- [ ] Widget renders correctly on mobile viewport and doesn't clash with host CSS (iframe isolation).

---

## 6. Common Failure Modes & Debugging

**First move for every problem:** find the event in `WebhookEvent` (filter by provider +
time). It tells you whether the event arrived at all, whether the signature verified,
and the exact raw payload — which separates "platform never sent it" from "we mishandled
it" in one query. The admin UI exposes this as Integrations → (channel) → Recent Events.

### 6.1 Signature mismatch

| Symptom | Likely cause | Fix |
|---|---|---|
| All Meta webhooks `401` after a deploy | Body parsed as JSON then re-serialized before HMAC | Verify against the **raw body bytes**; in Next.js read `request.text()` first, parse after |
| Meta `401` only in production | Wrong app secret (test app vs live app), or a proxy modified the body | Compare the configured secret with the app that owns the webhook; verify behind proxies that the body is untouched |
| Telegram `401` | Secret token rotated (bot re-connected) but Telegram still sends the old one, or vice versa | Re-run connect (re-calls `setWebhook` with the stored secret); check `getWebhookInfo` |
| Intermittent `401` | Trailing whitespace when the secret/token was pasted | Trim on save; the connect flow validates with a live test call |

Design handling: verification is constant-time, happens before parsing, failures are
logged with the reason (never the secret), and a burst of failures raises a
`CHANNEL_ERROR` notification so a broken signature is noticed in minutes, not days.

### 6.2 Token expiry / invalidation

| Channel | How it shows | Design handling |
|---|---|---|
| Facebook | Send API returns error `190`; webhooks keep arriving (they don't use the token) | Channel → `ERROR`, admins notified with "reconnect Facebook" action; inbound keeps flowing so no customer message is lost; sending resumes on reconnect |
| WhatsApp | `190` on sends and media downloads | Same as above; use a **system-user permanent token** to make this rare; test endpoint shows token/number health |
| Telegram | `401 Unauthorized` from the Bot API (token revoked/regenerated in BotFather) | Channel → `ERROR`; reconnect = paste the new token, webhook is re-registered automatically |

Rule: **inbound and outbound fail independently.** A dead send token must never stop
webhook ingestion, and a webhook problem must never delete stored credentials.

### 6.3 Duplicate deliveries

Platforms guarantee **at-least-once** delivery — duplicates are normal, especially when
our `200` was slow or the platform had a hiccup.

- Every inbound message carries a platform id; the unique index on
  `(businessId, channel, externalMessageId)` makes the second insert a no-op (Telegram's
  composite `chatId:messageId` key per §2.3).
- `WebhookEvent` may legitimately contain the same event twice — processing is what is
  deduplicated, not logging. Job processing is written to be idempotent end-to-end
  (upserts, unique constraints), so a re-run of the same job is always safe.
- Outbound duplicates are prevented by the `Idempotency-Key` / widget `clientMessageId`
  (§06) and by the send worker checking `deliveryStatus` before re-sending.

### 6.4 Out-of-order messages

Burst sends and platform retries can deliver messages out of order (message 3 before 2).

- Threads are always rendered by **platform timestamp, then insertion order** — never by
  insertion order alone.
- The AI engine builds its context window sorted the same way, and a short debounce
  (default 1.5 s) in the `process-webhook` worker coalesces rapid-fire customer messages
  into one AI turn, so the assistant answers the whole burst once instead of racing
  itself with three partial replies.
- Delivery receipts (`statuses`) are applied monotonically — a late `sent` receipt never
  downgrades a message already marked `read`.

### 6.5 Other frequent issues

| Issue | Cause | Handling |
|---|---|---|
| Webhook `404`/`405` from Meta's verifier | Webhook URL points at a page route, or the GET handler is missing | The webhook path must implement **both** GET (handshake) and POST |
| Telegram webhook silently dead | URL changed (new domain/tunnel) without re-calling `setWebhook`; or certificate error on the domain | `getWebhookInfo` shows `last_error_message` — surface it in the dashboard test result; re-run connect after any URL change |
| WhatsApp messages arrive but names/photos missing | Profile data is best-effort in the payload | Normal — contact name falls back to the phone number until the customer shares a name |
| Messenger works for staff, not customers | App still in Development mode / App Review not passed | Expected Meta behaviour (§3.2) — complete App Review; there is no code fix |
| WhatsApp template rejected at send | Template name/language mismatch or not approved | Store Meta's error on the message, notify admins; templates are managed in WhatsApp Manager |
| AI replies twice | Customer message processed by two workers after a retry | Dedupe (§6.3) + the AI turn takes a per-conversation Redis lock before generating |
| AI replies while an agent is typing | Mode changed between queueing and sending | The send worker re-reads `conversation.mode` immediately before sending an AI reply; if it flipped to `HUMAN`, the AI message is dropped and logged |
| Widget loads but sends fail with `403` | Domain not allowlisted, or `www` vs apex mismatch | Add both host variants; the session endpoint's error is logged with the offending origin |
| Clock skew breaks JWT/signature checks | Server time drift | Keep NTP sync on the VPS; verification code allows a small tolerance where the platform supports it |

### 6.6 Debugging playbook (per incident type)

1. **"Customer says no reply"** → find the conversation → is the inbound message there?
   No → check `WebhookEvent` (arrival? signature?) → check the platform's webhook
   health (Meta app dashboard / `getWebhookInfo`). Yes → check `mode` (human takeover?)
   → check the `send-message` job + `Message.deliveryStatus`/`error` for the reply.
2. **"Channel shows ERROR"** → run the channel **Test** endpoint → follow the token
   table in §6.2 → reconnect if the credential is dead.
3. **"Duplicates in the thread"** → compare `externalMessageId`s; if they differ, the
   platform genuinely sent two messages (often one is an echo) — check §3.5/§6.3 rules
   for that channel.
4. **"Widget broken on the site"** → browser console (CORS/origin error?) → allowlist →
   session endpoint response → SSE vs polling fallback state.

---

## 7. Adding a Future Channel (extension contract)

1. Create `modules/<channel>/adapter.ts` implementing `ChannelAdapter` (§1.3).
2. Add the webhook route (verify → log → enqueue → `200`) or, for pull-based channels, a
   poller that produces `WebhookEvent` rows.
3. Add connect/disconnect/test endpoints + a settings card; store credentials encrypted
   in `ChannelConfiguration`.
4. Add the channel to the `ChannelType` enum + inbox filter list.

Nothing in contacts, conversations, AI, leads, or the inbox changes — that is the point
of the normalized pipeline.
