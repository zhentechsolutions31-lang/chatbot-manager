import { ChannelType, LeadCategory, LeadStatus, type Contact } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { findOrCreateByIdentity } from "@/modules/contacts/contacts.service";
import {
  assignConversation,
  getOrCreateOpenConversation,
  ingestInboundMessage,
  postAgentMessage,
  setStatus,
} from "@/modules/conversations/conversations.service";
import { createLead } from "@/modules/leads/leads.service";

const SAMPLE_TAG = "[Dev sample]";

/**
 * Development-only fixture generator. Never imported by production paths; the
 * route that calls it is blocked when NODE_ENV=production. Every record is
 * labelled so it can be recognised and removed from a dev database.
 */
export async function generateSampleData(businessId: string, actorId: string) {
  const channels = await prisma.channel.findMany({
    where: { businessId, type: { in: Object.values(ChannelType) } },
    select: { id: true, type: true },
  });
  const channelId = (type: ChannelType) => {
    const channel = channels.find((item) => item.type === type);
    if (!channel) {
      throw new Error(`Seeded ${type} channel is missing`);
    }
    return channel.id;
  };

  const stamp = Date.now().toString(36);

  const multiChannelContact: Contact = await findOrCreateByIdentity(
    prisma,
    businessId,
    ChannelType.TELEGRAM,
    "dev-sample:telegram:multi",
    {
      channelId: channelId(ChannelType.TELEGRAM),
      displayName: `${SAMPLE_TAG} Multi-channel Contact`,
      email: "sample.multi@example.test",
      phone: "+10000000001",
      language: "en",
    },
  );
  await prisma.contactIdentity.upsert({
    where: {
      businessId_channel_externalId: {
        businessId,
        channel: ChannelType.WHATSAPP,
        externalId: "dev-sample:whatsapp:multi",
      },
    },
    create: {
      businessId,
      contactId: multiChannelContact.id,
      channelId: channelId(ChannelType.WHATSAPP),
      channel: ChannelType.WHATSAPP,
      externalId: "dev-sample:whatsapp:multi",
      username: "sample_multi",
    },
    update: {},
  });

  const secondContact = await findOrCreateByIdentity(
    prisma,
    businessId,
    ChannelType.WHATSAPP,
    "dev-sample:whatsapp:second",
    {
      channelId: channelId(ChannelType.WHATSAPP),
      displayName: `${SAMPLE_TAG} Multi-channel Contact`,
      phone: "+10000000002",
    },
  );

  const fixtures: Array<{
    contactId: string;
    channel: ChannelType;
    body: string;
  }> = [
    {
      contactId: multiChannelContact.id,
      channel: ChannelType.TELEGRAM,
      body: `${SAMPLE_TAG} I need a React Native app for a restaurant chain.`,
    },
    {
      contactId: secondContact.id,
      channel: ChannelType.WHATSAPP,
      body: `${SAMPLE_TAG} Can you help with local SEO for my clinic?`,
    },
    {
      contactId: multiChannelContact.id,
      channel: ChannelType.WEBSITE,
      body: `${SAMPLE_TAG} Do you build Flutter apps?`,
    },
    {
      contactId: secondContact.id,
      channel: ChannelType.FACEBOOK,
      body: `${SAMPLE_TAG} Please send a proposal for an e-commerce website.`,
    },
  ];

  const conversationIds: string[] = [];
  for (const [index, fixture] of fixtures.entries()) {
    const conversation = await getOrCreateOpenConversation({
      businessId,
      contactId: fixture.contactId,
      channelId: channelId(fixture.channel),
    });
    conversationIds.push(conversation.id);
    await ingestInboundMessage(businessId, conversation.id, {
      externalMessageId: `dev-sample:${stamp}:${index}:in`,
      body: fixture.body,
    });
  }

  await postAgentMessage(
    businessId,
    conversationIds[0],
    actorId,
    {
      body: `${SAMPLE_TAG} Thanks! I can prepare a quote after a short discovery call.`,
    },
  );
  await setStatus(businessId, conversationIds[0], actorId, "PENDING");

  const membership = await prisma.businessMembership.findFirst({
    where: { businessId, isActive: true },
    select: { userId: true },
  });
  if (membership) {
    await assignConversation(
      businessId,
      conversationIds[1],
      actorId,
      membership.userId,
    );
  }
  await setStatus(businessId, conversationIds[3], actorId, "RESOLVED");

  const existingLeads = await prisma.lead.count({
    where: { businessId, projectType: { startsWith: SAMPLE_TAG } },
  });

  if (existingLeads === 0) {
    const leadFixtures = [
      {
        contactId: multiChannelContact.id,
        conversationId: conversationIds[0],
        category: LeadCategory.REACT_NATIVE_DEVELOPMENT,
        status: LeadStatus.NEW,
        projectType: `${SAMPLE_TAG} Restaurant delivery app`,
        description: "Android and iOS ordering app with a POS dashboard.",
        budget: "3000.00",
      },
      {
        contactId: secondContact.id,
        conversationId: conversationIds[1],
        category: LeadCategory.LOCAL_SEO,
        status: LeadStatus.QUALIFIED,
        projectType: `${SAMPLE_TAG} Clinic local SEO`,
        description: "Google Business Profile and local keyword work.",
        budget: "500.00",
      },
      {
        contactId: multiChannelContact.id,
        conversationId: conversationIds[2],
        category: LeadCategory.FLUTTER_DEVELOPMENT,
        status: LeadStatus.PROPOSAL_SENT,
        projectType: `${SAMPLE_TAG} Flutter marketplace`,
        description: "Two-sided marketplace prototype.",
        budget: "4500.00",
      },
    ];

    for (const fixture of leadFixtures) {
      await createLead(businessId, actorId, {
        ...fixture,
        budgetCurrency: "USD",
        sourceChannel: ChannelType.WEBSITE,
        assignedAgentId: membership?.userId ?? null,
      });
    }
  }

  return {
    label: SAMPLE_TAG,
    contacts: 2,
    conversations: conversationIds.length,
    messagesAdded: fixtures.length + 1,
    leads: existingLeads === 0 ? 3 : 0,
  };
}
