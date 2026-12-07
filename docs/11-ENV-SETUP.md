# 11 — Environment Setup (Local Development)

> Goal: a developer goes from a fresh clone to a running platform — dashboard, unified inbox, AI replies via local Ollama, and at least one channel (Telegram) working through ngrok — by following this document top to bottom.

---

## 1. Prerequisites

| Tool | Version | Check | Notes |
|---|---|---|---|
| Node.js | 20 LTS or newer | `node -v` | Use nvm/fnm so the version matches production |
| npm | 10+ (bundled with Node) | `npm -v` | pnpm also works; commands below use npm |
| MySQL | 8.0+ | `mysql --version` | Local install, Docker, or a dev VPS — must be reachable via `DATABASE_URL` |
| Redis | 7+ | `redis-cli ping` → `PONG` | Required for BullMQ queues (AI replies, indexing, notifications) |
| Ollama | latest | `ollama --version` | Local AI inference (default provider) |
| Git | any recent | `git --version` | |
| ngrok | latest | `ngrok version` | Exposes local webhooks to Telegram/Meta/WhatsApp during development |

Optional but recommended: Docker Desktop (easiest way to run MySQL + Redis locally), a MySQL GUI (TablePlus / DBeaver / MySQL Workbench), Postman or curl for webhook testing.

### Quick local MySQL + Redis via Docker

```bash
docker run -d --name chatbot-mysql -p 3306:3306 \
  -e MYSQL_ROOT_PASSWORD=rootpass \
  -e MYSQL_DATABASE=ai_chatbot \
  -e MYSQL_USER=chatbot -e MYSQL_PASSWORD=chatbotpass \
  mysql:8

docker run -d --name chatbot-redis -p 6379:6379 redis:7
```

---

## 2. Clone & Install

```bash
git clone <repo-url> ai-chatbot-platform
cd ai-chatbot-platform
npm install
cp .env.example .env        # then fill in the values — see §3
```

---

## 3. `.env.example` — Complete Annotated Reference

Copy this to `.env` for development. **Never commit a filled `.env`.** Production values live only on the server (see doc 12).

```bash
# ============================================================
# APP
# ============================================================
# Public base URL of the app. Locally with ngrok, set this to the ngrok URL
# (webhooks and the widget are built from it). No trailing slash.
NEXT_PUBLIC_APP_URL="http://localhost:3000"
APP_URL="http://localhost:3000"
NODE_ENV="development"

# ============================================================
# DATABASE (MySQL 8 via Prisma)
# ============================================================
# Format: mysql://USER:PASSWORD@HOST:PORT/DATABASE
DATABASE_URL="mysql://chatbot:chatbotpass@localhost:3306/ai_chatbot"

# ============================================================
# REDIS (BullMQ queues: ai-reply, knowledge-index, notifications)
# ============================================================
REDIS_URL="redis://localhost:6379"

# ============================================================
# AUTH (NextAuth / Auth.js)
# ============================================================
# Generate: openssl rand -base64 32   — unique per environment
NEXTAUTH_SECRET="change-me-generate-a-random-secret"
NEXTAUTH_URL="http://localhost:3000"

# ============================================================
# ENCRYPTION (AES-256-GCM for secrets stored via the dashboard,
# e.g. channel tokens. 32 bytes, base64-encoded.)
# Generate: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
# If you lose/change this key, stored secrets become unreadable.
# ============================================================
ENCRYPTION_KEY="change-me-32-byte-base64-key"

# ============================================================
# AI — OLLAMA (DEFAULT PROVIDER, local / private)
# Ollama must NOT be publicly exposed. Localhost is correct.
# ============================================================
OLLAMA_BASE_URL="http://localhost:11434"
OLLAMA_MODEL="qwen3:4b"
# Embedding model used for the knowledge base (RAG)
OLLAMA_EMBEDDING_MODEL="nomic-embed-text"

# ============================================================
# AI — CLOUD PROVIDERS (all optional; leave blank to disable)
# Free tiers exist for some of these but limits change often —
# verify current limits on each provider's site before relying on them.
# ============================================================
# Groq — OpenAI-compatible, fast inference. https://console.groq.com
GROQ_API_KEY=""
GROQ_MODEL=""
# Google Gemini — https://aistudio.google.com (AI Studio API key)
GEMINI_API_KEY=""
GEMINI_MODEL=""
# OpenRouter — one key, many models incl. free ones. https://openrouter.ai
OPENROUTER_API_KEY=""
OPENROUTER_MODEL=""
# xAI Grok — primarily paid. https://console.x.ai
XAI_API_KEY=""
XAI_MODEL=""

# ============================================================
# TELEGRAM
# Create a bot with @BotFather to get the token.
# ============================================================
TELEGRAM_BOT_TOKEN=""
# Random string you pass to setWebhook as secret_token; Telegram returns it
# in the X-Telegram-Bot-Api-Secret-Token header on every webhook call.
TELEGRAM_WEBHOOK_SECRET=""

# ============================================================
# META (Facebook Messenger + WhatsApp share one Meta app)
# From https://developers.facebook.com → your app → Settings
# ============================================================
META_APP_ID=""
META_APP_SECRET=""
# Token you invent; must match the verify token set in the Meta webhook config.
META_VERIFY_TOKEN=""

# --- Facebook Messenger ---
# Page access token for the connected Facebook Page (per-business value can
# also be stored encrypted via the dashboard settings).
FACEBOOK_PAGE_ACCESS_TOKEN=""
FACEBOOK_PAGE_ID=""

# --- WhatsApp Business Cloud API ---
# Permanent/system-user access token from Meta Business Settings.
WHATSAPP_TOKEN=""
# The WhatsApp phone number id (not the number itself) from the Meta app.
WHATSAPP_PHONE_NUMBER_ID=""
# Business account id (WABA id), needed for template management.
WHATSAPP_BUSINESS_ACCOUNT_ID=""
# Verify token for the WhatsApp webhook (can reuse META_VERIFY_TOKEN).
WHATSAPP_VERIFY_TOKEN=""

# ============================================================
# WEBSITE WIDGET
# The publishable key is safe to expose in the embed script.
# The signing secret is server-only (signs anonymous visitor sessions).
# ============================================================
WIDGET_PUBLISHABLE_KEY="pk_dev_change-me"
WIDGET_SESSION_SECRET="change-me-generate-a-random-secret"

# ============================================================
# SEED / FIRST ADMIN (used only by `npm run db:seed`)
# ============================================================
SEED_ADMIN_NAME="Admin"
SEED_ADMIN_EMAIL="admin@example.com"
SEED_ADMIN_PASSWORD="change-me-strong-password"
```

**Notes**

- Per-business channel credentials can alternatively be entered in the dashboard (Settings → Channels), where they are stored **encrypted** (doc 10 §6). Env values above act as the platform-level defaults for the first business and for local testing.
- `OLLAMA_MODEL` / `*_MODEL` env vars are defaults; the effective model per business comes from its `AIConfiguration` row.

---

## 4. Database: Migrate & Seed

```bash
# Apply migrations and generate the Prisma client
npx prisma migrate dev
npx prisma generate        # (migrate dev already runs this; harmless to repeat)

# Seed: creates the first business, the admin user (from SEED_ADMIN_* above),
# the default service catalogue (SEO / Local SEO / development services),
# a starter AIConfiguration (Ollama + qwen3:4b) and sample knowledge documents.
npm run db:seed

# Optional: inspect data
npx prisma studio
```

Log in at `http://localhost:3000/login` with `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`, then **change the password immediately** from the profile page.

Resetting a dev database completely:

```bash
npx prisma migrate reset   # drops all data, re-applies migrations, re-seeds
```

---

## 5. Ollama Local Setup

```bash
# Install (Linux):  curl -fsSL https://ollama.com/install.sh | sh
# macOS/Windows:    download the app from https://ollama.com/download

# Pull the chat model and the embedding model
ollama pull qwen3:4b
ollama pull nomic-embed-text

# Sanity checks
ollama list
curl http://localhost:11434/api/tags

# Test a chat completion
curl http://localhost:11434/api/chat -d '{
  "model": "qwen3:4b",
  "stream": false,
  "messages": [{ "role": "user", "content": "Say hello in one sentence." }]
}'

# Test embeddings
curl http://localhost:11434/api/embeddings -d '{
  "model": "nomic-embed-text",
  "prompt": "Local SEO services in Lahore"
}'
```

Upgrade path: `ollama pull qwen3:8b` (or `qwen3:14b`) and change the model in **Settings → AI** (per business) — no code change. Watch RAM/VRAM usage; a bigger model on a small machine gets slow, not smarter-feeling.

Keep Ollama bound to localhost (the default). Do not set `OLLAMA_HOST=0.0.0.0` on a machine reachable from the internet.

---

## 6. Running in Development

Two processes — the web app and the BullMQ worker. AI replies, knowledge indexing and notifications happen **only** in the worker; forgetting it is the #1 "the bot doesn't reply" cause.

```bash
# Terminal 1 — Next.js app (dashboard, APIs, webhooks, widget)
npm run dev                # http://localhost:3000

# Terminal 2 — background worker (queues: ai-reply, knowledge-index, notifications)
npm run worker:dev
```

Verify the stack end-to-end:

1. Log in to the dashboard → Overview loads.
2. Settings → AI → provider health shows Ollama **OK**.
3. Knowledge Base → add a test FAQ → status becomes **Indexed**.
4. Open the widget test page (`http://localhost:3000/widget-test` or embed the script on any local page) → ask the FAQ question → the answer comes from your document, and the conversation appears in the Inbox.
5. Leads page shows a lead after you express buying intent in the chat.

---

## 7. Webhook Testing with ngrok

Telegram/Meta/WhatsApp cannot call `localhost`. Expose the app:

```bash
ngrok http 3000
# → https://<random>.ngrok-free.app  (use this as NEXT_PUBLIC_APP_URL / APP_URL,
#   then restart the dev server)
```

> Free ngrok URLs change on restart — after every restart, update `.env`, restart the app, and re-register webhooks (steps below). A reserved/static ngrok domain removes this chore.

### 7.1 Telegram quickstart

```bash
# 1. Create the bot via @BotFather → /newbot → copy the token to TELEGRAM_BOT_TOKEN.
# 2. Pick a webhook secret → TELEGRAM_WEBHOOK_SECRET (restart app after editing .env).
# 3. Register the webhook:
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -d "url=https://<ngrok-domain>/api/webhooks/telegram" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"

# 4. Confirm:
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getWebhookInfo"

# 5. Message your bot → watch the worker terminal → reply appears in Telegram
#    and in the dashboard Inbox.
```

### 7.2 Facebook Messenger quickstart

1. Create a Meta app (type: Business) at developers.facebook.com; add the **Messenger** product.
2. Connect your Facebook Page; generate a Page Access Token → `FACEBOOK_PAGE_ACCESS_TOKEN` (or paste it in dashboard Settings → Channels).
3. In the app's Webhook settings, subscribe the Page to the `messages` field with callback URL `https://<ngrok-domain>/api/webhooks/facebook` and your `META_VERIFY_TOKEN`.
4. Ensure `META_APP_SECRET` is set — incoming webhooks are verified with `X-Hub-Signature-256`; unsigned test payloads will (correctly) be rejected.
5. Message the Page from a test account (your app is in Development Mode — only admins/testers of the app can interact until App Review).

### 7.3 WhatsApp quickstart

1. In the same Meta app, add the **WhatsApp** product; use the provided test number or register your own number.
2. Copy the access token → `WHATSAPP_TOKEN`, phone number id → `WHATSAPP_PHONE_NUMBER_ID`, WABA id → `WHATSAPP_BUSINESS_ACCOUNT_ID`.
3. Configure the webhook callback `https://<ngrok-domain>/api/webhooks/whatsapp` with `WHATSAPP_VERIFY_TOKEN` (or `META_VERIFY_TOKEN`) and subscribe to the `messages` field.
4. Add your personal number as a test recipient in the Meta console, then WhatsApp the test number.
5. Remember the 24-hour window: you can freely reply within 24h of the customer's last message; proactive messages outside it need approved templates (production concern — see doc 12 go-live checklist).

### 7.4 Website widget quickstart

```html
<!-- On any page served from an allowlisted domain (add localhost in
     Settings → Channels → Website Widget for dev) -->
<script src="http://localhost:3000/widget.js"
        data-business-id="YOUR_BUSINESS_ID"></script>
```

Get the business id from Settings → General. The widget must load, open, send a message and show the AI reply without any key other than the publishable id in the page source.

---

## 8. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Bot receives messages but never replies | Worker not running | Start `npm run worker:dev`; check Redis is up (`redis-cli ping`) |
| Webhook returns 401 (Meta) | Signature check failing | Confirm `META_APP_SECRET`; ensure the handler verifies the **raw** body, not re-serialized JSON |
| Webhook returns 401 (Telegram) | Secret token mismatch | Re-run `setWebhook` with the exact `TELEGRAM_WEBHOOK_SECRET` from `.env`; restart app after env changes |
| Meta webhook verification fails (`GET`) | Verify token mismatch | The token in the Meta console must equal `META_VERIFY_TOKEN`/`WHATSAPP_VERIFY_TOKEN` character-for-character |
| AI replies "assistant unavailable" fallback | Ollama not running / model not pulled | `ollama list`; `ollama pull qwen3:4b`; check Settings → AI health; check `OLLAMA_BASE_URL` |
| AI answers but ignores the knowledge base | Document not indexed, or wrong embedding model | Knowledge Base page: re-index; if the embedding model was changed, re-index **all** documents |
| AI replies are very slow | Model too big for the machine / cold start | Use `qwen3:4b`; keep the model loaded; check RAM; raise the Ollama timeout in AI settings |
| `prisma migrate dev` fails with connection error | MySQL down or wrong `DATABASE_URL` | Check the Docker container/port/credentials; test with `mysql -u chatbot -p` |
| Jobs pile up, nothing processes | Redis down or worker crashed | `redis-cli ping`; restart worker; inspect failed jobs in the worker logs |
| Widget loads but sends fail with 403 | Domain not allowlisted | Add the site's domain (and `localhost` for dev) in Settings → Channels → Website Widget |
| Widget CORS errors in console | App URL/domain mismatch | Ensure the page origin is allowlisted and `NEXT_PUBLIC_APP_URL` matches how the app is actually reached |
| Messages appear twice in the inbox | Webhook delivered twice, dedupe missing | Confirm the unique constraint on `(channelId, externalMessageId)` exists (migration applied) |
| ngrok URL changed and channels went silent | Free ngrok URL rotated | Update `.env` URLs, restart app, re-register Telegram webhook and Meta callback URLs |
| Port 3000 / 3306 / 6379 already in use | Another local service | Stop it or change the port consistently in `.env` and commands |

---

## 9. Dev Hygiene

- Run `npm run lint` and `npm run typecheck` before committing.
- Never commit `.env`; commit changes to `.env.example` whenever a new variable is introduced, with a comment.
- Create separate Telegram bots / Meta test assets for development — never develop against production channels.
