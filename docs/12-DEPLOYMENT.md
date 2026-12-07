# 12 — Deployment (Production VPS)

> Target: a single VPS running the Next.js app, the BullMQ worker, MySQL, Redis, Nginx with HTTPS, and Ollama on the **same machine or a private companion machine** — simple to operate for one business today, clean enough to grow into SaaS later. Two supported process strategies: **Docker Compose (recommended)** or **PM2**. Pick one per server and stick to it.

---

## 1. Server Sizing Guidance

The app itself is light; **Ollama is the sizing driver.**

| Component | Minimum | Recommended | Notes |
|---|---|---|---|
| App + worker + Nginx | 1 vCPU / 1 GB RAM | 2 vCPU / 2 GB RAM | Next.js + Node worker are modest |
| MySQL 8 | 1 GB RAM | 2 GB RAM + SSD | Data grows with messages; SSD strongly preferred |
| Redis | 256 MB RAM | 512 MB RAM | Queues + cache only |
| **Ollama — Qwen3 4B** | 8 GB total system RAM | 16 GB RAM, 4 vCPU | Model weights ≈ 2.5–3 GB on disk (Q4 quantization); runtime needs weights + context + OS headroom |
| **Ollama — Qwen3 8B** | 16 GB RAM | 32 GB RAM or a GPU with ≥ 8 GB VRAM | Weights ≈ 5 GB (Q4); noticeably better answers, slower on CPU |
| Qwen3 14B | 32 GB RAM | GPU with ≥ 12–16 GB VRAM | Only if quality testing proves it necessary |

**CPU-only caveat (important):** Ollama runs fine on CPU, but generation speed on a shared VPS CPU may be only ~5–15 tokens/second for the 4B model — a 150-token reply can take 10–30 seconds. Customers on chat tolerate a few seconds, not thirty. Mitigations, in order:

1. Keep replies short (`maxResponseTokens` ≈ 300–400 in production).
2. Keep the model warm (`keep_alive` in Ollama) and the context window no larger than needed (8192).
3. Use a VPS with strong single-core performance; avoid heavily oversold "shared" tiers.
4. If latency is still unacceptable, switch the business's primary provider to **Groq or Gemini** (doc 08) and keep Ollama as fallback — this is exactly what the provider abstraction is for. A small GPU VPS (or a separate GPU machine on a private network) is the other real fix.

**Suggested starting server:** 4 vCPU / 16 GB RAM / 80 GB SSD — runs everything incl. Qwen3 4B comfortably, 8B acceptably. Split Ollama onto its own machine later if traffic grows; the app reaches it via `OLLAMA_BASE_URL` over a private network only.

Disk: budget for MySQL growth (messages), uploads, Docker images, and model files (~3–9 GB per Ollama model).

---

## 2. Option A — Docker Compose (recommended)

### 2.1 Layout

Services: `app` (Next.js), `worker` (BullMQ), `mysql`, `redis`, `nginx`. Ollama runs on the host (installed via the official script, bound to localhost) **or** as a container on the internal network — host install is simpler for GPU passthrough; either way it publishes **no public port**.

```yaml
# docker-compose.prod.yml (illustrative — align names with the repo's file)
services:
  app:
    build: .
    command: npm run start
    env_file: .env.production
    environment:
      DATABASE_URL: mysql://chatbot:${MYSQL_PASSWORD}@mysql:3306/ai_chatbot
      REDIS_URL: redis://redis:6379
      OLLAMA_BASE_URL: http://host.docker.internal:11434
    extra_hosts:
      - "host.docker.internal:host-gateway"
    depends_on: [mysql, redis]
    restart: unless-stopped

  worker:
    build: .
    command: npm run worker
    env_file: .env.production
    environment:
      DATABASE_URL: mysql://chatbot:${MYSQL_PASSWORD}@mysql:3306/ai_chatbot
      REDIS_URL: redis://redis:6379
      OLLAMA_BASE_URL: http://host.docker.internal:11434
    extra_hosts:
      - "host.docker.internal:host-gateway"
    depends_on: [mysql, redis]
    restart: unless-stopped

  mysql:
    image: mysql:8
    environment:
      MYSQL_ROOT_PASSWORD: ${MYSQL_ROOT_PASSWORD}
      MYSQL_DATABASE: ai_chatbot
      MYSQL_USER: chatbot
      MYSQL_PASSWORD: ${MYSQL_PASSWORD}
    volumes:
      - mysql_data:/var/lib/mysql
    restart: unless-stopped
    # NO ports: published — reachable only inside the compose network

  redis:
    image: redis:7
    command: redis-server --appendonly yes
    volumes:
      - redis_data:/data
    restart: unless-stopped
    # NO ports: published

  nginx:
    image: nginx:alpine
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./nginx/conf.d:/etc/nginx/conf.d:ro
      - ./certbot/www:/var/www/certbot:ro
      - ./certbot/conf:/etc/letsencrypt:ro
    depends_on: [app]
    restart: unless-stopped

volumes:
  mysql_data:
  redis_data:
```

### 2.2 Bring-up

```bash
# On the server, in the project directory:
cp .env.example .env.production   # fill with PRODUCTION values (doc 11 §3)
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d mysql redis
docker compose -f docker-compose.prod.yml run --rm app npx prisma migrate deploy
docker compose -f docker-compose.prod.yml run --rm app npm run db:seed   # first boot only
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f app worker
```

---

## 3. Option B — PM2 (no Docker for the app)

MySQL and Redis are installed as system services (or run in Docker just for those two). Node processes are managed by PM2.

```bash
# On the server (Node 20, MySQL 8, Redis, Ollama already installed):
git clone <repo-url> /var/www/ai-chatbot-platform
cd /var/www/ai-chatbot-platform
npm ci
cp .env.example .env.production   # fill production values; symlink/copy to .env as your setup expects
npx prisma migrate deploy
npm run build

npm install -g pm2
pm2 start npm --name chatbot-app -- run start
pm2 start npm --name chatbot-worker -- run worker
pm2 save
pm2 startup    # follow the printed instruction so processes survive reboot
```

System Nginx (installed via the OS package manager) proxies to `localhost:3000` using the same config as §4.

---

## 4. Nginx Reverse Proxy + HTTPS

Responsibilities: terminate HTTPS, proxy to the Next.js app, serve the certbot challenge, set sane limits. **There is deliberately no location block for Ollama** — it is never proxied and never public.

```nginx
# /etc/nginx/conf.d/chatbot.conf  (or the compose-mounted equivalent)

# Redirect HTTP → HTTPS
server {
    listen 80;
    server_name chat.yourdomain.com;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }
    location / {
        return 301 https://$host$request_uri;
    }
}

server {
    listen 443 ssl;
    http2 on;
    server_name chat.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/chat.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/chat.yourdomain.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    client_max_body_size 10m;   # widget uploads / portfolio images

    # Main app: dashboard, APIs, widget script, widget API
    location / {
        proxy_pass http://app:3000;          # PM2 option: http://127.0.0.1:3000
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Support SSE streaming for the website widget
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_read_timeout 120s;
    }

    # Webhooks (Telegram / Meta / WhatsApp) — same app, called out explicitly
    # so logs and future rate rules can treat them separately.
    location /api/webhooks/ {
        proxy_pass http://app:3000;          # PM2 option: http://127.0.0.1:3000
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;              # handlers must ACK fast (they enqueue)
    }

    # NOTE: no /ollama/ location. Ollama listens on localhost:11434 only and is
    # reachable solely by the app/worker containers or processes on this host.
}
```

### HTTPS with Let's Encrypt

```bash
# Compose setup: use the certbot container or a host certbot with webroot.
# PM2/host setup:
sudo apt install certbot
sudo certbot certonly --webroot -w /var/www/certbot -d chat.yourdomain.com

# Auto-renewal (certbot installs a timer on most distros); verify with:
sudo certbot renew --dry-run
# After renewal, reload Nginx:  sudo nginx -t && sudo systemctl reload nginx
# (Compose: docker compose -f docker-compose.prod.yml exec nginx nginx -s reload)
```

Before going live, point DNS (`A` record) for the domain at the server and confirm ports 80/443 are open in the VPS firewall — and that **3306, 6379 and 11434 are NOT open** publicly.

---

## 5. Production Environment Management

- Production secrets live in `.env.production` on the server only (file permissions `600`, owned by the deploy user) or in the hosting panel's secret store. Never in git, never in Docker image layers (pass via `env_file`, not `ENV` in the Dockerfile).
- Generate **fresh** production values for `NEXTAUTH_SECRET`, `ENCRYPTION_KEY`, `WIDGET_SESSION_SECRET`, DB passwords and all webhook secrets — never reuse dev values.
- `NEXT_PUBLIC_APP_URL` / `APP_URL` = the real HTTPS domain. Webhook URLs and widget embeds derive from it.
- Keep a sealed backup of `.env.production` and `ENCRYPTION_KEY` in the owner's password manager. Losing `ENCRYPTION_KEY` means dashboard-stored channel tokens must be re-entered (they cannot be decrypted).
- After any env change: restart `app` **and** `worker` (both read env at boot).

---

## 6. Migrations in Deploy

- Production uses `npx prisma migrate deploy` only (never `migrate dev` — it can reset/drift).
- Run migrations **before** starting the new app version, as a one-off step (compose `run --rm app …` or a CI step). If a migration fails, the deploy stops — the old version keeps running.
- Back up the database **before** every deploy that includes a migration (§7).
- Schema changes that delete/rename columns need a two-step deploy (add new → migrate data → remove old) if zero-downtime matters; for this platform's scale, a brief maintenance window is acceptable and simpler — schedule it and say so.

---

## 7. Backups

| What | How | Schedule | Retention |
|---|---|---|---|
| MySQL | `mysqldump --single-transaction` (or the compose exec equivalent), gzipped | Daily (cron, off-peak) | 14 daily + 4 weekly |
| Uploads (logos, portfolio) | `tar`/rsync of the uploads volume/directory | Daily, with DB backup | same |
| `.env.production` + `ENCRYPTION_KEY` | Manual, into the owner's password manager | On every change | latest + previous |
| Redis | AOF persistence is on; treat as disposable | — | queues rebuild; no backup needed |

```bash
# Example backup cron (host or a small backup container):
# 0 3 * * *  docker compose -f /path/docker-compose.prod.yml exec -T mysql \
#   mysqldump -u root -p"$MYSQL_ROOT_PASSWORD" --single-transaction ai_chatbot \
#   | gzip > /backups/ai_chatbot-$(date +\%F).sql.gz
```

Rules: store at least one copy **off the server** (object storage or another machine); test a restore quarterly — an untested backup is a hope, not a backup; backups contain encrypted secrets only (doc 10 §6) but are still access-restricted.

---

## 8. Logging & Monitoring (basics)

- **App/worker logs:** structured logs to stdout; Compose/PM2 capture them (`docker compose logs`, `pm2 logs`). Ship to files with rotation (`logrotate` or Docker logging driver limits) so disks don't fill.
- **What to watch:** worker queue depth and failed jobs (BullMQ), AI provider error rate and latency (the engine logs every call — doc 08 §2.4), webhook signature failures (doc 10 §9), Nginx 5xx rate.
- **Health endpoints:** app `/api/health` (checks DB + Redis), Ollama `GET /api/tags` from the server itself. Point an external uptime monitor at `https://chat.yourdomain.com/api/health` and the homepage.
- **Alerts (minimum):** uptime monitor alert + a daily glance at failed-job counts. Admin-facing AI-down notifications already exist in-app (doc 08 §2.5).
- **Disk/RAM alerts** at 80% — Ollama models + MySQL growth make disk the usual surprise.

---

## 9. Go-Live Checklist (per channel)

### Platform-wide

- [ ] HTTPS valid, HTTP redirects, firewall exposes only 80/443 (+ SSH).
- [ ] Production env complete; dev secrets rotated out; `ENCRYPTION_KEY` backed up.
- [ ] Migrations applied; seed admin password changed; test data removed.
- [ ] Worker running and processing (send a test message end-to-end).
- [ ] Backups running; one test restore done.
- [ ] Knowledge base filled with the business's real services/FAQs; guardrail tests from doc 09 §7 pass.
- [ ] Privacy notice mentions AI processing (and cloud provider if used).

### Telegram

- [ ] Production bot created via @BotFather (separate from the dev bot); token stored in settings/env.
- [ ] `setWebhook` points to `https://chat.yourdomain.com/api/webhooks/telegram` with the production `secret_token`; `getWebhookInfo` shows no errors and the correct URL.
- [ ] Test: message the bot → AI reply → conversation + lead visible in the dashboard.

### Facebook Messenger

- [ ] Meta app has Messenger product; Page connected; production Page Access Token stored (encrypted) in settings.
- [ ] Webhook subscribed to `messages` with the production callback URL and verify token.
- [ ] **App Review completed** for the required Page permissions (e.g. `pages_messaging`) and the app is switched to **Live** mode — without this, only app-role users can chat.
- [ ] Test from a non-admin Facebook account.

### WhatsApp

- [ ] Real business phone number registered in the Meta app (not the test number); WABA id and phone number id in settings.
- [ ] Permanent (system-user) access token in place — temporary 24h tokens from the dev console must not ship.
- [ ] Webhook subscribed to `messages`; display name approved by Meta.
- [ ] **Message templates submitted and approved** for any proactive/out-of-window messaging (e.g. lead follow-up template); test one template send.
- [ ] Test the 24h window behaviour: free reply inside the window, template outside it.
- [ ] Business verification completed in Meta Business Settings if prompted (required for higher messaging limits).

### Website widget

- [ ] Each customer site's production domain added to the widget allowlist.
- [ ] Embed script uses the production URL and the correct `data-business-id`.
- [ ] Test on desktop + mobile: open, chat, lead capture, and confirm the conversation lands in the inbox.

---

## 10. Update & Rollback Procedure

### Update

```bash
# 1. Announce/choose a low-traffic window if migrations are included.
# 2. Back up the database (§7).
# 3. Pull/build the new version:
git pull                       # PM2 flow
npm ci && npx prisma migrate deploy && npm run build
pm2 restart chatbot-app chatbot-worker

# — or Docker flow:
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml run --rm app npx prisma migrate deploy
docker compose -f docker-compose.prod.yml up -d

# 4. Smoke test: health endpoint, login, one widget conversation, one Telegram message.
# 5. Watch logs for 15 minutes (AI errors, failed jobs, 5xx).
```

### Rollback

- **Code-only problem:** redeploy the previous git commit / previous Docker image tag and restart app + worker. Keep the last known-good image tag on the server for this.
- **Migration problem:** Prisma migrations are not automatically reversible. Restore the pre-deploy database backup (§7), then redeploy the previous code version. This is why the backup in step 2 is mandatory, not optional.
- **Config problem:** restore the previous `.env.production` from the password manager and restart.
- After any rollback: re-run the smoke tests, check the queues drain, and write down what failed before attempting the deploy again.
