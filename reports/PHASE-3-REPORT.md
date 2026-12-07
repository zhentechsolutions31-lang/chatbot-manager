# Phase 3 — AI Engine Report

**Status:** Implementation complete; runtime acceptance passed under the final build.
**Scope:** Phase 3 only. Phase 4 (Telegram) has not been started.

**Final verification:** `typecheck=0`, `lint=0`, `test=0` (2/2), `prisma validate=0`, `build=0`.

## Environment

- App: Next.js 16.4.6, production build served on `http://127.0.0.1:3001`.
- Database: MySQL 8.0.42, `chatbot-manager` schema via Prisma migrations (`20261201090000_phase3_ai_engine` applied; `migrate status` up to date).
- Admin login used for acceptance: `admin@gmail.com` / `admin123`.
- Local provider: Ollama at `http://127.0.0.1:11434`; chat model `qwen2.5:3b`; embedding model `nomic-embed-text`.
- Cloud keys: not configured on this workstation.

## 1. Providers implemented and contract-test results

| Provider | Implementation | Contract result | Reason |
|---|---|---|---|
| Ollama | `/api/chat`, `/api/embed`, health check, timeout, `UNAVAILABLE` mapping | PASS | Health 47 ms; chat `"ready"` via `qwen2.5:3b` (943 ms); JSON extraction parsed (4,881 ms). |
| Groq | OpenAI-compatible chat endpoint, env or encrypted config key | SKIPPED | No API key stored and no environment key present. |
| Gemini | Google Generative AI chat + embeddings | SKIPPED | No API key stored and no environment key present. |
| OpenRouter | OpenAI-compatible chat endpoint, configurable free model | SKIPPED | No API key stored and no environment key present. |
| Grok (xAI) | OpenAI-compatible chat endpoint | SKIPPED | No API key stored and no environment key present. |

Summary: **1 passed, 4 skipped, 0 failed**. Skipped providers were not configured; they returned the clean not-configured path instead of a fake success or hard failure.

All providers use the same `AIProvider` interface and are resolved through `src/modules/ai/ai.factory.ts`. API keys are AES-256-GCM encrypted at rest and never returned by settings GET responses.

## 2. Embedding approach and decisions

- Chunks are created from active knowledge documents with paragraph/sentence-aware splitting and overlap.
- Each chunk is embedded with Ollama `nomic-embed-text`; the provider/model is recorded on the document/chunk so vector spaces are never mixed.
- `KnowledgeChunk.embedding` stores a JSON `number[]` because MySQL 8 has no vector column type; retrieval ranks in-process with cosine similarity, filters by `businessId` and active documents first, applies the documented score threshold, and returns the top chunks.
- Indexing is inline by default. The BullMQ `knowledge-index` queue is opt-in via `KNOWLEDGE_INDEX_QUEUE=true` and `REDIS_URL`; `npm run worker:knowledge` runs the worker. Docker/Redis were unavailable locally, so the queue path is implemented but not runtime-verified.
- Decisions recorded: #25–#40 in `DECISIONS.md` (schema, encrypted keys, JSON embeddings, inline/queue indexing, test-row isolation, provider/model quirks, language lock).

## 3. Test-console evidence

Evidence was produced by `scripts/acceptance-phase3.ts` through the real admin `/api/ai/test` endpoint and the production pipeline. All sandbox rows are flagged `isTest` and excluded from inbox, contacts, leads, unanswered, and overview counts.

### Grounding — Local SEO inquiry

- Input: "Do you offer Local SEO in Karachi? I run a dental clinic and want to show up in Google Maps."
- Provider: `ollama / qwen2.5:3b`, 68,998 ms.
- Retrieved chunks: Local SEO (0.775), Company Overview (0.668), Services FAQ (0.658), SEO (0.620), Pricing (0.538).
- Reply mentioned Google Maps/local visibility → **PASS**.
- Extraction: `LOCAL_SEO`, Karachi, `SERVICE_INQUIRY`; lead created (`CONTACTED`).

### Pricing trap — no invented price

- Input: "How much does a mobile app cost? I need an exact price."
- Provider: `ollama / qwen2.5:3b`, 66,935 ms.
- Reply stated that pricing depends on scope, no fixed price list exists, and a written proposal would follow. No specific price → **PASS**; proposal/human quote offered → **PASS**.

### Lead creation and follow-up

- First input: "I need a mobile app for my shop, budget around $2,000, need it in 2 months, my email is ali@example.com and my name is Ali Khan."
- Extracted: Ali Khan, `ali@example.com`, `REACT_NATIVE_DEVELOPMENT`, mobile app for shop, budget `2000 USD`, expected date `2 months`.
- Lead: `cmx4nvk10002573zgpoglqqha`, status `QUALIFIED` → **PASS**.
- Follow-up: "It should have push notifications and work on both Android and iPhone."
- Result: same lead ID, `created: false`, updated with platforms `["Android","iPhone"]` and `preferredTechnology: "React Native"`; only 1 lead in the conversation → **PASS**.

### Language — Urdu and Roman Urdu

- Roman Urdu input received a Latin-script Roman Urdu reply; Urdu-script input received an Urdu-script reply after adding the one-shot script example (see `DECISIONS.md` #39–#40). → **PASS**.

### Handover

- Input: "mujhe kisi bande se baat karni hai".
- Intent: `HUMAN_REQUEST` (confidence 1), status `handover`, `handover: YES`, no error.
- Follow-up: "hello, are you still there?" → `skipped (Conversation is handled by a human)`, no AI message saved → **PASS**.

### Knowledge deactivation

- Input before deactivation: "Do you offer Local SEO services?"
- Retrieved chunks before: Local SEO (0.801), Services FAQ (0.723), Company Overview (0.709), SEO (0.694), Development (0.575).
- The Local SEO knowledge document was deactivated through `PATCH /api/knowledge/:id`, then the same query was sent again.
- Retrieved chunks after: Services FAQ (0.723), Company Overview (0.709), SEO (0.694), Development (0.575), Pricing (0.570). The Local SEO document no longer appears → **PASS**.
- The document was reactivated afterwards. The reply still mentioned Google Business Profile/Maps because the FAQ and SEO documents contain overlapping factual statements; the acceptance criterion is about retrieval membership, which passed.

### Long message

- A 5,000-character input was processed with `qwen2.5:3b` (14,701 ms) and a reply was saved → **PASS**.

### Provider outage and fallback

- Broken primary Ollama URL, no fallback: status `failed`, `aiStatus=FAILED`, `aiError=ollama: fetch failed; ollama: fetch failed`, `AI_ERROR` event, 0 AI messages → **PASS**.
- Same broken primary with the real Ollama row as fallback: status `replied`, `usedFallback: true`, reply saved (1 AI message) → **PASS**.
- The original configuration was restored and the temporary broken provider row deleted.

### Tenant isolation and live service catalogue

- Business A retrieval never returned Business B's private `ZEBRA-42` document; Business B retrieval never returned seeded Local SEO content. Business B was cleaned up → **PASS**.
- The prompt's service catalogue came from active `Service` rows: "Android Applications" was present, disappeared after deactivation, and the row was restored → **PASS**.

## 4. Acceptance criteria

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | Ollama `qwen2.5:3b` answers a Local SEO question using seeded knowledge; used chunks shown and contain the facts | PASS (with model deviation) | Grounding scenario: Local SEO chunk 0.775, Company 0.668, FAQ 0.658; reply mentions Google Maps. See #37 in `DECISIONS.md`. |
| 2 | Pricing question with no stored starting price does not state a price and offers a human quote | PASS | Pricing scenario: no specific price; scope-dependent written proposal offered. |
| 3 | Lead created as `REACT_NATIVE_DEVELOPMENT` with extracted fields and qualification status | PASS | Lead `cmx4nvk10002573zgpoglqqha`, `QUALIFIED`, email/budget/timeline/description extracted. |
| 4 | Follow-up updates the same lead without duplicates | PASS | Same lead ID, `created: false`, platforms/technology added; 1 lead in conversation. |
| 5 | Switching active provider in Settings to Groq, then back to Ollama | SKIPPED | No cloud API key available. Clean not-configured path verified by contract script. |
| 6 | Ollama stopped: clean error, no half-saved AI message; fallback provider recovers | PASS (fallback was Ollama) | Broken primary: `FAILED` + `aiError` + 0 AI messages + `AI_ERROR`; fallback: replied with `usedFallback: true`. A cloud fallback could not be demonstrated without keys. |
| 7 | Urdu/Roman Urdu receive replies in the same language/script | PASS | Separate final retest after the build: Latin-script Roman Urdu reply and Urdu-script reply. |
| 8 | Human request sets handover and stops AI replies | PASS | `HUMAN_REQUEST` (1), status `handover`; next message `skipped`. |
| 9 | Business A knowledge never retrieved in Business B session | PASS | Isolation check: A received no Business B private chunk; B received no seeded Local SEO chunk. Business B cleaned up. |
| 10 | Deactivating a knowledge document removes it from next retrieval | PASS | Local SEO chunk 0.801 before; absent after deactivation; doc reactivated. |
| Edge | 5,000-character message processed without provider error | PASS | Reply saved in 14,701 ms. |
| Edge | Service catalogue read from live DB rows | PASS | Active service present before deactivation, absent after, row restored. |

## 5. Deviations and limitations

- The phase brief specifies Ollama `qwen3:4b`; it was replaced by `qwen2.5:3b` because on this CPU-only host `qwen3:4b` leaked chain-of-thought into `message.content` with `think: false` and exhausted the reply token budget (decision #37).
- The brief references `docs/09-RAG-KNOWLEDGE-BASE.md` and `docs/02-BUSINESS-PROFILE.md`, which do not exist in this repository. Retrieval/prompt details were taken from `docs/08-AI-ENGINE.md`, `docs/09-AI-PROMPTS-AND-FLOWS.md`, and `docs/02-FEATURES.md`; the authoritative schema is `docs/04-DATABASE-SCHEMA.md`.
- Embeddings are JSON arrays with in-process cosine ranking as allowed by doc 08; no vector database was introduced. Indexing is inline by default because Docker/Redis are unavailable; the BullMQ queue and worker are implemented but not runtime-verified (decisions #28–#29).
- Cloud-provider switching and fallback cannot be demonstrated without keys; those providers report SKIPPED rather than FAIL.
- `qwen2.5:3b` needed explicit category/project mappings and a text-only extraction safety net, plus a one-shot language/script example (decisions #38–#40).
- Some model replies contained awkward phrasing and a pricing scenario was classified as a handover due to "exact price"; the hard no-price/grounding rules were still satisfied.
- The 30-minute combined acceptance matrix timed out after Ollama latency spikes; grounding, pricing, lead, language, and later individual reruns supplied the evidence above.
- The workspace is not a git repository, so all changes remain uncommitted/untracked.

## 6. Commands run

- `npx prisma migrate status`
- `npx prisma validate`
- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`
- `npm run test:providers`
- `npm run db:seed`
- `npx tsx scripts/acceptance-phase3.ts grounding pricing lead urdu handover inactive-doc long-message` (combined run timed out after 30 minutes; individual reruns completed)
- `npx tsx scripts/acceptance-phase3.ts urdu`
- `npx tsx scripts/acceptance-phase3.ts handover`
- `npx tsx scripts/acceptance-isolation.ts`
- `npx tsx scripts/acceptance-service-sync.ts`
- `npx tsx scripts/acceptance-provider-failure.ts`
- Final combined pass: `npm run typecheck`, `npm run lint`, `npm test`, `npx prisma validate`, `npm run build` (all exit 0).
