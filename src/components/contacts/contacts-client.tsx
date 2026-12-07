"use client";

import { useEffect, useState } from "react";

import { ContactDetail } from "@/components/contacts/contact-detail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiFetch, query } from "@/lib/client-api";
import { relativeTime } from "@/lib/format";
import { CHANNELS, label, type Channel } from "@/lib/options";

type ContactRow = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  channels: Channel[];
  conversationCount: number;
  leadCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
};

type Page = { nextCursor: string | null; hasMore: boolean; limit: number };

type CreateForm = {
  name: string;
  email: string;
  phone: string;
  notes: string;
};

const emptyForm: CreateForm = { name: "", email: "", phone: "", notes: "" };

export function ContactsClient({ isAdmin }: { isAdmin: boolean }) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [channel, setChannel] = useState<Channel | "">("");
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedForMerge, setSelectedForMerge] = useState<string[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<CreateForm>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  function contactsUrl(cursor?: string) {
    return `/api/contacts${query({
      search: debouncedSearch,
      channel,
      cursor,
      limit: 25,
    })}`;
  }

  async function loadPage(cursor?: string, append = false) {
    setLoading(true);
    setError(null);
    try {
      const result = await apiFetch<{ data: ContactRow[]; page: Page }>(
        contactsUrl(cursor),
      );
      setContacts((current) => (append ? [...current, ...result.data] : result.data));
      setPage(result.page);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load contacts");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let ignore = false;
    apiFetch<{ data: ContactRow[]; page: Page }>(contactsUrl())
      .then((result) => {
        if (!ignore) {
          setContacts(result.data);
          setPage(result.page);
          setLoading(false);
        }
      })
      .catch((loadError: unknown) => {
        if (!ignore) {
          setError(
            loadError instanceof Error ? loadError.message : "Could not load contacts",
          );
          setLoading(false);
        }
      });
    return () => {
      ignore = true;
    };
    // Filter values are the reactive inputs; the URL builder is intentionally omitted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, debouncedSearch]);

  async function createContact() {
    setSaving(true);
    setFormError(null);
    try {
      await apiFetch("/api/contacts", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          email: form.email,
          phone: form.phone,
          notes: form.notes,
        }),
      });
      setCreateOpen(false);
      setForm(emptyForm);
      await loadPage();
    } catch (createError) {
      setFormError(
        createError instanceof Error ? createError.message : "Could not create contact",
      );
    } finally {
      setSaving(false);
    }
  }

  async function archive(id: string) {
    try {
      await apiFetch(`/api/contacts/${encodeURIComponent(id)}`, { method: "DELETE" });
      setSelectedId(null);
      await loadPage();
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : "Could not archive contact");
    }
  }

  async function mergeSelected() {
    if (selectedForMerge.length !== 2) {
      setError("Select exactly two contacts to merge.");
      return;
    }
    try {
      await apiFetch("/api/contacts/merge", {
        method: "POST",
        body: JSON.stringify({
          primaryId: selectedForMerge[0],
          duplicateId: selectedForMerge[1],
        }),
      });
      setSelectedForMerge([]);
      await loadPage();
    } catch (mergeError) {
      setError(mergeError instanceof Error ? mergeError.message : "Could not merge contacts");
    }
  }

  function toggleMergeSelection(id: string) {
    setSelectedForMerge((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : current.length < 2
          ? [...current, id]
          : current,
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Contacts</h1>
          <p className="text-sm text-muted-foreground">
            Customer profiles with every channel identity in one place.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin ? (
            <Button
              variant="outline"
              disabled={selectedForMerge.length !== 2}
              onClick={() => void mergeSelected()}
            >
              Merge selected ({selectedForMerge.length}/2)
            </Button>
          ) : null}
          <Button onClick={() => setCreateOpen(true)}>New contact</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
        <Input
          aria-label="Search contacts"
          className="w-64"
          placeholder="Search name, email, phone or ID…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          aria-label="Filter by channel"
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
          value={channel}
          onChange={(event) => setChannel(event.target.value as Channel | "")}
        >
          <option value="">All channels</option>
          {CHANNELS.map((item) => (
            <option key={item} value={item}>
              {label(item)}
            </option>
          ))}
        </select>
        {isAdmin && selectedForMerge.length ? (
          <span className="text-sm text-muted-foreground">
            {selectedForMerge.length} selected for merge
          </span>
        ) : null}
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              {isAdmin ? <TableHead>Merge</TableHead> : null}
              <TableHead>Name</TableHead>
              <TableHead>Channels</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Interactions</TableHead>
              <TableHead>Last seen</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && !contacts.length ? (
              <TableRow>
                <TableCell colSpan={isAdmin ? 8 : 7}>
                  <Skeleton className="h-24 w-full" />
                </TableCell>
              </TableRow>
            ) : null}
            {!loading && !contacts.length ? (
              <TableRow>
                <TableCell colSpan={isAdmin ? 8 : 7} className="text-center text-muted-foreground">
                  No contacts found.
                </TableCell>
              </TableRow>
            ) : null}
            {contacts.map((contact) => (
              <TableRow key={contact.id}>
                {isAdmin ? (
                  <TableCell>
                    <input
                      type="checkbox"
                      aria-label={`Select ${contact.name || contact.id} for merge`}
                      checked={selectedForMerge.includes(contact.id)}
                      onChange={() => toggleMergeSelection(contact.id)}
                    />
                  </TableCell>
                ) : null}
                <TableCell className="font-medium">
                  {contact.name || "Unnamed channel contact"}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {contact.channels.length ? (
                      contact.channels.map((item) => (
                        <Badge key={item} variant="outline">
                          {label(item)}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </div>
                </TableCell>
                <TableCell>{contact.phone || "—"}</TableCell>
                <TableCell>{contact.email || "—"}</TableCell>
                <TableCell>
                  {contact.conversationCount} conversations · {contact.leadCount} leads
                </TableCell>
                <TableCell>{relativeTime(contact.lastSeenAt)}</TableCell>
                <TableCell className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => setSelectedId(contact.id)}>
                    View
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {page?.hasMore ? (
          <Button variant="ghost" className="w-full" onClick={() => void loadPage(page?.nextCursor ?? undefined, true)}>
            Load more
          </Button>
        ) : null}
      </div>

      <Sheet open={Boolean(selectedId)} onOpenChange={(open) => !open && setSelectedId(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Contact details</SheetTitle>
            <SheetDescription>
              Identities, conversations and leads for this contact.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4">
            {selectedId ? <ContactDetail id={selectedId} /> : null}
          </div>
          <div className="mt-6 border-t pt-4">
            <Button variant="destructive" size="sm" onClick={() => void archive(selectedId!)}>
              Archive contact
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New contact</DialogTitle>
            <DialogDescription>
              Create a customer profile manually. Channel identities are added by channel adapters.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              Name
              <Input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </label>
            <label className="space-y-1 text-sm">
              Email
              <Input
                type="email"
                value={form.email}
                onChange={(event) => setForm({ ...form, email: event.target.value })}
              />
            </label>
            <label className="space-y-1 text-sm">
              Phone
              <Input
                value={form.phone}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
              />
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              Notes
              <Input
                value={form.notes}
                onChange={(event) => setForm({ ...form, notes: event.target.value })}
              />
            </label>
          </div>
          {formError ? <p className="text-sm text-destructive">{formError}</p> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button disabled={saving} onClick={() => void createContact()}>
              {saving ? "Creating…" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
