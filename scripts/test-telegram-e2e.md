# Telegram Phase 4 E2E Runbook

## Prerequisites
- MySQL running against the Phase 4 datadir: `C:\xampp\mysql\bin\mysqld.exe --defaults-file=C:\xampp\mysql\data_phase4\my.ini --standalone`
- `DATABASE_URL=mysql://chatbot:localdevpassword@127.0.0.1:3306/ai_chatbot`
- `npx prisma db seed` completed (admin: `admin@gmail.com` / `admin123`)
- App running: `npm run dev` (or production build/start)
- Public HTTPS tunnel for Telegram webhooks, e.g. ngrok/cloudflared. Set `TELEGRAM_WEBHOOK_BASE_URL=https://<public-host>` before connecting.
- Optional queue path: `REDIS_URL`, `TELEGRAM_INBOUND_QUEUE=true`, `npm run worker:telegram`

## 1. Connect bot from admin UI
1. Create a bot in BotFather (`/newbot`) and copy the token.
2. Log in as ADMIN, open `Integrations → Telegram`.
3. Paste the token and click **Connect**.
4. Expected: status becomes CONNECTED, bot username matches `getMe`, webhook URL points to `/api/webhooks/telegram/<businessId>`, no token is rendered back.
5. Evidence: capture Integrations card and `getWebhookInfo` result.

## 2. Link admin notifications
1. Click **Generate link code**.
2. From your Telegram account, send `/link <code>` to the bot.
3. Expected: bot replies "Linked..."; Integrations shows the linked chat ID.
4. Evidence: bot reply screenshot/description and Integrations card.

## 3. Real inbound/outbound conversation
1. From a second Telegram account, send `/start`.
2. Expected: welcome message lists active services; conversation appears in Inbox.
3. Send 3+ turns asking about a service.
4. Expected: AI replies on Telegram and messages are stored as AI outbound rows in the same conversation.
5. Evidence: Telegram chat + inbox thread.

## 4. Agent reply from inbox
1. In Inbox, switch/take over and send an agent reply.
2. Expected: customer receives it on Telegram; message row has `deliveryStatus=SENT`.
3. Simulate failure (block bot or disconnect token) and reply again.
4. Expected: inbox shows "Delivery failed" with readable error; no silent success.

## 5. Lead + handover notifications
1. Send a qualification message (service + project detail + contact method).
2. Expected: Lead appears in Leads with correct category; admin receives Telegram notification and in-app Notification row.
3. Send "I want to talk to a human".
4. Expected: conversation becomes HUMAN/AI paused; AI stops replying; admin receives handover notification.

## 6. Webhook security/idempotency checks (automated-friendly)
Use the real businessId and secret token from DB/config (never commit values).

```powershell
$body = '{"update_id":900000001,"message":{"message_id":1,"date":1710000000,"chat":{"id":123,"type":"private"},"from":{"id":123,"is_bot":false,"first_name":"Test"},"text":"hello"}}'
# Wrong secret -> 401, no row created
curl.exe -i -X POST http://localhost:3000/api/webhooks/telegram/<businessId> -H "Content-Type: application/json" -H "X-Telegram-Bot-Api-Secret-Token: wrong" --data $body

# Correct secret twice -> 200 duplicate on replay, exactly one Message/WebhookEvent effect
curl.exe -i -X POST http://localhost:3000/api/webhooks/telegram/<businessId> -H "Content-Type: application/json" -H "X-Telegram-Bot-Api-Secret-Token: <secret>" --data $body
curl.exe -i -X POST http://localhost:3000/api/webhooks/telegram/<businessId> -H "Content-Type: application/json" -H "X-Telegram-Bot-Api-Secret-Token: <secret>" --data $body
```

DB check:
```sql
SELECT externalEventId, status, COUNT(*) c FROM WebhookEvent GROUP BY externalEventId, status;
SELECT externalMessageId, COUNT(*) c FROM Message WHERE externalMessageId IS NOT NULL GROUP BY externalMessageId HAVING c > 1;
```

## 7. Long reply split check
1. Temporarily prompt for a very long answer or use a scripted test that returns >4096 chars.
2. Expected: Telegram receives multiple ordered messages; no 400 parse/split error.

## 8. Media placeholder
1. Send photo/voice/document.
2. Expected: inbox stores a message with a sensible placeholder/body and provider metadata; AI responds gracefully (no crash).

## Report evidence to capture
- Bot username + webhook URL (no token values).
- Pass/fail per acceptance criterion with evidence.
- How admin Telegram notifications were linked.
- Deviations from doc 07/05/10 and DECISIONS entries.
- Known limitations (media download deferred, Redis/BullMQ not verified locally, no public HTTPS tunnel unless configured).
