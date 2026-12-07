"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle } from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import {
  settingsSchema,
  type SettingsInput,
} from "@/modules/settings/settings.schemas";

export type SettingsValues = {
  name: string;
  logoUrl: string | null;
  description: string | null;
  website: string | null;
  email: string | null;
  phone: string | null;
  timezone: string;
};

const timezones = [
  "UTC",
  "Asia/Karachi",
  "Europe/London",
  "America/New_York",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Australia/Sydney",
];

export function SettingsForm({ initial }: { initial: SettingsValues }) {
  const {
    control,
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<SettingsInput>({
    resolver: zodResolver(settingsSchema),
    defaultValues: {
      name: initial.name,
      logoUrl: initial.logoUrl ?? "",
      description: initial.description ?? "",
      website: initial.website ?? "",
      email: initial.email ?? "",
      phone: initial.phone ?? "",
      timezone: initial.timezone,
    },
  });

  const timezone = useWatch({ control, name: "timezone" });

  async function onSubmit(values: SettingsInput) {
    const response = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      toast.error(payload?.error ?? "Could not save settings.");
      return;
    }

    toast.success("Settings saved.");
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="max-w-2xl space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="name">Business name</Label>
          <Input id="name" aria-invalid={Boolean(errors.name)} {...register("name")} />
          {errors.name ? (
            <p className="text-sm text-destructive">{errors.name.message}</p>
          ) : null}
        </div>

        <div className="space-y-2">
          <Label htmlFor="timezone">Timezone</Label>
          <Select
            value={timezone}
            onValueChange={(value) => {
              if (value) {
                setValue("timezone", value, { shouldDirty: true });
              }
            }}
          >
            <SelectTrigger id="timezone" aria-invalid={Boolean(errors.timezone)}>
              <SelectValue placeholder="Select a timezone" />
            </SelectTrigger>
            <SelectContent>
              {[...new Set([timezone, ...timezones])].map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {errors.timezone ? (
            <p className="text-sm text-destructive">{errors.timezone.message}</p>
          ) : null}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="description">Description</Label>
        <Textarea
          id="description"
          rows={3}
          aria-invalid={Boolean(errors.description)}
          {...register("description")}
        />
        {errors.description ? (
          <p className="text-sm text-destructive">{errors.description.message}</p>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="website">Website</Label>
          <Input
            id="website"
            type="url"
            placeholder="https://example.com"
            aria-invalid={Boolean(errors.website)}
            {...register("website")}
          />
          {errors.website ? (
            <p className="text-sm text-destructive">{errors.website.message}</p>
          ) : null}
        </div>

        <div className="space-y-2">
          <Label htmlFor="email">Contact email</Label>
          <Input
            id="email"
            type="email"
            aria-invalid={Boolean(errors.email)}
            {...register("email")}
          />
          {errors.email ? (
            <p className="text-sm text-destructive">{errors.email.message}</p>
          ) : null}
        </div>

        <div className="space-y-2">
          <Label htmlFor="phone">Contact phone</Label>
          <Input id="phone" aria-invalid={Boolean(errors.phone)} {...register("phone")} />
          {errors.phone ? (
            <p className="text-sm text-destructive">{errors.phone.message}</p>
          ) : null}
        </div>

        <div className="space-y-2">
          <Label htmlFor="logoUrl">Logo URL</Label>
          <Input
            id="logoUrl"
            type="url"
            placeholder="https://example.com/logo.png"
            aria-invalid={Boolean(errors.logoUrl)}
            {...register("logoUrl")}
          />
          {errors.logoUrl ? (
            <p className="text-sm text-destructive">{errors.logoUrl.message}</p>
          ) : null}
        </div>
      </div>

      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : null}
        {isSubmitting ? "Saving…" : "Save changes"}
      </Button>
    </form>
  );
}
