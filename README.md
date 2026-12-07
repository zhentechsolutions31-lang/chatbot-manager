# Unified Multi-Channel AI Business Chatbot Platform

**Phase 1 — Foundation** is implemented. Later phases build on this base one at a time.

The platform will provide one unified inbox, one AI engine and one MySQL database for
Telegram, Facebook Messenger, WhatsApp Business and a website chat widget. See
`docs/` for the full product brief and `ANTIGRAVITY-MASTER-PROMPT.md` for build rules.

## Prerequisites

- Node.js 20+ (Node 24 works) and npm 10+
- MySQL 8.0+
- Redis 7+ (Docker Compose provides both MySQL and Redis)
- Docker Desktop (recommended) **or** a local MySQL 8 server

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your environment file:

   ```bash
   cp .env.example .env
   ```

   Fill in at least:

   - `DATABASE_URL` — e.g. `mysql://chatbot:your-password@localhost:3306/ai_chatbot`
   - `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD`
   - `NEXTAUTH_URL` — e.g. `http://localhost:3000`
   - `NEXTAUTH_SECRET` — `openssl rand -base64 32` (minimum 32 characters)
   - `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` (minimum 10 characters)
   - `SEED_BUSINESS_TIMEZONE` (optional; defaults to `Asia/Karachi`)

   Never commit `.env`. Real credentials stay server-side only.

3. Start MySQL and Redis:

   ```bash
   docker compose up -d
   ```

   If you use an existing MySQL server instead, create the database and user
   referenced by `DATABASE_URL` yourself.

4. Apply the migration and generate the Prisma client:

   ```bash
   npm run db:migrate -- --name init
   ```

5. Seed the foundation data (safe to run repeatedly):

   ```bash
   npm run db:seed
   ```

   This creates 1 business, 1 admin user, 12 active services, 1 AI configuration
   and 4 inactive channel rows. The login email and password come from `.env`.

6. Start the app:

   ```bash
   npm run dev
   ```

   Open `http://localhost:3000/login` and sign in with `SEED_ADMIN_EMAIL` and
   `SEED_ADMIN_PASSWORD`.

## Telegram bot setup (Phase 4)

Telegram requires a **public HTTPS** webhook URL. For local development expose the
app with a tunnel (ngrok/cloudflared) and set `TELEGRAM_WEBHOOK_BASE_URL` to that
public URL before connecting the bot.

1. In Telegram, open **@BotFather** and run `/newbot`. Copy the bot token.
2. Sign in as ADMIN and open **Integrations → Telegram**.
3. Paste the bot token and click **Connect**. The server calls `getMe`, generates a
   per-business webhook secret, and registers `POST /api/webhooks/telegram/<businessId>`
   with Telegram. No token is shown back to the browser and none belongs in `.env`.
4. To receive admin notifications, click **Generate link code** in Integrations, then
   send `/link <code>` to the bot from your Telegram account. The code expires in 15
   minutes and can be used once.
5. Optional production/Redis path: set `REDIS_URL`, `TELEGRAM_INBOUND_QUEUE=true`, and
   run `npm run worker:telegram`. Without Redis the webhook ACKs fast and processes
   updates through Next.js `after()`.

## Useful commands

```bash
npm run dev              # development server
npm run build            # production build
npm run lint             # ESLint
npm run typecheck        # TypeScript strict check
npm run test             # contact identity unit tests
npm run db:studio        # inspect the database
npm run db:reset         # drop, migrate and re-seed (development only)
npm run worker:knowledge # optional BullMQ knowledge indexer (needs REDIS_URL)
npm run worker:telegram  # optional BullMQ Telegram webhook worker (needs REDIS_URL)
```

## Project structure

- `src/app/(dashboard)` — authenticated admin shell and pages
- `src/app/(auth)` — login page
- `src/app/api` — thin REST route handlers
- `src/components` — dashboard, settings, forms and shadcn/ui primitives
- `src/lib` — Prisma, auth, RBAC, env validation
- `src/modules` — domain services (auth, settings; later phases add more)
- `prisma` — complete schema, first migration and idempotent seed

## Security notes

- Secrets are read only on the server from `.env`; no secret is bundled to the client.
- Every business-owned table carries `businessId`; API access is tenant-scoped.
- AGENT users are denied admin-only routes. `GET /api/admin/ping` returns 200 for
  ADMIN and 403 for AGENT.
- Ollama is never exposed publicly. Its local URL is stored only in the AI provider row.

See `DECISIONS.md` for phase choices and deviations from the documentation pack.
