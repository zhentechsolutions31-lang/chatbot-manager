"use client";

import { LoaderCircle, PlugZap } from "lucide-react";
import { useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch } from "@/lib/client-api";
import type { AISettingsView } from "@/modules/ai/ai.settings.types";

type TestState = {
  status: "idle" | "loading" | "ok" | "fail";
  message?: string;
};

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring/50";

export function AISettingsForm({ initial }: { initial: AISettingsView }) {
  const [config, setConfig] = useState(initial.config);
  const [providers] = useState(initial.providers);
  const [apiKeys, setApiKeys] = useState<Record<string, string>>({});
  const [clearedKeys, setClearedKeys] = useState<Set<string>>(new Set());
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [saving, setSaving] = useState(false);

  function patchConfig<K extends keyof typeof config>(
    key: K,
    value: (typeof config)[K],
  ) {
    setConfig((current) => ({ ...current, [key]: value }));
  }

  function providerModel(providerId: string) {
    return config.providerModels[providerId] ?? "";
  }

  function setProviderModel(providerId: string, value: string) {
    setConfig((current) => ({
      ...current,
      providerModels: { ...current.providerModels, [providerId]: value },
    }));
  }

  async function save() {
    setSaving(true);
    try {
      const keys: Record<string, string | null> = {};
      for (const provider of providers) {
        if (clearedKeys.has(provider.id)) {
          keys[provider.id] = null;
        } else if (apiKeys[provider.id]?.trim()) {
          keys[provider.id] = apiKeys[provider.id].trim();
        }
      }

      const response = await apiFetch<{ data: AISettingsView }>(
        "/api/settings/ai",
        {
          method: "PATCH",
          body: JSON.stringify({
            ...config,
            providerModels: Object.fromEntries(
              Object.entries(config.providerModels).filter(([, value]) =>
                value.trim(),
              ),
            ),
            ...(Object.keys(keys).length ? { apiKeys: keys } : {}),
          }),
        },
      );
      setConfig(response.data.config);
      setApiKeys({});
      setClearedKeys(new Set());
      toast.success("AI settings saved.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not save AI settings.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function testProvider(providerId: string) {
    setTests((current) => ({
      ...current,
      [providerId]: { status: "loading" },
    }));
    try {
      const response = await apiFetch<{
        data: {
          ok: boolean;
          health: { ok: boolean; latencyMs?: number; detail?: string };
          chat: { ok: boolean; text?: string; model?: string; latencyMs?: number; error?: string };
        };
      }>("/api/settings/ai/test", {
        method: "POST",
        body: JSON.stringify({
          providerId,
          ...(providerModel(providerId)
            ? { model: providerModel(providerId) }
            : {}),
        }),
      });
      const result = response.data;
      if (result.ok) {
        setTests((current) => ({
          ...current,
          [providerId]: {
            status: "ok",
            message: `Healthy in ${result.health.latencyMs ?? "?"} ms · replied "${result.chat.text ?? ""}" via ${result.chat.model ?? "model"} in ${result.chat.latencyMs ?? "?"} ms`,
          },
        }));
      } else {
        setTests((current) => ({
          ...current,
          [providerId]: {
            status: "fail",
            message:
              result.health.detail ??
              result.chat.error ??
              "Connection test failed",
          },
        }));
      }
    } catch (error) {
      setTests((current) => ({
        ...current,
        [providerId]: {
          status: "fail",
          message: error instanceof Error ? error.message : "Test failed",
        },
      }));
    }
  }

  const selectableProviders = providers;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Engine behaviour</CardTitle>
          <CardDescription>
            The AI pipeline runs only when enabled and a provider is reachable.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={config.isEnabled}
              onChange={(event) => patchConfig("isEnabled", event.target.checked)}
              className="size-4 rounded border-input"
            />
            Enable AI replies
          </label>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="provider">Primary provider</Label>
              <select
                id="provider"
                className={selectClass}
                value={config.providerId}
                onChange={(event) => patchConfig("providerId", event.target.value)}
              >
                {selectableProviders.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="fallback">Fallback provider</Label>
              <select
                id="fallback"
                className={selectClass}
                value={config.fallbackProviderId ?? ""}
                onChange={(event) =>
                  patchConfig("fallbackProviderId", event.target.value || null)
                }
              >
                <option value="">None</option>
                {selectableProviders
                  .filter((provider) => provider.id !== config.providerId)
                  .map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="embedding">Embedding provider</Label>
              <select
                id="embedding"
                className={selectClass}
                value={config.embeddingProviderId ?? ""}
                onChange={(event) =>
                  patchConfig("embeddingProviderId", event.target.value || null)
                }
              >
                <option value="">Automatic</option>
                {selectableProviders
                  .filter((provider) => provider.supportsEmbeddings)
                  .map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="chatModel">Chat model</Label>
              <Input
                id="chatModel"
                value={config.chatModel}
                onChange={(event) => patchConfig("chatModel", event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="embeddingModel">Embedding model</Label>
              <Input
                id="embeddingModel"
                value={config.embeddingModel}
                onChange={(event) =>
                  patchConfig("embeddingModel", event.target.value)
                }
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="responseMode">Response mode</Label>
            <Select
              value={config.responseMode}
              onValueChange={(value) => {
                if (value) {
                  patchConfig("responseMode", value as typeof config.responseMode);
                }
              }}
            >
              <SelectTrigger id="responseMode" className="max-w-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AUTO">AUTO — AI replies immediately</SelectItem>
                <SelectItem value="DRAFT">
                  DRAFT — generate and store the reply without channel send
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="temperature">Temperature</Label>
              <Input
                id="temperature"
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={config.temperature}
                onChange={(event) =>
                  patchConfig("temperature", Number(event.target.value))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="maxTokens">Max reply tokens</Label>
              <Input
                id="maxTokens"
                type="number"
                min={50}
                max={4000}
                value={config.maxTokens}
                onChange={(event) =>
                  patchConfig("maxTokens", Number(event.target.value))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="historyLimit">History messages</Label>
              <Input
                id="historyLimit"
                type="number"
                min={0}
                max={100}
                value={config.historyLimit}
                onChange={(event) =>
                  patchConfig("historyLimit", Number(event.target.value))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="topKChunks">Knowledge chunks (top K)</Label>
              <Input
                id="topKChunks"
                type="number"
                min={1}
                max={20}
                value={config.topKChunks}
                onChange={(event) =>
                  patchConfig("topKChunks", Number(event.target.value))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="minSimilarity">Minimum similarity</Label>
              <Input
                id="minSimilarity"
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={config.minSimilarity}
                onChange={(event) =>
                  patchConfig("minSimilarity", Number(event.target.value))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="handoverThreshold">Low-confidence handover below</Label>
              <Input
                id="handoverThreshold"
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={config.handoverConfidenceThreshold}
                onChange={(event) =>
                  patchConfig(
                    "handoverConfidenceThreshold",
                    Number(event.target.value),
                  )
                }
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={config.autoHandoverOnLowConfidence}
              onChange={(event) =>
                patchConfig("autoHandoverOnLowConfidence", event.target.checked)
              }
              className="size-4 rounded border-input"
            />
            Escalate complex, ungrounded questions to a human
          </label>

          <div className="space-y-2">
            <Label htmlFor="systemPrompt">System prompt</Label>
            <Textarea
              id="systemPrompt"
              rows={16}
              value={config.systemPrompt ?? ""}
              onChange={(event) => patchConfig("systemPrompt", event.target.value)}
              className="font-mono text-xs"
            />
            <p className="text-xs text-muted-foreground">
              The guardrail block and live services catalogue are always appended
              by the engine, so they cannot be edited away here.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Providers & API keys</CardTitle>
          <CardDescription>
            Keys are write-only. A saved key is shown only as a masked hint.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {providers.map((provider) => {
            const test = tests[provider.id] ?? { status: "idle" as const };
            return (
              <div
                key={provider.id}
                className="space-y-3 rounded-lg border p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{provider.name}</span>
                    <Badge variant="outline">{provider.type}</Badge>
                    {provider.hasApiKey ? (
                      <Badge variant="secondary">
                        {provider.keyHint ?? "key set"}
                      </Badge>
                    ) : (
                      <Badge variant="destructive">no key</Badge>
                    )}
                    {!provider.isActive ? (
                      <Badge variant="outline">inactive row</Badge>
                    ) : null}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => testProvider(provider.id)}
                    disabled={test.status === "loading"}
                  >
                    {test.status === "loading" ? (
                      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <PlugZap aria-hidden="true" />
                    )}
                    Test connection
                  </Button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor={`model-${provider.id}`}>
                      Model override (optional)
                    </Label>
                    <Input
                      id={`model-${provider.id}`}
                      placeholder={provider.model}
                      value={providerModel(provider.id)}
                      onChange={(event) =>
                        setProviderModel(provider.id, event.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`key-${provider.id}`}>
                      {provider.type === "OLLAMA"
                        ? "Local endpoint needs no API key"
                        : `API key${provider.envKey ? ` (env fallback: ${provider.envKey})` : ""}`}
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        id={`key-${provider.id}`}
                        type="password"
                        autoComplete="off"
                        placeholder={
                          clearedKeys.has(provider.id)
                            ? "Will be cleared on save"
                            : provider.hasApiKey
                              ? "Enter a new key to replace the saved one"
                              : "Paste the provider API key"
                        }
                        value={apiKeys[provider.id] ?? ""}
                        disabled={provider.type === "OLLAMA"}
                        onChange={(event) =>
                          setApiKeys((current) => ({
                            ...current,
                            [provider.id]: event.target.value,
                          }))
                        }
                      />
                      {provider.hasApiKey && provider.type !== "OLLAMA" ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setClearedKeys((current) => {
                              const next = new Set(current);
                              if (next.has(provider.id)) {
                                next.delete(provider.id);
                              } else {
                                next.add(provider.id);
                              }
                              return next;
                            })
                          }
                        >
                          {clearedKeys.has(provider.id) ? "Keep" : "Clear"}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>

                {test.status !== "idle" ? (
                  <p
                    className={
                      test.status === "ok"
                        ? "text-xs text-emerald-600 dark:text-emerald-400"
                        : test.status === "fail"
                          ? "text-xs text-destructive"
                          : "text-xs text-muted-foreground"
                    }
                  >
                    {test.status === "loading" ? "Testing…" : test.message}
                  </p>
                ) : null}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Button type="button" onClick={save} disabled={saving}>
        {saving ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : null}
        {saving ? "Saving…" : "Save AI settings"}
      </Button>
    </div>
  );
}
