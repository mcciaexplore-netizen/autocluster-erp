"use client";

import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { pageHref } from "@/lib/payadv/masters/paging";
import { cn } from "@/lib/utils";

/** List filters live in the address bar (so they survive a refresh and can be shared); changing one goes back to page 1. */
export function useListParams() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    const qs = next.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };
  const clear = () => startTransition(() => router.replace(pathname, { scroll: false }));
  return { params, set, clear, pending };
}

export function ListSearch({ label, placeholder }: { label: string; placeholder?: string }) {
  const { params, set } = useListParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get("q") ?? "") !== q.trim()) set("q", q.trim() || null);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  return (
    <div className="relative">
      <label htmlFor="list-search" className="sr-only">
        {label}
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input id="list-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className="h-12 pl-11 text-base" />
    </div>
  );
}

const ALL = "all";

export function ListSelect({ label, name, allLabel, options }: { label: string; name: string; allLabel: string; options: { id: string; name: string }[] }) {
  const { params, set } = useListParams();
  return (
    <Select value={params.get(name) ?? ALL} onValueChange={(v) => set(name, v === ALL ? null : v)}>
      <SelectTrigger className="h-10 w-48" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function StatusChips() {
  const { params, set } = useListParams();
  const current = params.get("status");
  return (
    <div role="group" aria-label="Status" className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-sm font-medium text-muted-foreground">Status:</span>
      {[
        { value: "active", label: "Active" },
        { value: "inactive", label: "Inactive" },
      ].map((o) => {
        const on = current === o.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => set("status", on ? null : o.value)}
            className={cn("h-10 rounded-full border px-4 text-sm font-medium transition", on ? "border-primary bg-primary text-primary-foreground" : "bg-card text-foreground hover:border-primary/40")}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function ClearListFilters({ keys }: { keys: string[] }) {
  const { params, clear } = useListParams();
  if (!keys.some((k) => params.get(k))) return null;
  return (
    <button type="button" onClick={clear} className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-primary underline-offset-4 hover:underline">
      <X className="size-4" aria-hidden /> Clear filters
    </button>
  );
}

/** "Page 2 of 5" with Previous / Next that keep the filters. */
export function Pager({ basePath, filters, page, totalPages, total, noun }: { basePath: string; filters: Record<string, string | undefined>; page: number; totalPages: number; total: number; noun: string }) {
  const link = "inline-flex h-10 items-center gap-1 rounded-lg border bg-card px-3 text-sm font-medium";
  return (
    <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
      <span>
        {total} {noun} · Page {page} of {totalPages}
      </span>
      <span className="flex gap-2">
        <Link href={pageHref(basePath, filters, page - 1)} aria-disabled={page <= 1} tabIndex={page <= 1 ? -1 : undefined} className={cn(link, page <= 1 ? "pointer-events-none opacity-40" : "hover:border-primary/40")}>
          <ChevronLeft className="size-4" aria-hidden /> Previous
        </Link>
        <Link href={pageHref(basePath, filters, page + 1)} aria-disabled={page >= totalPages} tabIndex={page >= totalPages ? -1 : undefined} className={cn(link, page >= totalPages ? "pointer-events-none opacity-40" : "hover:border-primary/40")}>
          Next <ChevronRight className="size-4" aria-hidden />
        </Link>
      </span>
    </nav>
  );
}
