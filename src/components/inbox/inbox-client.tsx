"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  CircleUserRound,
  Globe2,
  MessageCircle,
  RefreshCw,
  Send,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useInboxRealtime } from "@/components/inbox/use-inbox-realtime";
import { apiFetch, query } from "@/lib/client-api";
import { initials, relativeTime } from "@/lib/format";
import {
  CHANNELS,
  CONVERSATION_MODES,
  CONVERSATION_STATUSES,
  label,
} from "@/lib/options";

type Channel = (typeof CHANNELS)[number];
type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];
type ConversationMode = (typeof CONVERSATION_MODES)[number];

type ContactSummary = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  avatarUrl: string | null;
};

type ConversationRow = {
  id: string;
  status: ConversationStatus;
  mode: ConversationMode;
  assignedToId: string | null;
  unreadCount: number;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  channel: Channel;
  channelName: string;
  contact: ContactSummary;
  assignedTo: { id: string; name: string } | null;
};

type Identity = {
  channel: Channel;
  externalId: string;
  username: string | null;
};

type LeadSummary = {
  id: string;
  category: string;
  status: string;
  name: string | null;
};

type Message = {
  id: string;
  direction: "INBOUND" | "OUTBOUND";
  senderType: "CONTACT" | "AI" | "AGENT" | "SYSTEM";
  sentByUserId: string | null;
  contentType: string;
  body: string | null;
  mediaUrl: string | null;
  deliveryStatus: "PENDING" | "SENT" | "FAILED" | null;
  deliveryError: string | null;
  createdAt: string;
  senderName: string | null;
  optimistic?: boolean;
};

type EventRow = {
  id: string;
  type: string;
  actorType: string;
  payload: unknown;
  createdAt: string;
};

type ConversationDetail = Omit<ConversationRow, "assignedToId"> & {
  channelId: string;
  assignedTo: { id: string; name: string } | null;
  contact: ContactSummary & { identities: Identity[]; leads: LeadSummary[] };
  messages: Message[];
  events: EventRow[];
  page: { before: string | null; hasMore: boolean; limit: number };
};

type Agent = { id: string; name: string; email: string };

type Page = { nextCursor: string | null; hasMore: boolean; limit: number };

const channelIcons: Record<Channel, typeof MessageCircle> = {
  TELEGRAM: MessageCircle,
  FACEBOOK: MessageCircle,
  WHATSAPP: MessageCircle,
  WEBSITE: Globe2,
};

function channelLabel(channel: Channel) {
  return channel === "FACEBOOK" ? "Messenger" : label(channel);
}

function statusVariant(status: ConversationStatus) {
  if (status === "OPEN") {
    return "default" as const;
  }
  if (status === "PENDING") {
    return "secondary" as const;
  }
  return "outline" as const;
}

function senderLabel(message: Message) {
  if (message.senderType === "CONTACT") {
    return "Customer";
  }
  if (message.senderType === "AI") {
    return "AI";
  }
  if (message.senderType === "AGENT") {
    return message.senderName || "Agent";
  }
  return "System";
}

function eventSummary(event: EventRow) {
  const payload = event.payload as Record<string, unknown> | null;
  const details = Object.entries(payload ?? {})
    .map(([key, value]) => `${key}: ${String(value)}`)
    .join(", ");
  return `${label(event.type)}${details ? ` — ${details}` : ""}`;
}

const nativeSelectClass =
  "h-8 rounded-lg border border-input bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring/50";

type InboxClientProps = {
  userId: string;
  initialConversationId?: string;
  initialFilters?: {
    channel?: Channel;
    status?: ConversationStatus;
    unanswered?: boolean;
  };
};

export function InboxClient({
  userId,
  initialConversationId,
  initialFilters,
}: InboxClientProps) {
  const [channel, setChannel] = useState<Channel | "">(initialFilters?.channel ?? "");
  const [status, setStatus] = useState<ConversationStatus | "">(initialFilters?.status ?? "");
  const [assignee, setAssignee] = useState("");
  const [unanswered, setUnanswered] = useState(initialFilters?.unanswered ?? false);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [page, setPage] = useState<Page | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialConversationId ?? null,
  );
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [threadLoading, setThreadLoading] = useState(Boolean(initialConversationId));
  const [threadError, setThreadError] = useState<string | null>(null);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [olderLoading, setOlderLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [showContext, setShowContext] = useState(false);
  const threadScrollRef = useRef<HTMLDivElement>(null);
  const sendingRef = useRef(false);
  const optimisticRef = useRef(false);
  const selectedIdRef = useRef(selectedId);
  const restoreScrollRef = useRef<{ height: number; top: number } | null>(null);

  useEffect(() => {
    selectedIdRef.current = selectedId;
    sendingRef.current = sending;
    optimisticRef.current =
      detail?.messages.some((message) => message.optimistic) ?? false;
  }, [detail, selectedId, sending]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    apiFetch<{ data: Agent[] }>("/api/agents")
      .then((result) => setAgents(result.data))
      .catch(() => setAgents([]));
  }, []);

  function listUrl(cursor?: string) {
    return `/api/conversations${query({
      channel,
      status,
      assignedTo: assignee,
      unanswered: unanswered || undefined,
      search: debouncedSearch,
      cursor,
      limit: 25,
    })}`;
  }

  async function loadList(cursor?: string, append = false) {
    setListLoading(true);
    setListError(null);
    try {
      const result = await apiFetch<{ data: ConversationRow[]; page: Page }>(
        listUrl(cursor),
      );
      setConversations((current) =>
        append ? [...current, ...result.data] : result.data,
      );
      setPage(result.page);
    } catch (error) {
      setListError(error instanceof Error ? error.message : "Could not load inbox");
    } finally {
      setListLoading(false);
    }
  }

  useEffect(() => {
    let ignore = false;
    apiFetch<{ data: ConversationRow[]; page: Page }>(listUrl())
      .then((result) => {
        if (ignore) {
          return;
        }
        setConversations(result.data);
        setPage(result.page);
        setListLoading(false);
        if (!selectedIdRef.current && result.data.length) {
          selectedIdRef.current = result.data[0].id;
          setSelectedId(result.data[0].id);
        }
      })
      .catch((error: unknown) => {
        if (!ignore) {
          setListError(
            error instanceof Error ? error.message : "Could not load inbox",
          );
          setListLoading(false);
        }
      });
    return () => {
      ignore = true;
    };
    // Filter values are the reactive inputs; the URL builder is intentionally omitted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignee, channel, debouncedSearch, status, unanswered]);

  async function loadThread(id: string, before?: string) {
    if (before) {
      setOlderLoading(true);
    } else {
      setThreadLoading(true);
    }
    setThreadError(null);
    try {
      if (before) {
        const result = await apiFetch<ConversationDetail>(
          `/api/conversations/${encodeURIComponent(id)}${query({ before, limit: 50 })}`,
        );
        const scroll = threadScrollRef.current;
        restoreScrollRef.current = {
          height: scroll?.scrollHeight ?? 0,
          top: scroll?.scrollTop ?? 0,
        };
        setDetail((current) =>
          current
            ? {
                ...current,
                messages: [...result.messages, ...current.messages],
                events: result.events,
                page: result.page,
              }
            : result,
        );
        setOlderCursor(result.page.before);
      } else {
        const result = await apiFetch<ConversationDetail>(
          `/api/conversations/${encodeURIComponent(id)}`,
        );
        setDetail(result);
        setOlderCursor(result.page.before);
        setDraft("");
      }
    } catch (error) {
      setThreadError(error instanceof Error ? error.message : "Could not load thread");
    } finally {
      setThreadLoading(false);
      setOlderLoading(false);
    }
  }

  useEffect(() => {
    if (!selectedId) {
      return;
    }
    let ignore = false;
    apiFetch<ConversationDetail>(`/api/conversations/${encodeURIComponent(selectedId)}`)
      .then((result) => {
        if (!ignore) {
          setDetail(result);
          setOlderCursor(result.page.before);
          setDraft("");
          setThreadLoading(false);
        }
      })
      .catch((error: unknown) => {
        if (!ignore) {
          setThreadError(
            error instanceof Error ? error.message : "Could not load thread",
          );
          setThreadLoading(false);
        }
      });
    return () => {
      ignore = true;
    };
  }, [selectedId]);

  useEffect(() => {
    const restore = restoreScrollRef.current;
    if (!restore) {
      return;
    }
    restoreScrollRef.current = null;
    const scroll = threadScrollRef.current;
    if (scroll) {
      scroll.scrollTop = scroll.scrollHeight - restore.height + restore.top;
    }
  }, [detail]);

  useInboxRealtime(async () => {
    await loadList();
    const id = selectedIdRef.current;
    if (id && !sendingRef.current && !optimisticRef.current) {
      await loadThread(id);
    }
  });

  async function patchConversation(input: Record<string, unknown>) {
    if (!selectedId) {
      return;
    }
    try {
      const result = await apiFetch<{ data: ConversationDetail }>(
        `/api/conversations/${encodeURIComponent(selectedId)}`,
        { method: "PATCH", body: JSON.stringify(input) },
      );
      setDetail(result.data);
      await loadList();
    } catch (error) {
      setThreadError(error instanceof Error ? error.message : "Update failed");
    }
  }

  async function markRead() {
    if (!selectedId) {
      return;
    }
    try {
      await apiFetch(`/api/conversations/${encodeURIComponent(selectedId)}/mark-read`, {
        method: "POST",
      });
      setDetail((current) => (current ? { ...current, unreadCount: 0 } : current));
      setConversations((current) =>
        current.map((item) => (item.id === selectedId ? { ...item, unreadCount: 0 } : item)),
      );
    } catch (error) {
      setThreadError(error instanceof Error ? error.message : "Could not mark as read");
    }
  }

  async function sendReply() {
    if (!selectedId || sending) {
      return;
    }
    const body = draft.trim();
    if (!body) {
      setComposerError("Message cannot be empty");
      return;
    }
    if (body.length > 10_000) {
      setComposerError("Message is too long (10,000 character limit)");
      return;
    }

    const tempId = `optimistic-${Date.now()}`;
    const optimisticMessage: Message = {
      id: tempId,
      direction: "OUTBOUND",
      senderType: "AGENT",
      sentByUserId: userId,
      contentType: "TEXT",
      body,
      mediaUrl: null,
      deliveryStatus: "PENDING",
      deliveryError: null,
      createdAt: new Date().toISOString(),
      senderName: "You",
      optimistic: true,
    };

    setComposerError(null);
    setSending(true);
    setDraft("");
    setDetail((current) =>
      current
        ? {
            ...current,
            mode: "HUMAN",
            messages: [...current.messages, optimisticMessage],
          }
        : current,
    );

    try {
      const result = await apiFetch<{ data: Message }>(
        `/api/conversations/${encodeURIComponent(selectedId)}/messages`,
        { method: "POST", body: JSON.stringify({ body }) },
      );
      setDetail((current) =>
        current
          ? {
              ...current,
              messages: current.messages.map((message) =>
                message.id === tempId ? result.data : message,
              ),
              lastMessageAt: result.data.createdAt,
              lastMessagePreview: body.slice(0, 300),
            }
          : current,
      );
      setConversations((current) =>
        current.map((item) =>
          item.id === selectedId
            ? {
                ...item,
                mode: "HUMAN",
                unreadCount: 0,
                lastMessageAt: result.data.createdAt,
                lastMessagePreview: body.slice(0, 300),
              }
            : item,
        ),
      );
      requestAnimationFrame(() => {
        const scroll = threadScrollRef.current;
        if (scroll) {
          scroll.scrollTop = scroll.scrollHeight;
        }
      });
    } catch (error) {
      setDetail((current) =>
        current
          ? { ...current, messages: current.messages.filter((message) => message.id !== tempId) }
          : current,
      );
      setDraft(body); // rollback keeps the agent's work
      setComposerError(error instanceof Error ? error.message : "Reply failed");
    } finally {
      setSending(false);
    }
  }

  const filters = (
    <div className="flex flex-wrap items-center gap-2 border-b p-3">
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          variant={channel === "" ? "secondary" : "ghost"}
          onClick={() => setChannel("")}
        >
          All
        </Button>
        {CHANNELS.map((item) => (
          <Button
            key={item}
            size="sm"
            variant={channel === item ? "secondary" : "ghost"}
            onClick={() => setChannel(item)}
          >
            {channelLabel(item)}
          </Button>
        ))}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <select
          aria-label="Filter by status"
          className={nativeSelectClass}
          value={status}
          onChange={(event) => setStatus(event.target.value as ConversationStatus | "")}
        >
          <option value="">All statuses</option>
          {CONVERSATION_STATUSES.map((item) => (
            <option key={item} value={item}>
              {label(item)}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by assignee"
          className={nativeSelectClass}
          value={assignee}
          onChange={(event) => setAssignee(event.target.value)}
        >
          <option value="">Anyone</option>
          <option value="me">Assigned to me</option>
          <option value="unassigned">Unassigned</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name || agent.email}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={unanswered}
            onChange={(event) => setUnanswered(event.target.checked)}
          />
          Unanswered
        </label>
        <Input
          aria-label="Search conversations"
          className="w-48"
          placeholder="Search…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
    </div>
  );

  return (
    <div className="flex min-h-[calc(100vh-9rem)] flex-col space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Unified Inbox</h1>
          <p className="text-sm text-muted-foreground">
            Every channel, one conversation queue. Updates every 5 seconds while this tab is open.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void loadList()}>
          <RefreshCw className="size-4" aria-hidden="true" />
          Refresh
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        {filters}
        <div className="grid min-h-[620px] lg:grid-cols-[minmax(260px,1fr)_minmax(360px,2fr)_minmax(240px,1fr)]">
          {/* Conversation list */}
          <div
            className={`border-r ${selectedId ? "hidden lg:block" : "block"} overflow-y-auto`}
          >
            {listError && <p className="p-4 text-sm text-destructive">{listError}</p>}
            {listLoading && !conversations.length ? (
              <div className="space-y-2 p-3">
                {[0, 1, 2, 3].map((item) => (
                  <Skeleton key={item} className="h-20 w-full" />
                ))}
              </div>
            ) : null}
            {!listLoading && !conversations.length ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                No conversations match these filters.
              </div>
            ) : null}
            {conversations.map((item) => {
              const Icon = channelIcons[item.channel];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`flex w-full gap-3 border-b p-3 text-left transition-colors hover:bg-muted/60 ${
                    item.id === selectedId ? "bg-muted" : ""
                  }`}
                >
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">
                        {item.contact.name || item.contact.phone || item.contact.email || "Unknown contact"}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {relativeTime(item.lastMessageAt)}
                      </span>
                    </span>
                    <span className="mt-1 flex items-center gap-1.5">
                      <Badge variant={statusVariant(item.status)}>{label(item.status)}</Badge>
                      <Badge variant={item.mode === "HUMAN" ? "default" : "outline"}>
                        {item.mode}
                      </Badge>
                      <span className="text-xs text-muted-foreground">{channelLabel(item.channel)}</span>
                      {item.unreadCount > 0 ? (
                        <Badge className="ml-auto">{item.unreadCount}</Badge>
                      ) : null}
                    </span>
                    <span className="mt-1 block truncate text-sm text-muted-foreground">
                      {item.lastMessagePreview || "No messages yet"}
                    </span>
                  </span>
                </button>
              );
            })}
            {page?.hasMore ? (
              <Button
                variant="ghost"
                className="w-full"
                onClick={() => void loadList(page?.nextCursor ?? undefined, true)}
                disabled={listLoading}
              >
                Load more
              </Button>
            ) : null}
          </div>

          {/* Thread */}
          <div className={`flex min-w-0 flex-col ${selectedId ? "block" : "hidden lg:flex"}`}>
            {threadLoading && !detail ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-64 w-full" />
              </div>
            ) : null}
            {!threadLoading && !detail ? (
              <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-muted-foreground">
                Select a conversation to read and reply.
              </div>
            ) : null}
            {detail ? (
              <>
                <div className="flex flex-wrap items-center gap-2 border-b p-3">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="lg:hidden"
                    onClick={() => setSelectedId(null)}
                  >
                    <ArrowLeft className="size-4" aria-hidden="true" />
                  </Button>
                  <span className="flex size-9 items-center justify-center rounded-full bg-muted text-sm font-medium">
                    {initials(detail.contact.name || detail.contact.phone)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      {detail.contact.name || detail.contact.phone || "Unknown contact"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {channelLabel(detail.channel)} · {detail.channelName}
                    </p>
                  </div>
                  <Badge variant={statusVariant(detail.status)}>{label(detail.status)}</Badge>
                  <Badge variant={detail.mode === "HUMAN" ? "default" : "outline"}>
                    {detail.mode}
                  </Badge>
                  <Button size="sm" variant="ghost" onClick={() => void markRead()}>
                    <Check className="size-4" aria-hidden="true" />
                    Mark read
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="xl:hidden"
                    onClick={() => setShowContext((value) => !value)}
                  >
                    <CircleUserRound className="size-4" aria-hidden="true" />
                    Context
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 p-3">
                  <select
                    aria-label="Conversation status"
                    className={nativeSelectClass}
                    value={detail.status}
                    onChange={(event) =>
                      void patchConversation({ status: event.target.value })
                    }
                  >
                    {CONVERSATION_STATUSES.map((item) => (
                      <option key={item} value={item}>
                        {label(item)}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    variant={detail.mode === "HUMAN" ? "secondary" : "outline"}
                    onClick={() =>
                      void patchConversation({
                        mode: detail.mode === "AI" ? "HUMAN" : "AI",
                      })
                    }
                  >
                    {detail.mode === "AI" ? "Take over" : "Return to AI"}
                  </Button>
                  <select
                    aria-label="Assign conversation"
                    className={nativeSelectClass}
                    value={detail.assignedTo?.id ?? "unassigned"}
                    onChange={(event) =>
                      void patchConversation({
                        assignedTo:
                          event.target.value === "unassigned" ? null : event.target.value,
                      })
                    }
                  >
                    <option value="unassigned">Unassigned</option>
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name || agent.email}
                        {agent.id === userId ? " (me)" : ""}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void patchConversation({ assignedTo: userId })}
                  >
                    Assign to me
                  </Button>
                </div>

                <div
                  ref={threadScrollRef}
                  className="max-h-[620px] flex-1 space-y-3 overflow-y-auto p-4"
                >
                  {threadError ? <p className="text-sm text-destructive">{threadError}</p> : null}
                  {olderCursor ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full"
                      disabled={olderLoading}
                      onClick={() => void loadThread(detail.id, olderCursor)}
                    >
                      {olderLoading ? "Loading…" : "Load older messages"}
                    </Button>
                  ) : null}
                  {!detail.messages.length ? (
                    <p className="py-12 text-center text-sm text-muted-foreground">
                      No messages in this conversation yet.
                    </p>
                  ) : null}
                  {detail.messages.map((message) => {
                    const outbound = message.direction === "OUTBOUND";
                    return (
                      <div
                        key={message.id}
                        className={`flex ${outbound ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${
                            outbound
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-foreground"
                          } ${message.optimistic ? "opacity-70" : ""}`}
                        >
                          <div className="mb-1 flex items-center gap-2 text-xs opacity-80">
                            <span>{senderLabel(message)}</span>
                            <span>{new Date(message.createdAt).toLocaleTimeString()}</span>
                            {message.optimistic ? <span>sending…</span> : null}
                          </div>
                          <p className="whitespace-pre-wrap break-words">
                            {message.body || `[${label(message.contentType)}]`}
                          </p>
                          {message.mediaUrl ? (
                            <a
                              href={message.mediaUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 block truncate underline"
                            >
                              {message.mediaUrl}
                            </a>
                          ) : null}
                          {message.deliveryStatus === "FAILED" ? (
                            <div className="mt-2 rounded-md bg-destructive/10 px-2 py-1 text-xs text-destructive">
                              Delivery failed
                              {message.deliveryError ? `: ${message.deliveryError}` : ""}
                            </div>
                          ) : null}
                          {message.deliveryStatus === "SENT" && outbound ? (
                            <div className="mt-1 text-[11px] opacity-70">Delivered</div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="border-t p-3">
                  {composerError ? (
                    <p className="mb-2 text-sm text-destructive">{composerError}</p>
                  ) : null}
                  <Textarea
                    aria-label="Reply message"
                    placeholder="Type a reply… Enter to send, Shift+Enter for a new line"
                    value={draft}
                    maxLength={10_000}
                    onChange={(event) => {
                      setDraft(event.target.value);
                      setComposerError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        void sendReply();
                      }
                    }}
                  />
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      Agent replies are delivered through the channel adapter when the
                      conversation channel is live (Telegram in Phase 4).
                    </p>
                    <Button size="sm" disabled={!draft.trim() || sending} onClick={() => void sendReply()}>
                      <Send className="size-4" aria-hidden="true" />
                      {sending ? "Sending…" : "Send"}
                    </Button>
                  </div>
                </div>
              </>
            ) : null}
          </div>

          {/* Context panel */}
          <div
            className={`overflow-y-auto bg-muted/20 p-4 ${
              showContext ? "block" : "hidden"
            } xl:block`}
          >
            {!detail ? (
              <p className="text-sm text-muted-foreground">Conversation context appears here.</p>
            ) : (
              <div className="space-y-5">
                <section>
                  <h2 className="mb-2 text-sm font-semibold">Contact</h2>
                  <div className="space-y-1 text-sm">
                    <p className="font-medium">
                      {detail.contact.name || "Unnamed channel contact"}
                    </p>
                    <p className="text-muted-foreground">{detail.contact.email || "No email"}</p>
                    <p className="text-muted-foreground">{detail.contact.phone || "No phone"}</p>
                    <Link
                      className="text-sm text-primary underline"
                      href={`/contacts/${detail.contact.id}`}
                    >
                      Open contact
                    </Link>
                  </div>
                </section>
                <section>
                  <h2 className="mb-2 text-sm font-semibold">Channel identities</h2>
                  <div className="space-y-2">
                    {detail.contact.identities.length ? (
                      detail.contact.identities.map((identity, index) => (
                        <div key={`${identity.channel}-${index}`} className="text-xs">
                          <Badge variant="outline">{channelLabel(identity.channel)}</Badge>
                          <p className="mt-1 break-all text-muted-foreground">
                            {identity.username
                              ? `@${identity.username} · ${identity.externalId}`
                              : identity.externalId}
                          </p>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-muted-foreground">No identities recorded.</p>
                    )}
                  </div>
                </section>
                <section>
                  <h2 className="mb-2 text-sm font-semibold">Leads</h2>
                  {detail.contact.leads.length ? (
                    <div className="space-y-2">
                      {detail.contact.leads.map((lead) => (
                        <div key={lead.id} className="rounded-lg border bg-card p-2 text-xs">
                          <p className="font-medium">{lead.name || label(lead.category)}</p>
                          <p className="text-muted-foreground">{label(lead.status)}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">No leads for this contact.</p>
                  )}
                </section>
                <section>
                  <h2 className="mb-2 text-sm font-semibold">Events</h2>
                  <ol className="space-y-2 text-xs text-muted-foreground">
                    {detail.events.length ? (
                      detail.events.map((event) => (
                        <li key={event.id} className="border-l-2 border-border pl-2">
                          <p>{eventSummary(event)}</p>
                          <p>{relativeTime(event.createdAt)}</p>
                        </li>
                      ))
                    ) : (
                      <li>No events yet.</li>
                    )}
                  </ol>
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
