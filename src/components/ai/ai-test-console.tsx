"use client";

import { LoaderCircle, RotateCcw, Send, Sparkles } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch } from "@/lib/client-api";

export type TestProviderOption = {
  id: string;
  name: string;
  type: string;
  model: string;
  configured: boolean;
};

type KnowledgeChunkView = {
  id: string;
  title: string;
  type: string;
  score: number;
  content: string;
};

type ExtractionView = {
  intent?: string;
  leadCategory?: string | null;
  handoverRequested?: boolean;
  confidence?: number;
  extractedFields?: Record<string, unknown>;
};

type LeadView = {
  leadId?: string | null;
  created?: boolean;
  qualified?: boolean;
};

type TestResult = {
  status: "replied" | "skipped" | "failed" | "handover";
  reason?: string;
  conversationId: string;
  reply: string | null;
  provider: string | null;
  model: string | null;
  latencyMs: number | null;
  usedFallback: boolean;
  intent: ExtractionView | null;
  extraction: ExtractionView | null;
  lead: LeadView | null;
  handover: boolean;
  knowledgeChunks: KnowledgeChunkView[];
  error: string | null;
  session: { conversationId: string; contactId: string; channelId: string };
};

type Turn = {
  role: "customer" | "ai";
  text: string;
  meta?: string;
  status?: TestResult["status"];
};

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring/50";

function formatNumber(value: number | null) {
  return value === null ? "—" : `${value} ms`;
}

export function AITestConsole({
  providers,
  primaryProviderId,
  enabled,
}: {
  providers: TestProviderOption[];
  primaryProviderId: string;
  enabled: boolean;
}) {
  const [providerId, setProviderId] = useState(primaryProviderId);
  const [model, setModel] = useState("");
  const [message, setMessage] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [lastResult, setLastResult] = useState<TestResult | null>(null);
  const [sending, setSending] = useState(false);
  const [resetting, setResetting] = useState(false);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim();
    if (!text) {
      return;
    }
    setSending(true);
    setMessage("");
    setTurns((current) => [...current, { role: "customer", text }]);
    try {
      const response = await apiFetch<{ data: TestResult }>("/api/ai/test", {
        method: "POST",
        body: JSON.stringify({
          message: text,
          conversationId,
          providerId: providerId || null,
          model: model.trim() || null,
        }),
      });
      const result = response.data;
      setConversationId(result.session.conversationId);
      setLastResult(result);
      setTurns((current) => [
        ...current,
        {
          role: "ai",
          text:
            result.reply ??
            (result.status === "failed"
              ? `AI call failed: ${result.error ?? "unknown error"}`
              : `No reply: ${result.reason ?? result.status}`),
          status: result.status,
          meta: [
            result.provider && result.model
              ? `${result.provider}/${result.model}`
              : null,
            formatNumber(result.latencyMs),
            result.usedFallback ? "fallback" : null,
            result.handover ? "handover" : null,
          ]
            .filter(Boolean)
            .join(" · "),
        },
      ]);
      if (result.status === "failed") {
        toast.error(result.error ?? "The AI provider call failed.");
      }
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : "The test message failed.";
      setTurns((current) => [
        ...current,
        { role: "ai", text: detail, status: "failed" },
      ]);
      toast.error(detail);
    } finally {
      setSending(false);
    }
  }

  async function reset() {
    setResetting(true);
    try {
      const response = await apiFetch<{
        data: { conversationId: string; contactId: string; channelId: string };
      }>("/api/ai/test", { method: "DELETE" });
      setConversationId(response.data.conversationId);
      setTurns([]);
      setLastResult(null);
      toast.success("Started a fresh sandbox conversation.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not reset the sandbox.",
      );
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]">
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Sandbox conversation</CardTitle>
            <CardDescription>
              Messages run through the real pipeline as a test contact. Test
              conversations never appear in the inbox, contact, lead or overview data.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="test-provider">Provider</Label>
                <select
                  id="test-provider"
                  className={selectClass}
                  value={providerId}
                  onChange={(event) => setProviderId(event.target.value)}
                >
                  {providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name} ({provider.model})
                      {provider.configured ? "" : " — not configured"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="test-model">Model override (optional)</Label>
                <Input
                  id="test-model"
                  placeholder={providers.find((item) => item.id === providerId)?.model}
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                />
              </div>
            </div>

            {!enabled ? (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                AI is disabled in Settings → AI engine. The pipeline will skip
                replies until it is enabled.
              </p>
            ) : null}

            <div className="min-h-72 space-y-3 rounded-lg border p-3">
              {turns.length === 0 ? (
                <div className="flex h-64 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                  <Sparkles className="size-6" aria-hidden="true" />
                  <p>
                    Ask a question as a customer would. Try a pricing question, a
                    service inquiry, or ask for a human.
                  </p>
                </div>
              ) : (
                turns.map((turn, index) => (
                  <div
                    key={`${turn.role}-${index}`}
                    className={
                      turn.role === "customer"
                        ? "ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm text-primary-foreground"
                        : "mr-auto max-w-[85%] space-y-1 rounded-2xl rounded-bl-sm bg-muted px-3 py-2 text-sm"
                    }
                  >
                    <p className="whitespace-pre-wrap">{turn.text}</p>
                    {turn.role === "ai" && (turn.meta || turn.status) ? (
                      <div className="flex flex-wrap items-center gap-1.5 text-[0.7rem] text-muted-foreground">
                        {turn.status ? (
                          <Badge
                            variant={
                              turn.status === "replied"
                                ? "secondary"
                                : turn.status === "failed"
                                  ? "destructive"
                                  : "outline"
                            }
                          >
                            {turn.status}
                          </Badge>
                        ) : null}
                        {turn.meta ? <span>{turn.meta}</span> : null}
                      </div>
                    ) : null}
                  </div>
                ))
              )}
              {sending ? <Skeleton className="h-16 w-2/3" /> : null}
            </div>

            <form onSubmit={send} className="space-y-2">
              <Label htmlFor="test-message">Customer message</Label>
              <Textarea
                id="test-message"
                rows={3}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                placeholder="I need a mobile app for my shop, budget around $2,000, need it in 2 months. My email is ali@example.com"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {conversationId
                    ? `Sandbox thread ${conversationId.slice(0, 10)}…`
                    : "A sandbox thread is created with the first message."}
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={reset}
                    disabled={resetting || sending}
                  >
                    {resetting ? (
                      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <RotateCcw aria-hidden="true" />
                    )}
                    New conversation
                  </Button>
                  <Button type="submit" disabled={sending || !message.trim()}>
                    {sending ? (
                      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send aria-hidden="true" />
                    )}
                    Send
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Pipeline evidence</CardTitle>
            <CardDescription>
              What this call retrieved and extracted, straight from the pipeline result.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {!lastResult ? (
              <p className="text-sm text-muted-foreground">
                Send a message to inspect provider, model, latency, retrieval and
                extraction output.
              </p>
            ) : (
              <>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <dt className="text-muted-foreground">Status</dt>
                  <dd className="font-medium">{lastResult.status}</dd>
                  <dt className="text-muted-foreground">Provider</dt>
                  <dd className="font-medium">{lastResult.provider ?? "—"}</dd>
                  <dt className="text-muted-foreground">Model</dt>
                  <dd className="truncate font-medium">{lastResult.model ?? "—"}</dd>
                  <dt className="text-muted-foreground">Latency</dt>
                  <dd className="font-medium">{formatNumber(lastResult.latencyMs)}</dd>
                  <dt className="text-muted-foreground">Fallback used</dt>
                  <dd className="font-medium">{lastResult.usedFallback ? "yes" : "no"}</dd>
                  <dt className="text-muted-foreground">Handover</dt>
                  <dd className="font-medium">{lastResult.handover ? "yes" : "no"}</dd>
                </dl>

                {lastResult.error ? (
                  <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    {lastResult.error}
                  </p>
                ) : null}
                {lastResult.reason ? (
                  <p className="text-xs text-muted-foreground">{lastResult.reason}</p>
                ) : null}

                <div className="space-y-2">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Retrieved chunks ({lastResult.knowledgeChunks.length})
                  </p>
                  {lastResult.knowledgeChunks.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      None passed the similarity threshold.
                    </p>
                  ) : (
                    lastResult.knowledgeChunks.map((chunk) => (
                      <div
                        key={chunk.id}
                        className="space-y-1 rounded-lg border p-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{chunk.title}</span>
                          <Badge variant="outline">
                            {chunk.score.toFixed(3)}
                          </Badge>
                        </div>
                        <p className="line-clamp-4 text-muted-foreground">
                          {chunk.content}
                        </p>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Extraction
                  </p>
                  <pre className="max-h-72 overflow-auto rounded-lg bg-muted p-2 text-[0.7rem] leading-relaxed">
                    {JSON.stringify(
                      {
                        intent: lastResult.intent,
                        extraction: lastResult.extraction,
                        lead: lastResult.lead,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
