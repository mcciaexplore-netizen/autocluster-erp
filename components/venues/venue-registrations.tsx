"use client";

import { CalendarPlus, Download, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { VenueBookings } from "@/lib/venue-bookings-data";
import { PAY_FILTERS, PAY_STATUS, RECORD_TAB_HELP, RECORD_TAB_LABEL, RECORD_TABS, type RecordTab } from "@/lib/venues/home-rules";
import { useParamPatch } from "./booking-bits";
import { FULL_VIEW_CLASS, FullViewButton, useFullView } from "./use-full-view";
import { VenueRecords } from "./venue-records";

const ANY = "any";

/**
 * Venues > Hall booking registration: the Hall bookings and Registration tabs, the filters (hall, payment status,
 * event dates, booking dates, search by registration number or company) and the records they leave. Everything chosen
 * lives in the page address, so a view can be shared.
 */
export function VenueRegistrations({ records }: { records: VenueBookings }) {
  const { params, set } = useParamPatch();
  const { full, toggle } = useFullView();
  const [q, setQ] = useState(records.filters.q);
  const f = records.filters;
  const tab: RecordTab = f.tab === "registration" ? "registration" : "bookings";
  const filtered = !!(f.hall || f.pay || f.q || f.from || f.to || f.bkFrom || f.bkTo);

  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get("q") ?? "") !== q.trim()) set({ q: q.trim() || null });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const exportQs = new URLSearchParams([...Object.entries(f).filter(([, v]) => v), ["order", "booked"]]).toString();
  const open = (id: string) => set({ booking: id }, true);

  return (
    <div className={cn("flex flex-col gap-4", full && FULL_VIEW_CLASS)} {...(full ? { role: "region", "aria-label": "Hall booking registration, full view" } : {})}>
      {/* Hall bookings | Registration */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="flex rounded-xl bg-secondary p-1" role="tablist" aria-label="Records">
          {RECORD_TABS.map((t: RecordTab) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => set({ tab: t === "bookings" ? null : t })} className={cn("h-10 rounded-lg px-4 text-sm font-medium transition", tab === t ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-primary")}>
              {RECORD_TAB_LABEL[t]}
            </button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">{RECORD_TAB_HELP[tab]}</p>
      </div>

      {/* Filters */}
      <div className="grid gap-3 rounded-2xl border bg-card p-3 sm:grid-cols-2 lg:grid-cols-6">
        <Field label="Location (hall)">
          {(p) => (
            <Select value={f.hall || ANY} onValueChange={(v) => set({ hall: v === ANY ? null : v })}>
              <SelectTrigger {...p} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>All halls</SelectItem>
                {records.halls.filter((h) => h.isActive).map((h) => (
                  <SelectItem key={h.slug} value={h.slug}>
                    {h.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label="Payment status">
          {(p) => (
            <Select value={f.pay || ANY} onValueChange={(v) => set({ pay: v === ANY ? null : v })}>
              <SelectTrigger {...p} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>All payments</SelectItem>
                {PAY_FILTERS.map((s) => (
                  <SelectItem key={s} value={s}>
                    {PAY_STATUS[s].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label="Event date from">{(p) => <Input {...p} type="date" value={f.from} max={f.to || undefined} onChange={(e) => set({ from: e.target.value || null })} />}</Field>
        <Field label="Event date to">{(p) => <Input {...p} type="date" value={f.to} min={f.from || undefined} onChange={(e) => set({ to: e.target.value || null })} />}</Field>
        <Field label="Booking date from">{(p) => <Input {...p} type="date" value={f.bkFrom} max={f.bkTo || undefined} onChange={(e) => set({ bkFrom: e.target.value || null })} />}</Field>
        <Field label="Booking date to">{(p) => <Input {...p} type="date" value={f.bkTo} min={f.bkFrom || undefined} onChange={(e) => set({ bkTo: e.target.value || null })} />}</Field>
        <div className="sm:col-span-2 lg:col-span-6">
          <label htmlFor="venue-search" className="sr-only">
            Search by registration number or company
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 basis-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input id="venue-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by registration number or company" className="pl-9" />
            </div>
            {filtered ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setQ("");
                  set({ hall: null, pay: null, q: null, from: null, to: null, bkFrom: null, bkTo: null });
                }}
              >
                <X aria-hidden /> Clear filters
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {/* The records */}
      <section aria-labelledby="records-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="records-h" className="text-lg font-semibold text-primary">
            {RECORD_TAB_LABEL[tab]}
          </h2>
          <p className="text-sm text-muted-foreground">
            {records.bookings.length === 1 ? "1 record" : `${records.bookings.length} records`}
            {filtered || tab === "registration" ? "" : " (open ones, and those closed in the last 60 days)"}
            {records.bookings.length >= 500 ? ". Showing the first 500; narrow the filters to see the rest" : ""}
          </p>
          <div className="ml-auto flex flex-wrap gap-2">
            <FullViewButton full={full} onToggle={toggle} what="records" />
            <Button asChild variant="outline">
              <a href={`/api/venues/bookings/export${exportQs ? `?${exportQs}` : ""}`}>
                <Download aria-hidden /> Excel
              </a>
            </Button>
            {records.canBook ? (
              <Button onClick={() => set({ book: "1" }, true)}>
                <CalendarPlus aria-hidden /> New booking
              </Button>
            ) : null}
          </div>
        </div>
        <VenueRecords rows={records.bookings} filtered={filtered || tab === "registration"} onOpen={open} />
      </section>
    </div>
  );
}
