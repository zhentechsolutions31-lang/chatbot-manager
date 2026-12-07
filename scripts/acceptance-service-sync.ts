/**
 * Phase 3 services integration check.
 *
 * Proves the prompt's service catalogue comes from active `Service` rows, not a
 * hardcoded list: deactivate the Local SEO service, rebuild the same context,
 * and confirm it disappears; then restore the row.
 *
 *   npx tsx scripts/acceptance-service-sync.ts
 */
import { loadEnvConfig } from "@next/env";

async function main() {
  loadEnvConfig(process.cwd());

  const { prisma } = await import("../src/lib/prisma");
  const { buildConversationContext } = await import(
    "../src/modules/ai/context-builder"
  );

  const conversation = await prisma.conversation.findFirst({
    where: { isTest: true, messages: { some: { direction: "INBOUND" } } },
    orderBy: { createdAt: "desc" },
    select: { id: true, businessId: true },
  });
  if (!conversation) {
    throw new Error(
      "No test conversation with an inbound message found; run the acceptance scenarios first",
    );
  }

  const message = await prisma.message.findFirst({
    where: { conversationId: conversation.id, direction: "INBOUND" },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (!message) throw new Error("No inbound message found");

  const service = await prisma.service.findFirst({
    where: { businessId: conversation.businessId, isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, description: true, isActive: true },
  });
  if (!service) throw new Error("No active service row found");

  const before = await buildConversationContext(
    conversation.businessId,
    conversation.id,
    message.id,
  );
  const marker = "SERVICES-SYNC-CHECK-MARKER";
  console.log(
    `active catalogue mentions "${service.name}" → ${before.servicesBlock.includes(service.name) ? "PASS" : "FAIL"}`,
  );

  await prisma.service.update({
    where: { id: service.id },
    data: { isActive: false, description: `${service.description ?? ""} ${marker}`.trim() },
  });

  const after = await buildConversationContext(
    conversation.businessId,
    conversation.id,
    message.id,
  );
  console.log(
    `after deactivation catalogue still mentions "${service.name}" → ${after.servicesBlock.includes(service.name) ? "FAIL" : "PASS"}`,
  );

  await prisma.service.update({
    where: { id: service.id },
    data: { isActive: service.isActive, description: service.description },
  });
  console.log("restored the service row");

  await prisma.$disconnect();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
