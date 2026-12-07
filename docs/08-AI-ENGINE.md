# 08 — AI Engine

> The AI engine is a **channel-independent service**. Telegram, Facebook Messenger, WhatsApp and the website widget never call an AI provider directly. Every channel normalizes an incoming message into an internal `IncomingMessage` object and hands it to the AI engine, which returns a structured `AIResponse`. This keeps provider swapping, prompts, RAG and lead logic in exactly one place: `src/modules/ai/`.

---

## 1. Architecture at a Glance

```
Channel adapters (telegram / facebook / whatsapp / website-chat)
        │  IncomingMessage { businessId, channel, contactId, conversationId, text, attachments? }
        ▼
┌─────────────────────────────────────────────────────────────────┐
│ AI ENGINE  (src/modules/ai)                                     │
│                                                                 │
│  1. Load conversation state (DB)                                │
│  2. Handover check — is a human handling this conversation?     │
│  3. Context assembly (system prompt + RAG + history + state)    │
│  4. Intent detection (rules → LLM classification)               │
│  5. Provider call (registry → primary provider → fallback)      │
│  6. Lead extraction (structured JSON → Zod → upsert Lead)       │
│  7. Confidence scoring → handover triggers                      │
│  8. Persist messages + events, return AIResponse                │
└─────────────────────────────────────────────────────────────────┘
        │
        ▼
AIResponse { text, intent, confidence, leadPatch?, handover?, suggestedActions[] }
```

Key rules:

- The engine is **stateless per call** — all state lives in MySQL (Conversation, Message, Contact, Lead).
- The engine never invents business facts. Business facts (services, prices, timelines, portfolio, policies) come only from the database and the RAG knowledge base.
- The engine can be disabled per business (`AIConfiguration.enabled = false`) or per conversation (human takeover).

---

## 2. Provider Abstraction

### 2.1 The `AIProvider` interface

All providers implement one TypeScript interface. Nothing outside `src/modules/ai/providers/` imports a provider SDK or calls a provider HTTP API directly.

```ts
// src/modules/ai/providers/types.ts

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  model?: string;            // override; defaults to provider's configured model
  temperature?: number;      // 0.0 – 1.0, default from AIConfiguration
  maxTokens?: number;        // max response length
  timeoutMs?: number;        // hard timeout for this call
  jsonMode?: boolean;        // request structured JSON output when supported
  signal?: AbortSignal;
}

export interface ChatResult {
  text: string;
  model: string;             // model that actually answered
  provider: string;          // provider id, e.g. 'ollama'
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  latencyMs: number;
  finishReason?: string;     // 'stop' | 'length' | 'error' | ...
}

export interface AIProvider {
  /** Stable unique id, e.g. 'ollama', 'groq', 'gemini', 'openrouter', 'xai' */
  readonly id: string;

  /** Human-readable name shown in admin settings */
  readonly displayName: string;

  /** Generate a chat completion. Must throw AIProviderError on failure. */
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResult>;

  /** Generate an embedding vector for RAG. Optional — not every provider supports it. */
  embed?(text: string): Promise<number[]>;

  /** Cheap liveness check used by the admin panel and the fallback logic. */
  healthCheck(): Promise<{ ok: boolean; latencyMs?: number; detail?: string }>;
}
```

Error contract — providers throw typed errors so the engine can decide whether to retry or fall back:

```ts
// src/modules/ai/providers/errors.ts

export type AIErrorKind =
  | 'TIMEOUT'        // call exceeded timeoutMs
  | 'RATE_LIMIT'     // provider returned 429
  | 'AUTH'           // bad/missing API key — do NOT retry, alert admin
  | 'UNAVAILABLE'    // 5xx, connection refused, DNS failure
  | 'BAD_RESPONSE'   // empty or unparseable response
  | 'UNSUPPORTED';   // e.g. embed() called on a chat-only provider

export class AIProviderError extends Error {
  constructor(
    public providerId: string,
    public kind: AIErrorKind,
    message: string,
    public retryable: boolean,
  ) { super(message); }
}
```

### 2.2 Provider registry

```ts
// src/modules/ai/providers/registry.ts

import { AIProvider } from './types';
import { OllamaProvider } from './ollama.provider';
import { GroqProvider } from './groq.provider';
import { GeminiProvider } from './gemini.provider';
import { OpenRouterProvider } from './openrouter.provider';
import { XaiProvider } from './xai.provider';

const providers = new Map<string, AIProvider>();

export function registerProvider(p: AIProvider) {
  providers.set(p.id, p);
}

export function getProvider(id: string): AIProvider {
  const p = providers.get(id);
  if (!p) throw new Error(`Unknown AI provider: ${id}`);
  return p;
}

// Called once at server/worker startup.
export function initProviders() {
  registerProvider(new OllamaProvider());
  registerProvider(new GroqProvider());       // only usable if GROQ_API_KEY set
  registerProvider(new GeminiProvider());     // only usable if GEMINI_API_KEY set
  registerProvider(new OpenRouterProvider()); // only usable if OPENROUTER_API_KEY set
  registerProvider(new XaiProvider());        // only usable if XAI_API_KEY set
}
```

Providers whose API key is missing must fail `healthCheck()` with `ok: false, detail: 'API key not configured'` rather than crashing at startup. The admin AI Settings page shows each provider's health so a misconfiguration is visible immediately.

### 2.3 Per-business configuration (`AIConfiguration`)

Each business has one `AIConfiguration` row. The engine loads it on every message (cache in Redis for 60s, invalidate on settings save).

| Field | Meaning |
|---|---|
| `enabled` | Master AI on/off for this business |
| `providerId` | Primary provider, e.g. `ollama` |
| `fallbackProviderId` | Secondary provider, nullable |
| `model` | Model name for the primary provider, e.g. `qwen3:4b` |
| `embeddingProviderId` / `embeddingModel` | Used by RAG ingestion/retrieval |
| `systemPrompt` | Business personality/instructions (see doc 09 for the template) |
| `temperature` | Default 0.4 for sales/support conversations |
| `maxResponseTokens` | Default 500 — chat replies should be short |
| `historyMessageLimit` | How many past messages are sent as context (default 20) |
| `handoverConfidenceThreshold` | Below this confidence, offer/trigger handover (default 0.45) |
| `autoReplyMode` | `AUTO` (AI replies directly) or `DRAFT` (AI drafts, agent approves) |

### 2.4 Fallback chain, timeouts and retries

Resolution order for every chat call:

```
primary provider (config.providerId)
  └─ on retryable error → retry once after 800 ms
       └─ still failing → fallback provider (config.fallbackProviderId), if set
            └─ still failing → graceful degradation (see 2.5)
```

Rules:

- **Timeouts:** default 30s for cloud providers, 60s for Ollama (local models are slower, especially cold). Always pass an `AbortSignal`; never let a provider call hang a webhook handler — channel webhooks must return 200 fast, so AI work runs in a BullMQ job, not inside the webhook request (see doc on channels).
- **Retries:** at most **1 retry**, only for `TIMEOUT`, `RATE_LIMIT` and `UNAVAILABLE`. Never retry `AUTH` (bad key will not fix itself — log a `ConversationEvent` of type `AI_ERROR` and surface it in the admin dashboard).
- **Rate limits:** on `RATE_LIMIT` from the primary, go straight to the fallback if one exists — free tiers rate-limit aggressively.
- **Circuit breaker (simple version):** if a provider fails 5 times in 5 minutes, the registry marks it unhealthy for 2 minutes and the engine skips directly to the fallback. Health is tracked in Redis counters.
- Every provider call (success or failure) is logged with provider, model, latency and error kind — this is what makes "the AI felt slow today" debuggable.

### 2.5 Graceful degradation — when AI is down

The customer must never hit a dead end. In order:

1. **Queue, don't drop.** The incoming message is already saved in MySQL before the AI job runs. If the AI job fails after fallback, it is re-queued by BullMQ with backoff (3 attempts, 30s/2m/10m).
2. **Notify the admin.** After the final failure: create a `Notification` for admins/agents of that business ("AI unavailable — N conversations waiting") and mark affected conversations `aiStatus = FAILED` so they appear in the inbox's **Unanswered** filter.
3. **Canned fallback reply (strict rules).** A fallback text reply may be sent to the customer **only if** the business has enabled `AIConfiguration.fallbackMessageEnabled` and configured the text. The default template is honest and makes no promises:

   > "Thanks for your message! Our assistant is temporarily unavailable, but a team member will reply here shortly. If it's urgent, please share your phone number and we'll call you back."

   Rules: the fallback must never quote prices, timelines or service claims; it must be sent **at most once per conversation per hour** (check the last outbound message); the conversation is flagged for human attention immediately.
4. **Human safety net.** Conversations in `aiStatus = FAILED` are treated exactly like handover conversations — an agent picks them up in the unified inbox.

---

## 3. Providers in Detail

> ⚠️ **Free-tier warning (applies to every cloud provider below):** free-tier limits, eligible models and quotas change frequently and without notice. **Never hardcode a quota number into code, docs shown to customers, or sales promises.** Before relying on any free tier in production, verify the current limits on the provider's official pricing/limits page and in your provider console. Treat every free tier as "fine for development and low volume; plan a paid fallback for real traffic."

### 3.1 Ollama — DEFAULT provider

Local / private-VPS inference. No per-token cost, no data leaves your server, works offline. This is the default for development and for privacy-sensitive production.

**Install & pull models**

```bash
# Linux (production VPS) — see https://ollama.com/download
curl -fsSL https://ollama.com/install.sh | sh

# macOS / Windows: install the official app from https://ollama.com/download

# Pull the initial chat model and an embedding model
ollama pull qwen3:4b
ollama pull nomic-embed-text

# Verify
ollama list
ollama run qwen3:4b "Say hello in one sentence."
```

**Model choice**

| Model | Use when |
|---|---|
| `qwen3:4b` | **Initial default.** Good multilingual chat (incl. Urdu/Roman Urdu), fast on modest hardware, fits in ~4–6 GB RAM/VRAM. |
| `qwen3:8b` | Upgrade path when answer quality on nuanced sales conversations matters more than speed; needs roughly double the memory. |
| `qwen3:14b` | Highest quality of the three; only on a well-specced VPS/GPU. Evaluate before adopting — latency rises noticeably. |

**Endpoints used**

```http
POST {OLLAMA_BASE_URL}/api/chat
Content-Type: application/json

{
  "model": "qwen3:4b",
  "stream": false,
  "messages": [ { "role": "user", "content": "Hello" } ],
  "options": { "temperature": 0.4, "num_ctx": 8192, "num_predict": 500 }
}
```

```http
POST {OLLAMA_BASE_URL}/api/embeddings
{ "model": "nomic-embed-text", "prompt": "text to embed" }
```

**Provider implementation notes**

- `chat()` maps `ChatOptions.maxTokens` → `options.num_predict`, `temperature` → `options.temperature`. Set `num_ctx` generously (8192) because RAG context + history is long; a too-small context window silently truncates the system prompt — a classic source of "the bot forgot its instructions."
- `healthCheck()` = `GET {OLLAMA_BASE_URL}/api/tags` with a 3s timeout.
- **Keep Ollama private.** Bind it to localhost only (default). Never expose port 11434 on a public interface, never put it behind a public subdomain. If the app and Ollama are on different machines, reach it over a private network/VPN or an SSH tunnel — not the open internet. In Docker Compose, Ollama (if containerized) goes on the internal network with **no published ports**. See `12-DEPLOYMENT.md` for the Nginx rules (there is deliberately **no** public route to Ollama).

**Choose Ollama when:** you want zero API cost, data privacy, and predictable behaviour; you accept managing the hardware and slightly lower peak quality than frontier cloud models.

### 3.2 Groq (free API)

OpenAI-compatible chat completions API known for very fast inference.

- **Base URL:** `https://api.groq.com/openai/v1`
- **Auth env var:** `GROQ_API_KEY` (sent as `Authorization: Bearer <key>`)
- **Plugging in:** `GroqProvider` is a thin subclass of the shared OpenAI-compatible provider (see 3.6) — only base URL, key and default model differ. Model is configured per business (`AIConfiguration.model`), e.g. a current Llama-family model offered on Groq — pick the model id from Groq's live model list at setup time, do not hardcode.
- **Free tier caveat:** Groq offers a free developer tier with rate limits (requests/tokens per minute and per day). Limits change — verify on Groq's console/docs before depending on them.
- **Choose Groq when:** you need fast replies on a free/cheap tier and Ollama hardware is unavailable or too slow. Excellent as the **fallback** behind Ollama.

### 3.3 Google Gemini (free tier)

- **Base URL:** `https://generativelanguage.googleapis.com/v1beta`
- **Auth env var:** `GEMINI_API_KEY` (sent as `x-goog-api-key` header or `?key=` — prefer the header)
- **Plugging in:** `GeminiProvider` implements `AIProvider` directly (Gemini's payload shape differs from OpenAI's): map `ChatMessage[]` → Gemini `contents[]` with the system prompt sent as `systemInstruction`. Gemini also supports embeddings, so it can serve as `embed()` if Ollama embeddings are unavailable.
- **Free tier caveat:** Google AI Studio provides a free tier with per-minute/daily quotas that vary by model and region, and free-tier data may be used by Google to improve products — read the current terms before sending real customer data. Verify current quotas in Google AI Studio.
- **Choose Gemini when:** you want strong multilingual quality (good Urdu support) on a free tier, or a capable cloud fallback.

### 3.4 OpenRouter (free models)

One API key, many models, including models tagged free.

- **Base URL:** `https://openrouter.ai/api/v1`
- **Auth env var:** `OPENROUTER_API_KEY` (`Authorization: Bearer <key>`; optional `HTTP-Referer` / `X-Title` headers identify the app)
- **Plugging in:** another OpenAI-compatible subclass (see 3.6). The model id is a namespaced string such as `vendor/model` — set it in `AIConfiguration.model` from OpenRouter's live catalogue; free models are the ones whose id carries the free variant suffix in the catalogue.
- **Free tier caveat:** free models on OpenRouter are rate-limited and availability varies by model and demand; a model that is free today may be withdrawn. Verify in the OpenRouter models page at setup time.
- **Choose OpenRouter when:** you want to experiment with many models through one key, or need a specific open model not hosted elsewhere.

### 3.5 xAI Grok API

- **Base URL:** `https://api.x.ai/v1`
- **Auth env var:** `XAI_API_KEY` (`Authorization: Bearer <key>`)
- **Plugging in:** OpenAI-compatible subclass (see 3.6); model id from xAI's current model list at setup time.
- **Cost caveat:** Grok is primarily a **paid** API. Any free credits/trials are promotional and time-limited — check your xAI console. Do not architect the business around Grok being free.
- **Choose Grok when:** you specifically want Grok's response style/quality and are paying for it, typically as a premium primary provider with Ollama/Groq as fallback.

### 3.6 Shared OpenAI-compatible base class

Groq, OpenRouter and xAI all speak the OpenAI chat-completions dialect. Implement once:

```ts
// src/modules/ai/providers/openai-compatible.provider.ts

export abstract class OpenAICompatibleProvider implements AIProvider {
  abstract readonly id: string;
  abstract readonly displayName: string;
  protected abstract baseUrl: string;
  protected abstract apiKeyEnv: string;
  protected abstract defaultModel: string;

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<ChatResult> {
    const apiKey = process.env[this.apiKeyEnv];
    if (!apiKey) throw new AIProviderError(this.id, 'AUTH', `${this.apiKeyEnv} not set`, false);

    const res = await fetchWithTimeout(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: options.model ?? this.defaultModel,
        messages,
        temperature: options.temperature ?? 0.4,
        max_tokens: options.maxTokens,
        ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
    }, options.timeoutMs ?? 30_000, options.signal);

    // map 429 → RATE_LIMIT (retryable), 401/403 → AUTH, 5xx → UNAVAILABLE …
    // parse choices[0].message.content → ChatResult
  }

  async healthCheck() { /* GET {baseUrl}/models with the key, 3s timeout */ }
}
```

Ollama and Gemini get their own implementations because their payloads differ, but they honour the same interface and error contract.

---

## 4. Conversation Pipeline

Every incoming customer message runs through the same pipeline in `src/modules/ai/conversation.service.ts`.

### 4.1 Pre-checks

1. Load `Conversation` + `Business` + `AIConfiguration`.
2. **Handover check:** if `conversation.handlingMode = HUMAN` or `aiStatus = PAUSED`, the AI does **not** reply. The message is stored, agents see it in the inbox, done.
3. **AI enabled check:** if `AIConfiguration.enabled = false`, store and notify, no reply.
4. **Spam/loop guard:** ignore empty messages, our own echoed messages, and delivery receipts (channel adapters should filter these before the engine, this is a second line of defence).

### 4.2 Context assembly

The prompt sent to the provider is assembled in this exact order:

| # | Block | Source |
|---|---|---|
| 1 | **System prompt** | `AIConfiguration.systemPrompt` rendered with business placeholders (doc 09) |
| 2 | **Business facts block** | Live from DB: business name, active services (name + short description), contact channels. Prices are included **only if** a service has a stored starting price — the block then says "starting from X" and the AI may quote only that |
| 3 | **RAG knowledge block** | Top-k chunks retrieved for this message (see §5), wrapped in a delimited context section |
| 4 | **Contact & lead state** | What we already know: contact name, known email/phone, current lead category/status, fields still missing for qualification. This stops the AI re-asking answered questions |
| 5 | **Conversation history** | Last N messages (`historyMessageLimit`, default 20), oldest → newest, roles mapped customer→`user`, AI/agent→`assistant` |
| 6 | **Current message** | The new customer message |

Token discipline: if the assembled prompt exceeds the model's comfortable context, drop history messages from the **oldest** end first — never truncate the system prompt or the RAG block.

### 4.3 Intent detection

Two stages — cheap rules first, LLM classification second.

**Stage 1 — rule hints (regex/keyword, per language where practical):**

- Explicit human request: "talk to a human", "agent", "real person", "insaan se baat", etc. → immediately `HUMAN_REQUEST`, skip classification.
- Greeting-only message (short, matches greeting patterns, no question) → `GREETING` fast path.
- Obvious quote signals ("price", "quote", "cost", "rate", "qeemat") raise a `QUOTE_REQUEST` hint passed to the classifier.

**Stage 2 — LLM classification.** A single short call (can use the same provider; temperature 0, JSON mode) with the classification prompt from doc 09 returns:

```jsonc
{
  "serviceCategory": "LOCAL_SEO",      // enum below
  "intent": "QUOTE_REQUEST",           // enum below
  "confidence": 0.0,                    // 0–1
  "language": "en",                    // detected reply language code
  "reason": "short explanation"
}
```

**Service categories** (stored on Lead and used for filtering/reporting):

```
ON_PAGE_SEO            OFF_PAGE_SEO          TECHNICAL_SEO
LOCAL_SEO              MERN_DEVELOPMENT      PHP_DEVELOPMENT
REACT_DEVELOPMENT      REACT_NATIVE_DEVELOPMENT
FLUTTER_DEVELOPMENT    OTHER
```

**Intents:**

```
FAQ             — a factual question about the business/services
QUOTE_REQUEST   — wants pricing / a proposal
HUMAN_REQUEST   — explicitly wants a human
GREETING        — hello / opening small talk
SERVICE_INQUIRY — exploring a service, not yet a quote
COMPLAINT       — unhappy customer → treat like HUMAN_REQUEST priority
OTHER
```

Classification results are stored on the message/conversation for analytics ("what are people asking about?") and drive the qualification flow: the category selects which question set the AI works through (doc 09).

### 4.4 Lead extraction

After the reply is generated (or in the same call for JSON-capable models), the engine runs lead extraction: the LLM is given the recent conversation and asked to return **only** the lead fields it has actually learned (prompt + schema in doc 09).

Pipeline:

```
LLM JSON output
   → JSON.parse (on failure: log, skip — never crash the reply path)
   → Zod schema validation (unknown fields stripped, types coerced safely)
   → Lead upsert:
       • one open Lead per Contact per category (unique-ish lookup:
         contactId + category + status NOT IN (WON, LOST))
       • only overwrite a field if the new value is non-empty
       • status transitions: NEW → CONTACTED (first AI reply sent)
         → QUALIFIED when required fields for the category are present
   → if a Lead became QUALIFIED or a QUOTE_REQUEST intent was seen:
       create admin Notification ("New qualified lead: …")
   → ConversationEvent rows: LEAD_CREATED / LEAD_UPDATED / LEAD_QUALIFIED
```

Required fields per category (qualification definition) live in one config map in `src/modules/leads/qualification.ts` — e.g. Local SEO needs business name + city + service type; a mobile app lead needs platform + app type. The AI is told which fields are still missing via the context block (§4.2 #4) and collects them **naturally, one or two at a time**, never as a form-like interrogation.

### 4.5 Confidence scoring & handover triggers

Confidence comes from two signals, combined conservatively:

1. **Classifier confidence** (§4.3).
2. **RAG grounding:** if the customer asked a business-fact question and retrieval returned no chunk above the score threshold, factual confidence is low regardless of classifier confidence.

**Automatic handover triggers** (any one is enough):

- Intent = `HUMAN_REQUEST` or `COMPLAINT`
- Customer asks for a **custom quotation** beyond stored starting prices (exact quotes are a human job)
- Combined confidence < `handoverConfidenceThreshold` (default 0.45) on a substantive question
- The customer repeats the same question twice (the AI clearly isn't landing the answer)
- The conversation exceeds a configurable number of AI turns (default 25) without resolution
- Provider failure after fallback (§2.5)

**What handover does:**

1. `conversation.handlingMode = HUMAN`, `aiStatus = PAUSED`; `ConversationEvent` type `HANDOVER` with the reason.
2. Admin/agent `Notification` created ("Handover requested — {contact} on {channel}: {reason}").
3. The customer gets one honest message: a team member will continue here; no time promise the business hasn't configured.
4. From the inbox, an agent replies manually and can later press **Return to AI**, which flips the mode back and logs the event.

---

## 5. RAG — Business Knowledge Base

The AI must answer business questions from **the business's own knowledge**, not from model memory. Administrators manage knowledge in the dashboard (KnowledgeDocument CRUD); the engine retrieves from it at reply time.

### 5.1 Ingestion pipeline

```
Admin saves/edits a KnowledgeDocument (title, body text, type: FAQ / SERVICE / POLICY / GENERAL)
   → BullMQ job: knowledge.indexDocument
       1. Split body into chunks (target ~500 tokens, 80-token overlap,
          split on paragraph/sentence boundaries — never mid-sentence)
       2. For each chunk: embedding = provider.embed(chunkText)
       3. Store KnowledgeChunk rows (documentId, chunkIndex, text, embedding)
   → Document marked INDEXED with chunk count + timestamp
```

- Editing a document re-runs the job and replaces its chunks atomically (delete old chunks inside the same transaction as inserting new ones, after embeddings succeed).
- Deleting a document deletes its chunks (FK cascade).
- Failed embedding jobs retry with backoff and surface as `INDEX_FAILED` on the document in the admin UI — a document that failed to index must never silently appear "ready".

### 5.2 Embedding models

| Option | Notes |
|---|---|
| **Ollama `nomic-embed-text`** (default) | Runs wherever Ollama runs, free, 768-dim vectors. |
| **Ollama `bge-m3`** | Stronger multilingual embeddings (good for Urdu/English mixed content), 1024-dim, heavier. Choose if knowledge base is multilingual and retrieval quality with nomic is weak. |
| Gemini embeddings | Cloud option via the same `embed()` interface if Ollama is unavailable. |

⚠️ **One embedding model per knowledge base.** Vectors from different models are not comparable. Changing the embedding model requires a full re-index of every document (the admin UI must warn about this and queue it).

### 5.3 Storage in MySQL

There is no vector database in v1 — by design, to keep the stack simple:

- `KnowledgeChunk.embedding` is stored as a **JSON array of floats** in MySQL.
- This is practical up to roughly **tens of thousands of chunks** per business. Beyond that, plan a move to a dedicated vector store — the retrieval layer is isolated in `src/modules/ai/rag/retriever.ts` precisely so that swap touches one file.
- Chunks are always filtered by `businessId` first (tenant isolation), then scored.

### 5.4 Retrieval

```ts
// src/modules/ai/rag/retriever.ts — simplified
export async function retrieveContext(businessId: string, query: string, k = 5) {
  const queryVec = await embeddingProvider.embed(query);
  const chunks = await prisma.knowledgeChunk.findMany({
    where: { document: { businessId, isActive: true } },
    select: { id: true, text: true, embedding: true, document: { select: { title: true } } },
  });
  return chunks
    .map(c => ({ ...c, score: cosineSimilarity(queryVec, c.embedding as number[]) }))
    .filter(c => c.score >= SCORE_THRESHOLD)   // default 0.55, tune per business
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
```

- **Cosine similarity in the app layer** — fine at v1 scale; cache the chunk set per business in Redis (invalidate on any document change) so we don't reload all vectors from MySQL on every message.
- **Threshold matters more than k.** A weak match injected as "knowledge" causes confident wrong answers. If nothing passes the threshold, the RAG block is empty and the AI must say it doesn't have that information and offer a human — see the citations discipline below.

### 5.5 Prompt injection & citations discipline

Retrieved chunks are injected in a clearly delimited block (format in doc 09):

```
<business_knowledge>
[1] (Google Business Profile service) We optimize your GBP listing …
[2] (Local SEO FAQ) Typical timelines depend on competition …
</business_knowledge>
```

The system prompt enforces:

- For **business facts** (services, prices, timelines, policies, portfolio), answer **only** from `<business_knowledge>`, the live services block, and stored lead/contact state.
- If the answer is not in the provided context, say so plainly and offer to connect a human or take a message. **Never fill gaps from general model knowledge and never invent a price, guarantee, ranking promise, testimonial or past project.**
- General knowledge questions unrelated to the business (e.g. "what is SEO?") may be answered briefly from general knowledge, then steered back to the business's services.

### 5.6 Re-indexing flow (BullMQ)

Queues (Redis/BullMQ):

| Queue | Jobs |
|---|---|
| `knowledge-index` | `indexDocument(documentId)`, `reindexBusiness(businessId)` (after embedding-model change) |
| `ai-reply` | `processMessage(messageId)` — the main conversation pipeline |
| `notifications` | lead/handover/AI-down notifications |

Workers run as a **separate process** from the Next.js web app (see `11-ENV-SETUP.md` / `12-DEPLOYMENT.md`). All jobs are idempotent: re-running `indexDocument` or `processMessage` must not duplicate chunks, messages or leads (guard with status checks and unique constraints).

---

## 6. Language, Personality, Length

- **Language-aware replies:** the classifier returns the customer's language; the engine instructs the model to reply in that same language (including Roman Urdu if the customer writes Roman Urdu). The system prompt template contains the rule; don't hardcode English replies.
- **Personality:** entirely from `AIConfiguration.systemPrompt` — tone (professional/friendly), business name, sign-off style. One prompt per business, editable in admin settings, versioned by `updatedAt` (consider keeping a small history table if admins experiment a lot).
- **Response length:** chat is not email. `maxResponseTokens` default 500, and the system prompt instructs short paragraphs and at most one or two questions per reply. Long proposals/quotations belong to humans.
- **Streaming vs non-streaming:**

| Channel | Decision | Why |
|---|---|---|
| Website widget | **Streaming allowed** (SSE from the widget API route) | Typing effect feels responsive; the full text is still persisted once complete. |
| Telegram | Non-streaming | Bot API message editing for streaming is clunky; messages are short. Send one complete message (split if over Telegram's limit). |
| WhatsApp | Non-streaming | Cloud API has no streaming; also mind the 24h customer-service window rules (see channel docs). |
| Facebook Messenger | Non-streaming | Same reasoning; use typing indicator while the AI job runs. |

For non-streaming channels, send a typing indicator where the platform supports it while the BullMQ AI job runs, so the customer sees activity instead of silence.

---

## 7. Engine File Map

```
src/modules/ai/
  engine.service.ts          — pipeline orchestration (§4)
  context-builder.ts         — context assembly (§4.2)
  intent.service.ts          — rule hints + LLM classification (§4.3)
  lead-extraction.service.ts — JSON extraction → Zod → upsert (§4.4)
  handover.service.ts        — triggers + handover side effects (§4.5)
  providers/
    types.ts  errors.ts  registry.ts
    ollama.provider.ts  gemini.provider.ts
    openai-compatible.provider.ts
    groq.provider.ts  openrouter.provider.ts  xai.provider.ts
  rag/
    chunker.ts  embeddings.service.ts  retriever.ts  indexer.ts
  prompts/                   — templates live in doc 09, implemented here
```

## 8. Testing the Engine (minimum bar)

- Unit: chunker boundaries, cosine similarity, Zod lead schema (valid/invalid/partial JSON), rule-hint matcher.
- Contract: every provider passes the same `chat()` smoke test against a stubbed HTTP server.
- Failure drills: Ollama stopped → fallback engages / degradation path works; provider returns 429 → fallback; LLM returns malformed JSON → reply still sent, lead step skipped, error logged.
- Golden conversations: the two sample dialogues in doc 09 should be reproducible against a dev Ollama instance with the seeded knowledge base.
