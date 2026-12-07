"use client";

import { LoaderCircle, Plus, RefreshCw, Trash2 } from "lucide-react";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch } from "@/lib/client-api";

const TYPES = [
  "COMPANY",
  "SERVICE",
  "PRICING",
  "FAQ",
  "POLICY",
  "PORTFOLIO",
  "OTHER",
] as const;

type KnowledgeType = (typeof TYPES)[number];
type KnowledgeStatus = "PROCESSING" | "READY" | "FAILED";

export type KnowledgeRow = {
  id: string;
  title: string;
  type: KnowledgeType;
  sourceType: string;
  content: string;
  isActive: boolean;
  status: KnowledgeStatus;
  chunkCount: number;
  embeddingProvider: string | null;
  embeddingModel: string | null;
  indexedAt: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

type FormState = {
  title: string;
  content: string;
  type: KnowledgeType;
  isActive: boolean;
};

const emptyForm: FormState = {
  title: "",
  content: "",
  type: "FAQ",
  isActive: true,
};

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring/50";

function statusBadge(status: KnowledgeStatus) {
  if (status === "READY") {
    return <Badge variant="secondary">READY</Badge>;
  }
  if (status === "FAILED") {
    return <Badge variant="destructive">FAILED</Badge>;
  }
  return <Badge variant="outline">PROCESSING</Badge>;
}

export function KnowledgeClient({
  initialDocuments,
  isAdmin,
}: {
  initialDocuments: KnowledgeRow[];
  isAdmin: boolean;
}) {
  const [documents, setDocuments] = useState(initialDocuments);
  const [loading, setLoading] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const response = await apiFetch<{ data: KnowledgeRow[] }>("/api/knowledge");
      setDocuments(response.data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load documents.");
    } finally {
      setLoading(false);
    }
  }

  function openCreate() {
    setEditingId(null);
    setForm(emptyForm);
    setDialogOpen(true);
  }

  function openEdit(document: KnowledgeRow) {
    setEditingId(document.id);
    setForm({
      title: document.title,
      content: document.content,
      type: document.type,
      isActive: document.isActive,
    });
    setDialogOpen(true);
  }

  async function submit() {
    if (!form.title.trim() || form.content.trim().length < 20) {
      toast.error("Add a title and at least a short paragraph of content.");
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await apiFetch(`/api/knowledge/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify(form),
        });
        toast.success("Document updated and re-indexed.");
      } else {
        await apiFetch("/api/knowledge", {
          method: "POST",
          body: JSON.stringify(form),
        });
        toast.success("Document created and indexed.");
      }
      setDialogOpen(false);
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save document.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(document: KnowledgeRow) {
    try {
      await apiFetch(`/api/knowledge/${document.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !document.isActive }),
      });
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update document.");
    }
  }

  async function remove(document: KnowledgeRow) {
    if (!window.confirm(`Delete "${document.title}" and its embeddings?`)) {
      return;
    }
    try {
      await apiFetch(`/api/knowledge/${document.id}`, { method: "DELETE" });
      toast.success("Document deleted.");
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete document.");
    }
  }

  async function reindex(document: KnowledgeRow) {
    try {
      await apiFetch(`/api/knowledge/${document.id}`, { method: "POST" });
      toast.success("Re-indexing started.");
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not re-index document.");
    }
  }

  async function reindexAll() {
    setReindexing(true);
    try {
      const response = await apiFetch<{
        data: { total: number; indexed: number; failed: number };
      }>("/api/knowledge/reindex", { method: "POST" });
      toast.success(
        `Re-indexed ${response.data.indexed}/${response.data.total} documents` +
          (response.data.failed ? ` (${response.data.failed} failed)` : "."),
      );
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not rebuild the index.");
    } finally {
      setReindexing(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {documents.length} document{documents.length === 1 ? "" : "s"} ·{" "}
          {documents.filter((document) => document.isActive).length} active in retrieval
        </p>
        {isAdmin ? (
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={reindexAll}
              disabled={reindexing}
            >
              {reindexing ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw aria-hidden="true" />
              )}
              Rebuild index
            </Button>
            <Button type="button" onClick={openCreate}>
              <Plus aria-hidden="true" />
              New document
            </Button>
          </div>
        ) : null}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Indexed knowledge</CardTitle>
          <CardDescription>
            Only active, successfully indexed documents are retrieved for AI answers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <Skeleton className="h-40 w-full" />
          ) : documents.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No knowledge documents yet. Add company facts, service details and FAQs.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Title</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Chunks</TableHead>
                    <TableHead>Embedding</TableHead>
                    <TableHead>Active</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {documents.map((document) => (
                    <TableRow key={document.id}>
                      <TableCell>
                        <button
                          type="button"
                          className="text-left font-medium hover:underline"
                          onClick={() => openEdit(document)}
                        >
                          {document.title}
                        </button>
                        {document.error ? (
                          <p className="mt-1 max-w-xs truncate text-xs text-destructive">
                            {document.error}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{document.type}</Badge>
                      </TableCell>
                      <TableCell>{statusBadge(document.status)}</TableCell>
                      <TableCell>{document.chunkCount}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {document.embeddingProvider && document.embeddingModel
                          ? `${document.embeddingProvider}/${document.embeddingModel}`
                          : "not indexed"}
                      </TableCell>
                      <TableCell>
                        <Badge variant={document.isActive ? "default" : "outline"}>
                          {document.isActive ? "active" : "inactive"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          {isAdmin ? (
                            <>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => toggleActive(document)}
                              >
                                {document.isActive ? "Deactivate" : "Activate"}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label="Re-index document"
                                onClick={() => reindex(document)}
                              >
                                <RefreshCw />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label="Delete document"
                                onClick={() => remove(document)}
                              >
                                <Trash2 />
                              </Button>
                            </>
                          ) : (
                            <span className="text-xs text-muted-foreground">read only</span>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editingId ? "Edit knowledge document" : "New knowledge document"}
            </DialogTitle>
            <DialogDescription>
              Content is chunked and embedded with the configured embedding provider.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
              <div className="space-y-2">
                <Label htmlFor="kb-title">Title</Label>
                <Input
                  id="kb-title"
                  value={form.title}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, title: event.target.value }))
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="kb-type">Type</Label>
                <select
                  id="kb-type"
                  className={selectClass}
                  value={form.type}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      type: event.target.value as KnowledgeType,
                    }))
                  }
                >
                  {TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="kb-content">Content</Label>
              <Textarea
                id="kb-content"
                rows={14}
                className="font-mono text-xs"
                value={form.content}
                onChange={(event) =>
                  setForm((current) => ({ ...current, content: event.target.value }))
                }
                placeholder="Paste factual business content, service details, policies or FAQs. No invented prices."
              />
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(event) =>
                  setForm((current) => ({ ...current, isActive: event.target.checked }))
                }
                className="size-4 rounded border-input"
              />
              Active in retrieval
            </label>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button type="button" onClick={submit} disabled={saving}>
              {saving ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              ) : null}
              {saving ? "Saving…" : "Save document"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
