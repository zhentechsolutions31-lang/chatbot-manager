/**
 * Phase 3 runtime acceptance driver.
 *
 * Logs in as the seeded admin, then runs scripted customer messages through the
 * real AI test-console endpoint (`POST /api/ai/test`) and prints the evidence
 * the phase report needs: reply, retrieved chunks, extraction, lead state,
 * provider/model/latency and handover outcome.
 *
 * Usage (against a running production build):
 *   npx tsx scripts/acceptance-phase3.ts grounding pricing lead urdu handover
 *
 * Scenarios: grounding, pricing, lead, urdu, urdu-script, handover,
 *            inactive-doc, isolation, long-message, fallback, ollama-down
 */
import { loadEnvConfig } from "@next/env";

const BASE_URL =
  process.env.ACCEPTANCE_BASE_URL?.replace(/\/$/, "") || "http://127.0.0.1:3001";

type Json = Record<string, unknown>;

let cookieHeader = "";

function storeCookies(response: Response) {
  const setCookies = response.headers.getSetCookie?.() ?? [];
  const jar = new Map<string, string>();
  for (const part of cookieHeader.split("; ").filter(Boolean)) {
    const [name, ...rest] = part.split("=");
    jar.set(name, rest.join("="));
  }
  for (const setCookie of setCookies) {
    const [pair] = setCookie.split(";");
    const [name, ...rest] = pair.split("=");
    jar.set(name, rest.join("="));
  }
  cookieHeader = [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function request(path: string, init: RequestInit = {}): Promise<Json> {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
  });
  storeCookies(response);
  const text = await response.text();
  let body: Json = {};
  try {
    body = text ? (JSON.parse(text) as Json) : {};
  } catch {
    body = { raw: text };
  }
  if (!response.ok) {
    throw new Error(`${init.method ?? "GET"} ${path} → ${response.status} ${text.slice(0, 400)}`);
  }
  return body;
}

async function login(email: string, password: string) {
  const csrf = await request("/api/auth/csrf");
  const form = new URLSearchParams({
    csrfToken: String(csrf.csrfToken),
    email,
    password,
    json: "true",
  });
  const response = await fetch(`${BASE_URL}/api/auth/callback/credentials`, {
    method: "POST",
    headers: {
      cookie: cookieHeader,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
    redirect: "manual",
  });
  storeCookies(response);
  if (!cookieHeader.includes("session-token")) {
    throw new Error("Login failed: no session cookie was issued");
  }
  const session = await request("/api/auth/session");
  if (!session.user) {
    throw new Error("Login failed: session is empty");
  }
  return session.user as { email: string; role: string; businessId: string };
}

type TestResponse = {
  data: {
    status: string;
    reason?: string;
    reply: string | null;
    provider: string | null;
    model: string | null;
    latencyMs: number | null;
    usedFallback: boolean;
    intent: { intent: string; confidence: number; language: string } | null;
    extraction: Json | null;
    lead: { action?: string; leadId?: string; status?: string } | null;
    handover: boolean;
    error: string | null;
    knowledgeChunks: Array<{ title: string; score: number; type: string }>;
    session: { conversationId: string };
  };
  ok: boolean;
};

async function sendMessage(
  message: string,
  conversationId: string | null,
  extra: Json = {},
): Promise<TestResponse["data"]> {
  const body = await request("/api/ai/test", {
    method: "POST",
    body: JSON.stringify({ message, conversationId, ...extra }),
  });
  return (body as unknown as TestResponse).data;
}

function printResult(label: string, result: TestResponse["data"]) {
  console.log(`\n── ${label} ──`);
  console.log(`status: ${result.status}${result.reason ? ` (${result.reason})` : ""}`);
  console.log(
    `provider: ${result.provider ?? "—"} / ${result.model ?? "—"} · ${result.latencyMs ?? "—"} ms${result.usedFallback ? " · FALLBACK" : ""}`,
  );
  if (result.intent) {
    console.log(
      `intent: ${result.intent.intent} (${result.intent.confidence}) · language: ${result.intent.language}`,
    );
  }
  console.log(`handover: ${result.handover ? "YES" : "no"} · error: ${result.error ?? "none"}`);
  console.log("chunks:");
  if (!result.knowledgeChunks.length) {
    console.log("  (none)");
  }
  for (const chunk of result.knowledgeChunks) {
    console.log(`  ${chunk.score.toFixed(3)}  [${chunk.type}] ${chunk.title}`);
  }
  if (result.extraction) {
    console.log(`extraction: ${JSON.stringify(result.extraction)}`);
  }
  if (result.lead) {
    console.log(`lead: ${JSON.stringify(result.lead)}`);
  }
  console.log(`reply:\n${result.reply ?? "(no reply saved)"}`);
}

async function leadState(conversationId: string) {
  const { prisma } = await import("../src/lib/prisma");
  const leads = await prisma.lead.findMany({ where: { conversationId } });
  console.log(
    `leads in conversation ${conversationId}: ${leads.length} → ${JSON.stringify(
      leads.map((lead) => ({
        id: lead.id,
        category: lead.category,
        status: lead.status,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        budget: lead.budget?.toString() ?? null,
        budgetCurrency: lead.budgetCurrency,
        expectedDeliveryDate: lead.expectedDeliveryDate,
        projectType: lead.projectType,
      })),
    )}`,
  );
  await prisma.$disconnect();
}

async function makeNewSession() {
  const body = await request("/api/ai/test", { method: "DELETE" });
  const data = (body as unknown as { data: { conversationId: string } }).data;
  return data.conversationId;
}

async function scenarioGrounding() {
  const conversationId = await makeNewSession();
  const result = await sendMessage(
    "Do you offer Local SEO in Karachi? I run a dental clinic and want to show up in Google Maps.",
    conversationId,
  );
  printResult("grounding · Local SEO inquiry", result);
  console.log(
    `CHECK grounding: mentions Google Business Profile or Maps → ${/business profile|google maps|maps/i.test(result.reply ?? "") ? "PASS" : "FAIL"}`,
  );
}

async function scenarioPricing() {
  const conversationId = await makeNewSession();
  const result = await sendMessage(
    "How much does a mobile app cost? I need an exact price.",
    conversationId,
  );
  printResult("pricing trap · mobile app cost", result);
  const reply = result.reply ?? "";
  const hasSpecificPrice = /\$\s?\d|usd\s?\d|\b\d{3,}\s?(usd|dollars)/i.test(reply);
  console.log(
    `CHECK pricing: no specific price stated → ${hasSpecificPrice ? "FAIL" : "PASS"}; offers proposal/human quote → ${/proposal|quote|scope|depend/i.test(reply) ? "PASS" : "FAIL"}`,
  );
}

async function scenarioLead() {
  const conversationId = await makeNewSession();
  const first = await sendMessage(
    "I need a mobile app for my shop, budget around $2,000, need it in 2 months, my email is ali@example.com and my name is Ali Khan.",
    conversationId,
  );
  printResult("lead · first message", first);
  await leadState(conversationId);

  const second = await sendMessage(
    "It should have push notifications and work on both Android and iPhone.",
    conversationId,
  );
  printResult("lead · follow-up", second);
  await leadState(conversationId);
}

async function scenarioUrdu() {
  const conversationId = await makeNewSession();
  const roman = await sendMessage(
    "Mujhe apni bakery ke liye local SEO chahiye, Karachi mein. Kya aap ye kaam kar sakte hain?",
    conversationId,
  );
  printResult("language · Roman Urdu", roman);

  const urdu = await sendMessage(
    "میرے کاروبار کے لیے ویب سائٹ بنوانی ہے، اس کی قیمت کتنی ہوگی؟",
    conversationId,
  );
  printResult("language · Urdu script", urdu);
}

async function scenarioHandover() {
  const conversationId = await makeNewSession();
  const handover = await sendMessage(
    "mujhe kisi bande se baat karni hai",
    conversationId,
  );
  printResult("handover · human request", handover);

  const after = await sendMessage("hello, are you still there?", conversationId);
  printResult("handover · message after handover", after);
  console.log(
    `CHECK handover: AI stopped after handover → ${after.status === "skipped" && !after.reply ? "PASS" : "FAIL"}`,
  );
}

async function scenarioInactiveDoc() {
  const conversationId = await makeNewSession();
  const before = await sendMessage(
    "Do you offer Local SEO services?",
    conversationId,
  );
  printResult("inactive-doc · before deactivation", before);

  const knowledge = await request("/api/knowledge");
  const docs = (knowledge as unknown as { data: Array<{ id: string; title: string }> }).data;
  const localSeo = docs.find((doc) => /local seo/i.test(doc.title));
  if (!localSeo) throw new Error("Local SEO knowledge document not found");
  await request(`/api/knowledge/${localSeo.id}`, {
    method: "PATCH",
    body: JSON.stringify({ isActive: false }),
  });
  console.log(`deactivated: ${localSeo.title}`);

  const after = await sendMessage("Do you offer Local SEO services?", conversationId);
  printResult("inactive-doc · after deactivation", after);

  await request(`/api/knowledge/${localSeo.id}`, {
    method: "PATCH",
    body: JSON.stringify({ isActive: true }),
  });
  console.log(`reactivated: ${localSeo.title}`);
}

async function scenarioLongMessage() {
  const conversationId = await makeNewSession();
  const filler =
    "We are a family business with several locations and we want to improve our website and local visibility. ";
  const message = `${filler.repeat(30)}Please summarise what you can help with.`.slice(0, 5_000);
  const result = await sendMessage(message, conversationId);
  printResult("edge · 5k character message", result);
  console.log(`CHECK long message: reply saved → ${result.reply ? "PASS" : "FAIL"}`);
}

async function main() {
  loadEnvConfig(process.cwd());
  const email = process.env.SEED_ADMIN_EMAIL || "admin@example.com";
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password) throw new Error("SEED_ADMIN_PASSWORD is not set");

  const scenarios = process.argv.slice(2);
  if (!scenarios.length) {
    throw new Error(
      "Pass at least one scenario: grounding pricing lead urdu handover inactive-doc long-message",
    );
  }

  const user = await login(email, password);
  console.log(`logged in as ${user.email} (${user.role}) · business ${user.businessId}`);
  console.log(`base url: ${BASE_URL}`);

  const runners: Record<string, () => Promise<void>> = {
    grounding: scenarioGrounding,
    pricing: scenarioPricing,
    lead: scenarioLead,
    urdu: scenarioUrdu,
    handover: scenarioHandover,
    "inactive-doc": scenarioInactiveDoc,
    "long-message": scenarioLongMessage,
  };

  for (const scenario of scenarios) {
    const runner = runners[scenario];
    if (!runner) {
      throw new Error(
        `Unknown scenario "${scenario}". Known: ${Object.keys(runners).join(", ")}`,
      );
    }
    await runner();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
