"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/client-api";

export function DevSampleButton() {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function generate() {
    setLoading(true);
    setMessage(null);
    try {
      const result = await apiFetch<{
        data: { label: string; contacts: number; conversations: number; leads: number };
      }>("/api/dev/sample-conversations", { method: "POST" });
      setMessage(`Added ${result.data.conversations} sample conversations.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not add sample data");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" variant="outline" disabled={loading} onClick={() => void generate()}>
        {loading ? "Adding…" : "Add dev sample data"}
      </Button>
      {message ? <span className="text-xs text-muted-foreground">{message}</span> : null}
    </div>
  );
}
