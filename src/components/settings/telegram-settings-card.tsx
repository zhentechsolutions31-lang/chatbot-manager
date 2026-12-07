"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  LoaderCircle,
  PlugZap,
  RefreshCcw,
  Send,
  Unplug,
} from "lucide-react";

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
import { apiFetch } from "@/lib/client-api";

type TelegramSettings = {
  channelId: string;
  status: "INACTIVE" | "CONNECTING" | "CONNECTED" | "ERROR" | "ACTIVE";
  isActive: boolean;
  botUsername: string | null;
  botId: string | null;
  externalId: string | null;
  webhookUrl: string | null;
  webhookTarget: string;
  publicUrlReady: boolean;
  botLink: string | null;
  hasToken: boolean;
  adminChatIds: string[];
  lastError: string | null;
  updatedAt: string | null;
};

type LinkCode = {
  code: string;
  expiresAt: string;
  botUsername: string | null;
};

function statusBadge(status: TelegramSettings["status"] | "NOT_CONFIGURED") {
  if (status === "CONNECTED" || status === "ACTIVE") return <Badge>CONNECTED</Badge>;
  if (status === "ERROR") return <Badge variant="destructive">ERROR</Badge>;
  if (status === "CONNECTING") return <Badge variant="secondary">CONNECTING</Badge>;
  if (status === "NOT_CONFIGURED") return <Badge variant="outline">NOT CONFIGURED</Badge>;
  return <Badge variant="outline">INACTIVE</Badge>;
}

export function TelegramSettingsCard({
  initial,
}: {
  initial: TelegramSettings | null;
}) {
  const [settings, setSettings] = useState<TelegramSettings | null>(initial);
  const [botToken, setBotToken] = useState("");
  const [busy, setBusy] = useState<
    "save" | "test" | "webhook" | "disconnect" | "link" | null
  >(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    detail: string;
  } | null>(null);
  const [linkCode, setLinkCode] = useState<LinkCode | null>(null);

  const setFromResponse = (data: TelegramSettings | null) => {
    setSettings(data);
  };

  const connect = async () => {
    if (!botToken.trim()) {
      toast.error("Paste a bot token from BotFather first");
      return;
    }
    setBusy("save");
    try {
      const res = await apiFetch<{ data: TelegramSettings }>(
        "/api/settings/channels/telegram",
        {
          method: "PATCH",
          body: JSON.stringify({ botToken: botToken.trim() }),
        },
      );
      setFromResponse(res.data);
      setBotToken("");
      setTestResult({ ok: true, detail: `Connected as @${res.data.botUsername}` });
      toast.success(`Telegram connected as @${res.data.botUsername}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Connection failed";
      setTestResult({ ok: false, detail: message });
      toast.error(message);
    } finally {
      setBusy(null);
    }
  };

  const testConnection = async () => {
    setBusy("test");
    try {
      const res = await apiFetch<{
        data: { ok: boolean; botUsername?: string | null; error?: string };
      }>("/api/settings/channels/telegram/test", { method: "POST" });
      const detail = res.data.ok
        ? `Bot reachable as @${res.data.botUsername ?? "unknown"}`
        : res.data.error ?? "Test failed";
      setTestResult({ ok: res.data.ok, detail });
      if (res.data.ok) toast.success(detail);
      else toast.error(detail);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Test failed";
      setTestResult({ ok: false, detail: message });
      toast.error(message);
    } finally {
      setBusy(null);
    }
  };

  const reRegisterWebhook = async () => {
    setBusy("webhook");
    try {
      const res = await apiFetch<{ data: TelegramSettings }>(
        "/api/settings/channels/telegram/webhook",
        { method: "POST" },
      );
      setFromResponse(res.data);
      toast.success("Webhook re-registered");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Webhook registration failed");
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    if (!confirm("Disconnect Telegram? This removes the stored bot token and webhook.")) {
      return;
    }
    setBusy("disconnect");
    try {
      const res = await apiFetch<{ data: TelegramSettings | null }>(
        "/api/settings/channels/telegram/disconnect",
        { method: "POST" },
      );
      setFromResponse(res.data);
      setTestResult(null);
      setLinkCode(null);
      toast.success("Telegram disconnected");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Disconnect failed");
    } finally {
      setBusy(null);
    }
  };

  const generateLinkCode = async () => {
    setBusy("link");
    try {
      const res = await apiFetch<{ data: LinkCode }>(
        "/api/settings/channels/telegram/link-code",
        { method: "POST" },
      );
      setLinkCode(res.data);
      toast.success("Link code generated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not generate code");
    } finally {
      setBusy(null);
    }
  };

  const removeChat = async (chatId: string) => {
    setBusy("link");
    try {
      const res = await apiFetch<{ data: TelegramSettings }>(
        "/api/settings/channels/telegram/admin-chats",
        { method: "POST", body: JSON.stringify({ chatId }) },
      );
      setFromResponse(res.data);
      toast.success("Admin chat removed");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove chat");
    } finally {
      setBusy(null);
    }
  };

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Copy failed");
    }
  };

  const status = settings?.status ?? "NOT_CONFIGURED";

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <Send className="size-4" />
              Telegram
            </CardTitle>
            <CardDescription>
              Connect a BotFather bot. The token is stored encrypted and never shown
              back to the browser.
            </CardDescription>
          </div>
          {statusBadge(status)}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-lg border p-3">
            <div className="text-muted-foreground">Bot</div>
            <div className="font-medium">
              {settings?.botUsername ? `@${settings.botUsername}` : "Not connected"}
            </div>
          </div>
          <div className="rounded-lg border p-3">
            <div className="text-muted-foreground">Webhook</div>
            <div className="truncate font-medium">
              {settings?.webhookUrl || settings?.webhookTarget || "—"}
            </div>
          </div>
        </div>

        {settings?.lastError ? (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>{settings.lastError}</span>
          </div>
        ) : null}

        {!settings?.publicUrlReady && settings ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            Telegram requires a public <strong>HTTPS</strong> webhook URL. Set{" "}
            <code>TELEGRAM_WEBHOOK_BASE_URL</code> to your tunnel/public URL, then
            re-register the webhook. Current target:{" "}
            <code className="break-all">{settings.webhookTarget}</code>
          </div>
        ) : null}

        <div className="space-y-2">
          <Label htmlFor="telegram-token">Bot token</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="telegram-token"
              type="password"
              autoComplete="off"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder={
                settings?.hasToken ? "Paste a new token to rotate it" : "123456:ABC..."
              }
            />
            <Button onClick={connect} disabled={busy !== null}>
              {busy === "save" ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <PlugZap className="size-4" />
              )}
              {settings?.hasToken ? "Save & reconnect" : "Connect"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Create a bot with BotFather, copy the token, then connect. The token is
            write-only in this UI.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={testConnection} disabled={busy !== null || !settings?.hasToken}>
            {busy === "test" ? <LoaderCircle className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
            Test connection
          </Button>
          <Button variant="outline" onClick={reRegisterWebhook} disabled={busy !== null || !settings?.hasToken}>
            {busy === "webhook" ? <LoaderCircle className="size-4 animate-spin" /> : <RefreshCcw className="size-4" />}
            Re-register webhook
          </Button>
          <Button variant="outline" onClick={disconnect} disabled={busy !== null || !settings?.hasToken}>
            {busy === "disconnect" ? <LoaderCircle className="size-4 animate-spin" /> : <Unplug className="size-4" />}
            Disconnect
          </Button>
        </div>

        {testResult ? (
          <div
            className={`rounded-lg border p-3 text-sm ${
              testResult.ok
                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                : "border-destructive/30 bg-destructive/5 text-destructive"
            }`}
          >
            {testResult.detail}
          </div>
        ) : null}

        <div className="space-y-3 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium">Admin notifications</div>
              <div className="text-xs text-muted-foreground">
                Generate a one-time code, then send <code>/link &lt;code&gt;</code> to
                the bot from your Telegram account.
              </div>
            </div>
            <Button variant="outline" onClick={generateLinkCode} disabled={busy !== null || !settings?.hasToken}>
              {busy === "link" ? <LoaderCircle className="size-4 animate-spin" /> : <Copy className="size-4" />}
              Generate link code
            </Button>
          </div>

          {linkCode ? (
            <div className="rounded-md bg-muted p-3 text-sm">
              <div>
                Send this to {linkCode.botUsername ? `@${linkCode.botUsername}` : "the bot"}:{" "}
                <button
                  type="button"
                  className="font-mono font-semibold underline underline-offset-2"
                  onClick={() => copy(`/link ${linkCode.code}`, "Link command")}
                >
                  /link {linkCode.code}
                </button>
              </div>
              <div className="text-xs text-muted-foreground">
                Expires {new Date(linkCode.expiresAt).toLocaleString()}
              </div>
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="text-xs font-medium text-muted-foreground">
              Linked admin chat IDs
            </div>
            {settings?.adminChatIds.length ? (
              <div className="flex flex-wrap gap-2">
                {settings.adminChatIds.map((chatId) => (
                  <div
                    key={chatId}
                    className="flex items-center gap-2 rounded-md border px-2 py-1 text-xs"
                  >
                    <span className="font-mono">{chatId}</span>
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() => removeChat(chatId)}
                      disabled={busy !== null}
                    >
                      remove
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">
                No admin chats linked yet. Qualified leads and handover requests will
                still create in-app notification rows.
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
