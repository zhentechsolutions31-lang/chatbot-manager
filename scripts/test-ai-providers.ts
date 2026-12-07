/**
 * Provider contract check.
 *
 * Runs the same three checks against every seeded provider:
 *   1. healthCheck()
 *   2. a real chat call: "Reply with the word: ready"
 *   3. a JSON-mode extraction sample, parsed and shape-checked
 *
 * Unconfigured cloud providers are SKIPPED, not FAILED. Run with:
 *   npx tsx scripts/test-ai-providers.ts
 */
import { loadEnvConfig } from "@next/env";

type CheckState = "PASS" | "SKIPPED" | "FAIL";

type ProviderReport = {
  name: string;
  type: string;
  state: CheckState;
  lines: string[];
};

const JSON_PROBE = {
  system:
    "You extract structured data. Return only a JSON object, no markdown fences, no commentary.",
  user: 'Extract from: "I need a mobile app for my shop, budget $2000". Return exactly: {"intent": string, "budget": string|null, "confidence": number}.',
};

async function main() {
  loadEnvConfig(process.cwd());

  const { prisma } = await import("../src/lib/prisma");
  const { effectiveApiKey, providerEntry } = await import(
    "../src/modules/ai/ai.factory"
  );
  const { ensureConfiguration } = await import(
    "../src/modules/ai/ai.settings.service"
  );

  const business = await prisma.business.findFirst({
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!business) {
    throw new Error("No business rows found. Run `npm run db:seed` first.");
  }

  const config = await ensureConfiguration(business.id);
  const providers = await prisma.aIProvider.findMany({
    orderBy: [{ type: "asc" }, { name: "asc" }],
  });

  const reports: ProviderReport[] = [];

  for (const row of providers) {
    const report: ProviderReport = {
      name: row.name,
      type: row.type,
      state: "PASS",
      lines: [],
    };
    reports.push(report);

    const entry = providerEntry(config, row);
    if (!entry) {
      report.state = "SKIPPED";
      report.lines.push("Provider type is not supported by the engine.");
      continue;
    }

    const configured =
      row.type === "OLLAMA" || Boolean(row.apiKeyCipher) || Boolean(effectiveApiKey(row));
    if (!configured) {
      report.state = "SKIPPED";
      report.lines.push("No API key stored and no environment key present.");
      continue;
    }

    const health = await entry.client.healthCheck();
    report.lines.push(
      `health: ${health.ok ? "ok" : "failed"}${health.latencyMs !== undefined ? ` (${health.latencyMs} ms)` : ""}${health.detail ? ` — ${health.detail}` : ""}`,
    );
    if (!health.ok) {
      report.state = "FAIL";
    }

    try {
      const chat = await entry.client.chat(
        [{ role: "user", content: "Reply with the word: ready" }],
        {
          model: entry.model,
          temperature: 0,
          maxTokens: 32,
          timeoutMs: row.type === "OLLAMA" ? 120_000 : 30_000,
        },
      );
      report.lines.push(
        `chat: "${chat.text.replace(/\s+/g, " ").slice(0, 60)}" via ${chat.model} (${chat.latencyMs} ms)`,
      );
    } catch (error) {
      report.state = "FAIL";
      report.lines.push(
        `chat: ${error instanceof Error ? error.message : "failed"}`,
      );
    }

    try {
      const completion = await entry.client.chat(
        [
          { role: "system", content: JSON_PROBE.system },
          { role: "user", content: JSON_PROBE.user },
        ],
        {
          model: entry.model,
          temperature: 0,
          maxTokens: 200,
          jsonMode: true,
          timeoutMs: row.type === "OLLAMA" ? 120_000 : 30_000,
        },
      );
      const parsed = JSON.parse(completion.text) as Record<string, unknown>;
      const intent = typeof parsed.intent === "string" ? parsed.intent : null;
      const confidence =
        typeof parsed.confidence === "number" ? parsed.confidence : null;
      if (!intent || confidence === null) {
        throw new Error("JSON was valid but missing intent/confidence");
      }
      report.lines.push(
        `json: parsed { intent: "${intent}", confidence: ${confidence} } (${completion.latencyMs} ms)`,
      );
    } catch (error) {
      report.state = "FAIL";
      report.lines.push(
        `json: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  }

  console.log("\nAI provider contract checks\n");
  for (const report of reports) {
    console.log(`[${report.state}] ${report.name} (${report.type})`);
    for (const line of report.lines) {
      console.log(`        ${line}`);
    }
  }

  const failed = reports.filter((report) => report.state === "FAIL");
  const skipped = reports.filter((report) => report.state === "SKIPPED");
  const passed = reports.filter((report) => report.state === "PASS");
  console.log(
    `\nSummary: ${passed.length} passed, ${skipped.length} skipped, ${failed.length} failed.`,
  );

  await prisma.$disconnect();
  if (failed.length) {
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
