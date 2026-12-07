/**
 * Phase 3 runtime provider-outage check.
 *
 * Temporarily points the admin-configured primary provider at a dead Ollama
 * port and proves two states through the real Settings API + test console:
 *   1. no fallback → failed status, persisted aiError, no AI message saved
 *   2. real Ollama fallback → replied status with usedFallback = true
 *
 * The original AIConfiguration is restored and the temporary provider row is
 * deleted in `finally`. Run against a production build:
 *   npx tsx scripts/acceptance-provider-failure.ts
 */
import { loadEnvConfig } from "@next/env";
import {
  AIProviderType,
  MessageDirection,
  MessageSenderType,
} from "@prisma/client";

const BASE_URL =
  process.env.ACCEPTANCE_BASE_URL?.replace(/\/$/, "") || "http://127.0.0.1:3001";
const BROKEN_PROVIDER_ID = "phase3-acceptance-broken-ollama";
const BROKEN_BASE_URL = "http://127.0.0.1:11435";
const TEST_MESSAGE = "Hello, are you there?";

type Json = Record<string, unknown>;

let cookieHeader = "";

function storeCookies(response: Response) {
  const jar = new Map<string, string>();
  for (const part of cookieHeader.split("; ").filter(Boolean)) {
    const [name, ...rest] = part.split("=");
    jar.set(name, rest.join("="));
  }
  for (const setCookie of response.headers.getSetCookie?.() ?? []) {
    const [pair] = setCookie.split(";");
    const [name, ...rest] = pair.split("=");
    jar.set(name, rest.join("="));
  }
  cookieHeader = [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function api(path: string, init: RequestInit = {}): Promise<Json> {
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
  const csrf = await api("/api/auth/csrf");
  const response = await fetch(`${BASE_URL}/api/auth/callback/credentials`, {
    method: "POST",
    headers: {
      cookie: cookieHeader,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      csrfToken: String(csrf.csrfToken),
      email,
      password,
      json: "true",
    }).toString(),
    redirect: "manual",
  });
  storeCookies(response);
  if (!cookieHeader.includes("session-token")) {
    throw new Error("Login failed: no session cookie was issued");
  }
  const session = await api("/api/auth/session");
  if (!session.user) throw new Error("Login failed: session is empty");
  return session.user as { email: string; businessId: string };
}

async function patchConfig(patch: Json) {
  return api("/api/settings/ai", {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

async function newSession() {
  const body = await api("/api/ai/test", { method: "DELETE" });
  return (body as unknown as { data: { conversationId: string } }).data.conversationId;
}

async function sendMessage(conversationId: string) {
  const body = await api("/api/ai/test", {
    method: "POST",
    body: JSON.stringify({ message: TEST_MESSAGE, conversationId }),
  });
  return (body as unknown as {
    data: {
      status: string;
      reply: string | null;
      provider: string | null;
      model: string | null;
      usedFallback: boolean;
      error: string | null;
    };
    ok: boolean;
  });
}

function printResult(label: string, response: Awaited<ReturnType<typeof sendMessage>>) {
  const result = response.data;
  console.log(`\n── ${label} ──`);
  console.log(`HTTP ok flag: ${response.ok}`);
  console.log(`status: ${result.status}`);
  console.log(`provider: ${result.provider ?? "—"} / ${result.model ?? "—"}`);
  console.log(`usedFallback: ${result.usedFallback}`);
  console.log(`error: ${result.error ?? "none"}`);
  console.log(`reply: ${result.reply ?? "(no reply saved)"}`);
}

async function main() {
  loadEnvConfig(process.cwd());
  const { prisma } = await import("../src/lib/prisma");

  const user = await login(
    process.env.SEED_ADMIN_EMAIL || "admin@example.com",
    process.env.SEED_ADMIN_PASSWORD || "",
  );
  console.log(`logged in as ${user.email} · business ${user.businessId}`);

  const config = await prisma.aIConfiguration.findUnique({
    where: { businessId: user.businessId },
  });
  if (!config) throw new Error("AIConfiguration not found; run the seed");
  const realProvider = await prisma.aIProvider.findUnique({
    where: { id: config.providerId },
  });
  if (!realProvider || realProvider.type !== AIProviderType.OLLAMA) {
    throw new Error("The configured primary provider is not the seeded Ollama row");
  }

  await prisma.aIProvider.upsert({
    where: { id: BROKEN_PROVIDER_ID },
    update: { baseUrl: BROKEN_BASE_URL, isActive: true },
    create: {
      id: BROKEN_PROVIDER_ID,
      type: AIProviderType.OLLAMA,
      name: "Broken Ollama (acceptance check)",
      baseUrl: BROKEN_BASE_URL,
      isActive: true,
    },
  });

  try {
    await patchConfig({ providerId: BROKEN_PROVIDER_ID, fallbackProviderId: null });
    const failedConversationId = await newSession();
    const failed = await sendMessage(failedConversationId);
    printResult("outage · primary broken, no fallback", failed);

    const failedConversation = await prisma.conversation.findUnique({
      where: { id: failedConversationId },
      select: {
        aiStatus: true,
        aiError: true,
        events: {
          where: { type: { in: ["AI_ERROR", "AI_REPLIED"] } },
          select: { type: true },
        },
      },
    });
    const failedAiMessages = await prisma.message.count({
      where: {
        conversationId: failedConversationId,
        direction: MessageDirection.OUTBOUND,
        senderType: MessageSenderType.AI,
      },
    });
    console.log(
      `persisted: aiStatus=${failedConversation?.aiStatus} · aiError=${failedConversation?.aiError ?? "none"} · events=${failedConversation?.events.map((event) => event.type).join(",") || "none"} · AI messages=${failedAiMessages}`,
    );
    console.log(
      `CHECK no-fallback outage: failed + aiError + no AI message → ${failed.data.status === "failed" && Boolean(failedConversation?.aiError) && failedAiMessages === 0 && failedConversation?.events.some((event) => event.type === "AI_ERROR") ? "PASS" : "FAIL"}`,
    );

    await patchConfig({
      providerId: BROKEN_PROVIDER_ID,
      fallbackProviderId: realProvider.id,
    });
    const fallbackConversationId = await newSession();
    const recovered = await sendMessage(fallbackConversationId);
    printResult("outage · broken primary with real Ollama fallback", recovered);

    const recoveredAiMessages = await prisma.message.count({
      where: {
        conversationId: fallbackConversationId,
        direction: MessageDirection.OUTBOUND,
        senderType: MessageSenderType.AI,
      },
    });
    console.log(`persisted AI messages: ${recoveredAiMessages}`);
    console.log(
      `CHECK fallback recovery: replied via fallback + AI message saved → ${recovered.data.status === "replied" && recovered.data.usedFallback && Boolean(recovered.data.reply) && recoveredAiMessages > 0 ? "PASS" : "FAIL"}`,
    );
  } finally {
    try {
      await patchConfig({
        providerId: config.providerId,
        fallbackProviderId: config.fallbackProviderId,
      });
      await prisma.aIProvider.delete({ where: { id: BROKEN_PROVIDER_ID } });
      console.log("\nrestored AIConfiguration and removed the temporary provider row");
    } catch (error) {
      console.error("FAILED TO RESTORE AIConfiguration", error);
      process.exitCode = 1;
    }
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
