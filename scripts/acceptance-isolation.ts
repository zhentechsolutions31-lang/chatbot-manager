/**
 * Phase 3 runtime isolation check.
 *
 * Creates a temporary Business B with one private knowledge document, indexes
 * it, then proves at the retrieval layer that:
 *   - Business A's Local SEO query never returns Business B's private document
 *   - Business B's query never returns Business A's seeded documents
 *
 * Cleans up Business B afterwards. Requires Ollama + embeddings.
 *   npx tsx scripts/acceptance-isolation.ts
 */
import { loadEnvConfig } from "@next/env";

const B_SLUG = "phase3-isolation-check";
const PRIVATE_FACT =
  "Business B private support note: the internal escalation code is ZEBRA-42 and the direct line is 0300-0000000.";

async function main() {
  loadEnvConfig(process.cwd());

  const { prisma } = await import("../src/lib/prisma");
  const { indexDocument } = await import("../src/modules/ai/rag/indexer");
  const { retrieveContext } = await import("../src/modules/ai/rag/retriever");

  const businessA = await prisma.business.findFirst({
    where: { slug: "default" },
    select: { id: true, name: true },
  });
  if (!businessA) throw new Error("Default business not found; run the seed");

  const configA = await prisma.aIConfiguration.findUnique({
    where: { businessId: businessA.id },
  });
  if (!configA) throw new Error("Default business AI configuration not found");

  let businessB = await prisma.business.findUnique({ where: { slug: B_SLUG } });
  if (!businessB) {
    businessB = await prisma.business.create({
      data: {
        name: "Business B (isolation check)",
        slug: B_SLUG,
        timezone: "Asia/Karachi",
      },
    });
  }

  await prisma.aIConfiguration.upsert({
    where: { businessId: businessB.id },
    update: {},
    create: {
      businessId: businessB.id,
      providerId: configA.providerId,
      chatModel: configA.chatModel,
      embeddingModel: configA.embeddingModel,
    },
  });

  const document = await prisma.knowledgeDocument.upsert({
    where: { id: "knowledge-business-b-private" },
    update: { content: PRIVATE_FACT, isActive: true, deletedAt: null },
    create: {
      id: "knowledge-business-b-private",
      businessId: businessB.id,
      title: "Business B private support note",
      type: "POLICY",
      sourceType: "manual",
      content: PRIVATE_FACT,
      isActive: true,
      status: "PROCESSING",
    },
  });

  const indexed = await indexDocument(businessB.id, document.id);
  console.log(
    `indexed Business B private doc: ${indexed.chunks} chunks via ${indexed.embeddingProvider}/${indexed.embeddingModel}`,
  );

  const aQuery = await retrieveContext(
    businessA.id,
    "What is the internal escalation code ZEBRA-42 and the private direct line?",
  );
  console.log("\nBusiness A retrieval (asking for Business B's private fact):");
  for (const chunk of aQuery.chunks) {
    console.log(`  ${chunk.score.toFixed(3)}  ${chunk.documentTitle}`);
  }
  if (!aQuery.chunks.length) console.log("  (none)");
  const aLeaked = aQuery.chunks.some(
    (chunk) => chunk.documentId === document.id || chunk.content.includes("ZEBRA-42"),
  );

  const bQuery = await retrieveContext(
    businessB.id,
    "Do you offer Local SEO services in Karachi? Google Business Profile and Google Maps.",
  );
  console.log("\nBusiness B retrieval (asking the seeded Local SEO question):");
  for (const chunk of bQuery.chunks) {
    console.log(`  ${chunk.score.toFixed(3)}  ${chunk.documentTitle}`);
  }
  if (!bQuery.chunks.length) console.log("  (none)");
  const bLeaked = bQuery.chunks.some((chunk) =>
    /local seo/i.test(chunk.documentTitle),
  );

  console.log(
    `\nCHECK isolation: A did not receive B's private doc → ${aLeaked ? "FAIL" : "PASS"}; B did not receive A's Local SEO doc → ${bLeaked ? "FAIL" : "PASS"}`,
  );

  await prisma.$transaction([
    prisma.knowledgeChunk.deleteMany({ where: { businessId: businessB.id } }),
    prisma.knowledgeDocument.deleteMany({ where: { businessId: businessB.id } }),
    prisma.aIConfiguration.deleteMany({ where: { businessId: businessB.id } }),
    prisma.channel.deleteMany({ where: { businessId: businessB.id } }),
    prisma.business.delete({ where: { id: businessB.id } }),
  ]);
  console.log("cleaned up Business B");

  await prisma.$disconnect();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
