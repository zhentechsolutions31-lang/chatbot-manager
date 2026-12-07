import assert from "node:assert/strict";
import test from "node:test";

import type { IdentityClient } from "./contacts.service";

process.env.DATABASE_URL ??= "mysql://user:pass@127.0.0.1:3306/test";
process.env.NEXTAUTH_SECRET ??= "test-only-secret-at-least-32-characters";
process.env.NEXTAUTH_URL ??= "http://localhost:3000";

function mockClient(options: {
  existing?: { contactId: string; contact: { id: string; name: string | null } };
  created?: { id: string; name: string | null };
}) {
  const calls: string[] = [];
  const client = {
    contactIdentity: {
      findUnique: async () => options.existing ?? null,
    },
    contact: {
      update: async () => {
        calls.push("update");
        return {};
      },
      create: async () => {
        calls.push("create");
        return options.created ?? { id: "new-contact", name: null };
      },
    },
  };
  return { client: client as unknown as IdentityClient, calls };
}

test("findOrCreateByIdentity reuses an existing identifier and only touches presence", async () => {
  const { findOrCreateByIdentity } = await import("./contacts.service");
  const existing = {
    contactId: "contact-1",
    contact: { id: "contact-1", name: "Same Name" },
  };
  const { client, calls } = mockClient({ existing });

  const contact = await findOrCreateByIdentity(
    client,
    "business-1",
    "TELEGRAM",
    "12345",
  );

  assert.equal(contact.id, "contact-1");
  assert.deepEqual(calls, ["update"]);
});

test("findOrCreateByIdentity never merges contacts on similar display names", async () => {
  const { findOrCreateByIdentity } = await import("./contacts.service");
  const first = mockClient({ created: { id: "contact-a", name: "Same Name" } });
  const second = mockClient({ created: { id: "contact-b", name: "Same Name" } });

  const a = await findOrCreateByIdentity(
    first.client,
    "business-1",
    "TELEGRAM",
    "telegram-1",
    { channelId: "channel-telegram", displayName: "Same Name" },
  );
  const b = await findOrCreateByIdentity(
    second.client,
    "business-1",
    "WHATSAPP",
    "whatsapp-1",
    { channelId: "channel-whatsapp", displayName: "Same Name" },
  );

  assert.equal(a.id, "contact-a");
  assert.equal(b.id, "contact-b");
  assert.deepEqual(first.calls, ["create"]);
  assert.deepEqual(second.calls, ["create"]);
});
