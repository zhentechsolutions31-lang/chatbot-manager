# PHASE 3 — AI ENGINE (Providers, RAG Knowledge Base, Intent & Lead Extraction)

**Goal:** A channel-independent AI engine: one provider interface with Ollama (Qwen3) as the working default and Groq / Gemini / OpenRouter / Grok fully wired behind the same interface; an AI pipeline that assembles conversation context + retrieved business knowledge, detects intent, replies in the customer's language, extracts lead data with Zod-validated structured output, and creates/updates leads — all provable from an admin test console before any channel is connected.

**Prerequisites:** Phase 2 complete and accepted (contacts/conversations/messages/leads services exist; inbox can display AI messages).

**References:** `docs/08-AI-ENGINE.md` (provider interface, context assembly, intent + extraction), `docs/09-RAG-KNOWLEDGE-BASE.md` (chunking, embeddings, retrieval, grounding), `docs/02-BUSINESS-PROFILE.md` (services + qualification question sets), `docs/05-API-SPEC.md` (AI + knowledge endpoints).

---

## Tasks

1. **Provider abstraction** (`src/modules/ai/`).
   - `ai.types.ts`: `AIProvider` interface — `chat(messages, options) → { text, usage?, model }`, optional `embed(texts) → number[][]`, `healthCheck() → boolean`; `AIChatMessage`, `AICompletionOptions` (temperature, maxTokens, JSON mode flag); typed `AIProviderError` with `code` (TIMEOUT / UNAVAILABLE / RATE_LIMITED / BAD_RESPONSE).
   - `providers/ollama.provider.ts`: calls Ollama HTTP API (`/api/chat`, `/api/embed`) at `OLLAMA_BASE_URL` (default `http://localhost:11434`), model from AI config (default `qwen3:4b`), configurable timeout (default 60s), **server-side only**. Handles Ollama-down gracefully with `UNAVAILABLE`.
   - `providers/groq.provider.ts`: Groq OpenAI-compatible endpoint, `GROQ_API_KEY` from env/config, model selectable (e.g. a current Llama model on the free tier).
   - `providers/gemini.provider.ts`: Google Gemini API (`GEMINI_API_KEY`), free-tier model (e.g. Gemini Flash), chat + embeddings (`text-embedding-004` or current equivalent).
   - `providers/openrouter.provider.ts`: OpenRouter endpoint (`OPENROUTER_API_KEY`), model ID configurable, must support choosing a `:free` model.
   - `providers/grok.provider.ts`: xAI Grok endpoint (`XAI_API_KEY`), OpenAI-compatible chat completions.
   - `ai.factory.ts`: given a business's `AIConfiguration` (+ its `AIProvider` rows), returns the configured provider instance; API keys read from env or encrypted config (per doc 10) — never returned to the client.
   - All five providers must pass the same contract test (Task 8) — stubs that throw "not implemented" do NOT count; each must complete a real chat call when its key/endpoint is configured, and return a clean `UNAVAILABLE`/not-configured error when it is not.

2. **AI configuration + Settings UI.**
   - `AIConfiguration` per business: enabled flag, active provider, model per provider, system prompt (editable, with the doc 08 default prefilled), temperature, max response tokens, response mode (AI auto-reply on/off per business — handover logic lands in Phase 7, the config field ships now), fallback provider (optional second provider tried on primary failure).
   - Settings page section `src/app/(dashboard)/settings/ai/page.tsx` + `GET/PATCH /api/settings/ai` (ADMIN only): edit all fields, per-provider API key fields (write-only: UI shows "•••• set" state, never the value), **"Test connection" button per provider** → calls `healthCheck()` + a 1-token chat and reports latency/result.
   - Boot/runtime behaviour: if AI is disabled or the provider is unreachable, the pipeline (Task 4) must skip AI replies cleanly and log — never throw into the message flow.

3. **Knowledge base** (`src/modules/knowledge/`, per doc 09).
   - CRUD for `KnowledgeDocument`: title, content (long text), type (COMPANY / SERVICE / PRICING / FAQ / POLICY / PORTFOLIO / OTHER per schema), active flag. API per doc 05 + admin UI `src/app/(dashboard)/knowledge-base/page.tsx` (list, create/edit dialog, delete, active toggle).
   - **Ingestion pipeline** (BullMQ job `knowledge-index`): on create/update, chunk the document (doc 09 strategy: ~500-token chunks, overlap, keep title/type metadata), embed each chunk with the configured embedding provider (Ollama embedding model e.g. `nomic-embed-text`, or Gemini embeddings when configured), store chunks + vectors per doc 09's storage decision (MySQL table with JSON/vector column as specified — follow doc 09, log any deviation).
   - **Retrieval**: `knowledge.service.search(businessId, query, topK)` → embed query, cosine-similarity rank, return top chunks with document title + score, filtered to active documents of that business only. Minimum-score threshold from doc 09 — below it, retrieval returns nothing (the AI then answers without claiming business facts).
   - Seed knowledge for the default business: company overview, the three service families with factual descriptions (from doc 02), contact info placeholders, and 5–8 FAQs — **no invented prices, guarantees or portfolio claims**.

4. **Conversation AI pipeline** (`src/modules/ai/pipeline.service.ts`).
   - Entry point: `processInboundMessage(conversationId, messageId)` — called by channel adapters in later phases; in this phase it is invoked from the test console (Task 7) and a dev endpoint.
   - Steps (per doc 08): load conversation + contact + business config → **if handling mode is HUMAN or AI disabled → stop (log event)** → assemble context: system prompt (business config) + business summary + retrieved knowledge chunks (Task 3) + services list (active `Service` rows — name, description, technologies, starting price ONLY if set) + last N messages of history (N from doc 08) + lead-so-far summary → call provider (with fallback on failure) → post-process (Task 5) → save AI reply as Message (`senderType = AI`) → write `ConversationEvent` (AI_REPLIED with provider/model/tokens/latency metadata).
   - **Language-aware:** instruct the model (system prompt rule) to reply in the customer's language; verify with an Urdu and a Roman-Urdu test message in testing.
   - **Grounding rule (hard):** system prompt must include doc 08's anti-hallucination block: only state prices/facts present in the provided context; otherwise explain that pricing depends on scope and offer a human quote; never promise rankings, timelines or results.
   - Timeouts/retries: provider call wrapped with timeout; one retry on the fallback provider if configured; total failure → event logged, conversation flagged `aiError` in UI metadata, no partial message saved.

5. **Intent detection + lead extraction** (per doc 08).
   - After (or within) the reply generation, run structured extraction: a second provider call (JSON mode where supported; otherwise strict JSON-in-prompt + Zod parse + one repair retry) returning a Zod-validated object:
     `intent` (SERVICE_INQUIRY / PRICING / SUPPORT / HUMAN_REQUEST / GREETING / OTHER), `leadCategory` (one of the 10 `LeadCategory` values or null), `extractedFields` (name, email, phone, projectType, description, budget, expectedDate, businessName, website, targetLocation, hasGBP, targetKeywords — all optional), `handoverRequested` (boolean), `confidence` (0–1).
   - Apply results: create a Lead when category + at least one meaningful field exists and no open lead exists for this contact+category; otherwise update the existing open lead's empty fields (never overwrite agent-edited fields with lower-confidence extractions — rule from doc 08). Set lead status `QUALIFIED` when the doc 08 qualification threshold is met (category + contact method + project/service detail).
   - Handover triggers detected here (customer asks for a human, custom quotation request, low-confidence complex query) set a flag/event — the full takeover state machine is Phase 7; in this phase, record `HANDOVER_REQUESTED` event and stop further AI replies for that conversation (mode flip to HUMAN is acceptable and preferred).
   - Invalid model JSON must never crash the pipeline: parse failure → log, skip extraction, still deliver the reply if it was generated.

6. **Services integration check.**
   - The pipeline reads services from the DB (Phase 1 seed + admin edits). Verify: deactivate a service in the admin → the AI stops recommending it; edit a description → next reply uses the new text. No service facts may be hardcoded in prompts beyond the doc 02 category structure.

7. **AI Test Console (admin).**
   - Page `src/app/(dashboard)/integrations/ai-test/page.tsx` (or Settings → AI → Test): pick a provider + model override, type a message as a fake customer, see: the AI reply, retrieved knowledge chunks used (titles + scores), extraction JSON result, provider/model/latency. Backed by a sandbox conversation (flagged test data, excluded from inbox lists and overview counts).
   - This console is the phase's primary verification tool — it must work without any channel configured.

8. **Provider contract tests + docs.**
   - A script `scripts/test-ai-providers.ts` (or test suite) that runs the same 3 checks against every configured provider: health check, simple chat ("Reply with the word: ready"), JSON-mode extraction sample. Prints pass/fail per provider. Unconfigured providers report SKIPPED, not FAILED.
   - Update `.env.example` with all new variables (OLLAMA_BASE_URL, GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, XAI_API_KEY, embedding model names) and DECISIONS.md (embedding storage, fallback behaviour, any provider quirks found).

## Deliverables

- `src/modules/ai/` with 5 working providers behind one interface + factory + pipeline.
- AI Settings page with per-provider test-connection.
- Knowledge base CRUD + indexing + retrieval, seeded with factual business content.
- Intent/lead extraction creating and updating real Lead rows.
- AI Test Console + provider contract test script.

## Acceptance Criteria

- [ ] With Ollama running `qwen3:4b`, the test console answers a question about Local SEO using seeded knowledge (the used chunks are displayed and actually contain the answer's facts).
- [ ] Asking "how much does an app cost?" when no starting price exists in the DB → the AI does NOT state a specific price; it explains scope-dependence and offers a human quote.
- [ ] A simulated customer conversation ("I need a mobile app for my shop, budget around $2,000, need it in 2 months, my email is …") creates a Lead with category `REACT_NATIVE_DEVELOPMENT` (or MERN per content), the extracted fields filled, and status per the qualification rule.
- [ ] Follow-up messages in the same conversation update the same lead instead of creating duplicates.
- [ ] Switching the active provider in Settings to Groq (with a valid free key) makes the test console answer via Groq with no code change; switching back to Ollama works. (If no cloud key is available at review time, at minimum Ollama + one cloud provider must be demonstrated; the rest must pass the not-configured path cleanly and be marked SKIPPED in the contract script.)
- [ ] With Ollama stopped, sending a test message produces a logged error + clean UI state — no crash, no half-saved AI message; with a fallback provider configured, the reply arrives via the fallback.
- [ ] A message in Urdu/Roman Urdu receives a reply in the same language.
- [ ] Asking for a human ("mujhe kisi bande se baat karni hai" / "I want to talk to a person") sets the handover flag and stops AI replies in that conversation.
- [ ] Knowledge from Business A is never retrieved in Business B's test console session.
- [ ] Deactivating a knowledge document removes it from retrieval results on the next query (after reindex/invalidation).

## Testing Steps

**Manual:**
1. Test console: run the scripted conversations from doc 08 (SEO inquiry, Local SEO inquiry, dev inquiry, pricing trap, human request, off-topic question).
2. Knowledge: add a new FAQ document with a unique fact (e.g. a distinctive support-hours line), wait for indexing, ask for that fact — the reply must use it and the chunk must be shown.
3. Settings: break the Ollama URL → test connection reports failure clearly; restore it.

**Edge cases:**
- Model returns malformed JSON for extraction → pipeline survives, reply still delivered, failure logged.
- Very long customer message (5k chars) and very long conversation history (200 messages) → context is trimmed per doc 08, no provider error.
- Two inbound messages in quick succession in one conversation → processed in order (queue per conversation via BullMQ), no interleaved/duplicated replies.
- Knowledge base empty for a business → AI answers generically, claims no business facts, and still offers a human.

## Common Pitfalls

- Calling Ollama/Groq SDKs directly from route handlers or channel code — everything goes through the factory + pipeline.
- Embedding with one provider and querying with another (vector spaces differ) — record which provider/model embedded each chunk set; re-embed on provider change.
- Trusting model JSON without Zod — extraction output is untrusted input.
- Putting the full knowledge base into the prompt instead of retrieved chunks — context blow-up and worse grounding.
- Letting the AI reply in HUMAN-mode conversations because the check lives in a prompt instead of the pipeline.
- Exposing API keys in the Settings GET response — keys are write-only in the API.

## Definition of Done / Report Back

Stop after this phase. Report: (1) providers implemented + contract-test results per provider (PASS / SKIPPED / FAIL with reason), (2) embedding approach used + DECISIONS.md entries, (3) test-console evidence for the acceptance conversations (reply + extracted lead), (4) each Acceptance Criterion pass/fail, (5) any deviation from docs 02/08/09. Do not start Phase 4.
