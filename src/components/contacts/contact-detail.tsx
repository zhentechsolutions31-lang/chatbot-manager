"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch } from "@/lib/client-api";
import { relativeTime } from "@/lib/format";
import { CHANNELS, label } from "@/lib/options";

type Channel = (typeof CHANNELS)[number];

type Identity = {
  id: string;
  channel: Channel;
  externalId: string;
  username: string | null;
  createdAt: string;
};

type Conversation = {
  id: string;
  status: string;
  mode: string;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  channel: Channel;
};

type Lead = {
  id: string;
  category: string;
  status: string;
  name: string | null;
};

type ContactDetailData = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  language: string | null;
  notes: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  identities: Identity[];
  conversations: Conversation[];
  leads: Lead[];
};

export function ContactDetail({ id }: { id: string }) {
  const [contact, setContact] = useState<ContactDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      const result = await apiFetch<{ data: ContactDetailData }>(
        `/api/contacts/${encodeURIComponent(id)}`,
      );
      setContact(result.data);
      setName(result.data.name ?? "");
      setEmail(result.data.email ?? "");
      setPhone(result.data.phone ?? "");
      setNotes(result.data.notes ?? "");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load contact");
    }
  }

  useEffect(() => {
    let ignore = false;
    apiFetch<{ data: ContactDetailData }>(`/api/contacts/${encodeURIComponent(id)}`)
      .then((result) => {
        if (!ignore) {
          setContact(result.data);
          setName(result.data.name ?? "");
          setEmail(result.data.email ?? "");
          setPhone(result.data.phone ?? "");
          setNotes(result.data.notes ?? "");
        }
      })
      .catch((loadError: unknown) => {
        if (!ignore) {
          setError(
            loadError instanceof Error ? loadError.message : "Could not load contact",
          );
        }
      });
    return () => {
      ignore = true;
    };
  }, [id]);

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      await apiFetch(`/api/contacts/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ name, email, phone, notes }),
      });
      setMessage("Contact saved.");
      await load();
    } catch (saveError) {
      setMessage(saveError instanceof Error ? saveError.message : "Could not save contact");
    } finally {
      setSaving(false);
    }
  }

  if (error) {
    return <p className="text-sm text-destructive">{error}</p>;
  }
  if (!contact) {
    return <Skeleton className="h-96 w-full" />;
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          Name
          <Input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          Email
          <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          Phone
          <Input value={phone} onChange={(event) => setPhone(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          Language
          <span className="block text-muted-foreground">{contact.language || "Not detected"}</span>
        </label>
      </div>
      <label className="block space-y-1 text-sm">
        Internal notes
        <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} />
      </label>
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save contact"}
        </Button>
        {message ? <span className="text-sm text-muted-foreground">{message}</span> : null}
      </div>

      <section>
        <h3 className="mb-2 text-sm font-semibold">Channel identities</h3>
        <div className="space-y-2">
          {contact.identities.length ? (
            contact.identities.map((identity) => (
              <div key={identity.id} className="flex items-center gap-2 text-sm">
                <Badge variant="outline">{label(identity.channel)}</Badge>
                <span className="min-w-0 break-all text-muted-foreground">
                  {identity.username ? `@${identity.username} · ` : ""}
                  {identity.externalId}
                </span>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">No channel identities yet.</p>
          )}
        </div>
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold">Conversations</h3>
        <div className="space-y-2">
          {contact.conversations.length ? (
            contact.conversations.map((conversation) => (
              <Link
                key={conversation.id}
                href={`/inbox/${conversation.id}`}
                className="block rounded-lg border p-2 text-sm hover:bg-muted"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium">{label(conversation.channel)}</span>
                  <Badge variant="outline">{label(conversation.status)}</Badge>
                </span>
                <span className="block truncate text-muted-foreground">
                  {conversation.lastMessagePreview || "No messages"}
                </span>
                <span className="text-xs text-muted-foreground">
                  {relativeTime(conversation.lastMessageAt)}
                </span>
              </Link>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">No conversations yet.</p>
          )}
        </div>
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold">Leads</h3>
        <div className="space-y-2">
          {contact.leads.length ? (
            contact.leads.map((lead) => (
              <Link
                key={lead.id}
                href="/leads"
                className="flex items-center justify-between rounded-lg border p-2 text-sm hover:bg-muted"
              >
                <span>{lead.name || label(lead.category)}</span>
                <Badge variant="secondary">{label(lead.status)}</Badge>
              </Link>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">No leads yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
