"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, query } from "@/lib/client-api";
import {
  CHANNELS,
  LEAD_CATEGORIES,
  LEAD_PRIORITIES,
  LEAD_STATUSES,
  label,
} from "@/lib/options";

const leadFormSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.union([z.string().email(), z.literal("")]),
  phone: z.string().trim().max(40),
  contactId: z.string(),
  conversationId: z.string(),
  category: z.enum(LEAD_CATEGORIES),
  status: z.enum(LEAD_STATUSES),
  priority: z.enum(LEAD_PRIORITIES),
  projectType: z.string().trim().max(160),
  description: z.string().trim().max(4000),
  budget: z
    .string()
    .trim()
    .refine((value) => value === "" || /^\d{1,10}(\.\d{1,2})?$/.test(value), {
      message: "Use a positive amount with at most 2 decimals",
    }),
  budgetCurrency: z
    .string()
    .trim()
    .refine((value) => value === "" || /^[A-Z]{3}$/.test(value), {
      message: "Use a 3-letter ISO currency code",
    }),
  expectedDeliveryDate: z
    .string()
    .trim()
    .refine((value) => value === "" || /^\d{4}-\d{2}-\d{2}$/.test(value), {
      message: "Use YYYY-MM-DD",
    }),
  sourceChannel: z.string(),
  assignedAgentId: z.string(),
});

type LeadFormValues = z.infer<typeof leadFormSchema>;

type LeadRow = {
  id: string;
  contactId: string | null;
  conversationId: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  category: (typeof LEAD_CATEGORIES)[number];
  status: (typeof LEAD_STATUSES)[number];
  priority: (typeof LEAD_PRIORITIES)[number];
  projectType: string | null;
  description: string | null;
  budget: string | null;
  budgetCurrency: string | null;
  expectedDeliveryDate: string | null;
  sourceChannel: string | null;
  assignedAgentId: string | null;
  assignedAgent: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
};

type Agent = { id: string; name: string; email: string };
type Page = { nextCursor: string | null; hasMore: boolean; limit: number };

const emptyForm: LeadFormValues = {
  name: "",
  email: "",
  phone: "",
  contactId: "",
  conversationId: "",
  category: "OTHER",
  status: "NEW",
  priority: "MEDIUM",
  projectType: "",
  description: "",
  budget: "",
  budgetCurrency: "",
  expectedDeliveryDate: "",
  sourceChannel: "",
  assignedAgentId: "",
};

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring/50";

function statusVariant(status: LeadRow["status"]) {
  if (status === "WON") {
    return "default" as const;
  }
  if (status === "LOST") {
    return "destructive" as const;
  }
  if (status === "NEW") {
    return "secondary" as const;
  }
  return "outline" as const;
}

function payloadFrom(values: LeadFormValues) {
  return {
    name: values.name,
    email: values.email,
    phone: values.phone,
    contactId: values.contactId || null,
    conversationId: values.conversationId || null,
    category: values.category,
    status: values.status,
    priority: values.priority,
    projectType: values.projectType,
    description: values.description,
    ...(values.budget ? { budget: values.budget } : {}),
    budgetCurrency: values.budgetCurrency,
    ...(values.expectedDeliveryDate
      ? { expectedDeliveryDate: values.expectedDeliveryDate }
      : {}),
    sourceChannel: values.sourceChannel || undefined,
    assignedAgentId: values.assignedAgentId || null,
  };
}

export function LeadsClient({
  isAdmin,
  userId,
  initialStatus,
}: {
  isAdmin: boolean;
  userId: string;
  initialStatus?: (typeof LEAD_STATUSES)[number];
}) {
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState(initialStatus ?? "");
  const [channel, setChannel] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [page, setPage] = useState<Page | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const form = useForm<LeadFormValues>({
    resolver: zodResolver(leadFormSchema),
    defaultValues: emptyForm,
  });

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    apiFetch<{ data: Agent[] }>("/api/agents")
      .then((result) => setAgents(result.data))
      .catch(() => setAgents([]));
  }, []);

  const filters = useMemo(
    () => ({
      category,
      status,
      channel,
      assignedTo,
      dateFrom,
      dateTo,
      search: debouncedSearch,
    }),
    [assignedTo, category, channel, dateFrom, dateTo, debouncedSearch, status],
  );

  function leadsUrl(cursor?: string) {
    return `/api/leads${query({ ...filters, cursor, limit: 25 })}`;
  }

  async function loadPage(cursor?: string, append = false) {
    setLoading(true);
    setError(null);
    try {
      const result = await apiFetch<{ data: LeadRow[]; page: Page }>(leadsUrl(cursor));
      setLeads((current) => (append ? [...current, ...result.data] : result.data));
      setPage(result.page);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load leads");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let ignore = false;
    apiFetch<{ data: LeadRow[]; page: Page }>(leadsUrl())
      .then((result) => {
        if (!ignore) {
          setLeads(result.data);
          setPage(result.page);
          setLoading(false);
        }
      })
      .catch((loadError: unknown) => {
        if (!ignore) {
          setError(
            loadError instanceof Error ? loadError.message : "Could not load leads",
          );
          setLoading(false);
        }
      });
    return () => {
      ignore = true;
    };
    // Filter object is the reactive input; the URL builder is intentionally omitted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  function openCreate() {
    setEditingId(null);
    setSubmitError(null);
    form.reset(emptyForm);
    setDialogOpen(true);
  }

  function openEdit(lead: LeadRow) {
    setEditingId(lead.id);
    setSubmitError(null);
    form.reset({
      name: lead.name ?? "",
      email: lead.email ?? "",
      phone: lead.phone ?? "",
      contactId: lead.contactId ?? "",
      conversationId: lead.conversationId ?? "",
      category: lead.category,
      status: lead.status,
      priority: lead.priority,
      projectType: lead.projectType ?? "",
      description: lead.description ?? "",
      budget: lead.budget ?? "",
      budgetCurrency: lead.budgetCurrency ?? "",
      expectedDeliveryDate: lead.expectedDeliveryDate
        ? lead.expectedDeliveryDate.slice(0, 10)
        : "",
      sourceChannel: lead.sourceChannel ?? "",
      assignedAgentId: lead.assignedAgentId ?? "",
    });
    setDialogOpen(true);
  }

  const submit = form.handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      if (editingId) {
        await apiFetch(`/api/leads/${encodeURIComponent(editingId)}`, {
          method: "PATCH",
          body: JSON.stringify(payloadFrom(values)),
        });
      } else {
        await apiFetch("/api/leads", {
          method: "POST",
          body: JSON.stringify(payloadFrom(values)),
        });
      }
      setDialogOpen(false);
      await loadPage();
    } catch (saveError) {
      setSubmitError(saveError instanceof Error ? saveError.message : "Could not save lead");
    }
  });

  async function quickStatus(id: string, nextStatus: string) {
    try {
      await apiFetch(`/api/leads/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadPage();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Could not update status");
    }
  }

  async function remove(id: string) {
    try {
      await apiFetch(`/api/leads/${encodeURIComponent(id)}`, { method: "DELETE" });
      await loadPage();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete lead");
    }
  }

  const exportHref = `/api/leads/export${query(filters)}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Leads</h1>
          <p className="text-sm text-muted-foreground">
            Qualified inquiries, ownership and pipeline status.
          </p>
        </div>
        <div className="flex gap-2">
          <a className={buttonVariants({ variant: "outline" })} href={exportHref}>
            Export CSV
          </a>
          <Button onClick={openCreate}>New lead</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
        <Input
          aria-label="Search leads"
          className="w-56"
          placeholder="Search name, email, phone…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          aria-label="Filter by category"
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="">All categories</option>
          {LEAD_CATEGORIES.map((item) => (
            <option key={item} value={item}>
              {label(item)}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="">All statuses</option>
          {LEAD_STATUSES.map((item) => (
            <option key={item} value={item}>
              {label(item)}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by channel"
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
          value={channel}
          onChange={(event) => setChannel(event.target.value)}
        >
          <option value="">All channels</option>
          {CHANNELS.map((item) => (
            <option key={item} value={item}>
              {label(item)}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by assignee"
          className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
          value={assignedTo}
          onChange={(event) => setAssignedTo(event.target.value)}
        >
          <option value="">Anyone</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name || agent.email}
            </option>
          ))}
        </select>
        <Input
          aria-label="Created from date"
          type="date"
          className="w-40"
          value={dateFrom}
          onChange={(event) => setDateFrom(event.target.value)}
        />
        <Input
          aria-label="Created to date"
          type="date"
          className="w-40"
          value={dateTo}
          onChange={(event) => setDateTo(event.target.value)}
        />
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Customer</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Budget</TableHead>
              <TableHead>Channel</TableHead>
              <TableHead>Assigned</TableHead>
              <TableHead>Created</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && !leads.length ? (
              <TableRow>
                <TableCell colSpan={8}>
                  <Skeleton className="h-24 w-full" />
                </TableCell>
              </TableRow>
            ) : null}
            {!loading && !leads.length ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-muted-foreground">
                  No leads match these filters.
                </TableCell>
              </TableRow>
            ) : null}
            {leads.map((lead) => (
              <TableRow key={lead.id}>
                <TableCell>
                  <p className="font-medium">{lead.name || "Unnamed lead"}</p>
                  <p className="text-xs text-muted-foreground">
                    {lead.email || lead.phone || "No contact method"}
                  </p>
                  <div className="mt-1 flex gap-2 text-xs">
                    {lead.contactId ? (
                      <a className="text-primary underline" href={`/contacts/${lead.contactId}`}>
                        Contact
                      </a>
                    ) : null}
                    {lead.conversationId ? (
                      <a
                        className="text-primary underline"
                        href={`/inbox/${lead.conversationId}`}
                      >
                        Conversation
                      </a>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant="secondary">{label(lead.category)}</Badge>
                </TableCell>
                <TableCell>
                  <select
                    aria-label={`Status for ${lead.name || lead.id}`}
                    className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
                    value={lead.status}
                    onChange={(event) => void quickStatus(lead.id, event.target.value)}
                  >
                    {LEAD_STATUSES.map((item) => (
                      <option key={item} value={item}>
                        {label(item)}
                      </option>
                    ))}
                  </select>
                  <Badge className="ml-2" variant={statusVariant(lead.status)}>
                    {label(lead.priority)}
                  </Badge>
                </TableCell>
                <TableCell>
                  {lead.budget ? `${lead.budget} ${lead.budgetCurrency ?? ""}`.trim() : "—"}
                </TableCell>
                <TableCell>
                  {lead.sourceChannel ? label(lead.sourceChannel) : "—"}
                </TableCell>
                <TableCell>
                  {lead.assignedAgent?.name ?? (lead.assignedAgentId === userId ? "You" : "—")}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {new Date(lead.createdAt).toLocaleDateString()}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" onClick={() => openEdit(lead)}>
                      Edit
                    </Button>
                    {isAdmin ? (
                      <Button size="sm" variant="ghost" onClick={() => void remove(lead.id)}>
                        Delete
                      </Button>
                    ) : null}
                  </div>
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

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit lead" : "New lead"}</DialogTitle>
            <DialogDescription>
              All fields are validated on the server and scoped to your business.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name" error={form.formState.errors.name?.message}>
                <Input {...form.register("name")} />
              </Field>
              <Field label="Email" error={form.formState.errors.email?.message}>
                <Input type="email" {...form.register("email")} />
              </Field>
              <Field label="Phone" error={form.formState.errors.phone?.message}>
                <Input {...form.register("phone")} />
              </Field>
              <Field label="Contact ID" error={form.formState.errors.contactId?.message}>
                <Input {...form.register("contactId")} placeholder="Optional" />
              </Field>
              <Field label="Conversation ID" error={form.formState.errors.conversationId?.message}>
                <Input {...form.register("conversationId")} placeholder="Optional" />
              </Field>
              <Field label="Category" error={form.formState.errors.category?.message}>
                <select className={selectClass} {...form.register("category")}>
                  {LEAD_CATEGORIES.map((item) => (
                    <option key={item} value={item}>
                      {label(item)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Status" error={form.formState.errors.status?.message}>
                <select className={selectClass} {...form.register("status")}>
                  {LEAD_STATUSES.map((item) => (
                    <option key={item} value={item}>
                      {label(item)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Priority" error={form.formState.errors.priority?.message}>
                <select className={selectClass} {...form.register("priority")}>
                  {LEAD_PRIORITIES.map((item) => (
                    <option key={item} value={item}>
                      {label(item)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Project type" error={form.formState.errors.projectType?.message}>
                <Input {...form.register("projectType")} />
              </Field>
              <Field label="Source channel" error={form.formState.errors.sourceChannel?.message}>
                <select className={selectClass} {...form.register("sourceChannel")}>
                  <option value="">Not recorded</option>
                  {CHANNELS.map((item) => (
                    <option key={item} value={item}>
                      {label(item)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Budget" error={form.formState.errors.budget?.message}>
                <Input {...form.register("budget")} placeholder="3000.00" />
              </Field>
              <Field label="Currency" error={form.formState.errors.budgetCurrency?.message}>
                <Input {...form.register("budgetCurrency")} placeholder="USD" />
              </Field>
              <Field
                label="Expected delivery date"
                error={form.formState.errors.expectedDeliveryDate?.message}
              >
                <Input type="date" {...form.register("expectedDeliveryDate")} />
              </Field>
              <Field label="Assigned agent" error={form.formState.errors.assignedAgentId?.message}>
                <select className={selectClass} {...form.register("assignedAgentId")}>
                  <option value="">Unassigned</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name || agent.email}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Description" error={form.formState.errors.description?.message}>
              <Textarea {...form.register("description")} />
            </Field>
            {submitError ? <p className="text-sm text-destructive">{submitError}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting ? "Saving…" : "Save lead"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Field({
  label: fieldLabel,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="space-y-1 text-sm">
      {fieldLabel}
      {children}
      {error ? <span className="block text-xs text-destructive">{error}</span> : null}
    </label>
  );
}
