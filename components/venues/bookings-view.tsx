"use client";

import { CalendarPlus, ChevronLeft, ChevronRight, Download, LayoutGrid, List, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { BookingRow, VenueBookings } from "@/lib/venue-bookings-data";
import { BOARD_COLUMNS, BOOKING_SHOWS, BOOKING_STATUS, BOOKING_STATUSES } from "@/lib/venues/booking-rules";
import { dateRange, rupees, StatusBadge, useParamPatch, when } from "./booking-bits";

const ANY = "any";

/** Venues > Bookings: a board (one column per stage) or a list, with filters in the page address. */
export function BookingsView({ data }: { data: VenueBookings }) {
  const { params, set } = useParamPatch();
  const view = params.get("view") === "list" ? "list" : "board";
  const [q, setQ] = useState(data.filters.q);
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get("q") ?? "") !== q.trim()) set({ q: q.trim() || null });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const filtered = !!(data.filters.hall || data.filters.status || data.filters.q || data.filters.from || data.filters.to || data.filters.show);
  const exportQs = new URLSearchParams(Object.entries(data.filters).filter(([, v]) => v)).toString();
  const open = (id: string) => set({ booking: id }, true);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative w-full sm:w-72">
          <label htmlFor="booking-search" className="sr-only">
            Search bookings
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id="booking-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search bookings" aria-label="Search bookings by booking no., company, contact or event" className="pl-9" />
        </div>
        <div className="w-[calc(50%-0.375rem)] sm:w-52">
          <Field label="Hall">
            {(p) => (
              <Select value={data.filters.hall || ANY} onValueChange={(v) => set({ hall: v === ANY ? null : v })}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>All halls</SelectItem>
                  {data.halls.map((h) => (
                    <SelectItem key={h.slug} value={h.slug}>
                      {h.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        <div className="w-[calc(50%-0.375rem)] sm:w-52">
          <Field label="Status">
            {(p) => (
              <Select value={data.filters.status || ANY} onValueChange={(v) => set({ status: v === ANY ? null : v })}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any status</SelectItem>
                  <SelectItem value="open">Open (holding dates)</SelectItem>
                  {BOOKING_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {BOOKING_STATUS[s].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        <div className="w-[calc(50%-0.375rem)] sm:w-40">
          <Field label="Event from date">{(p) => <Input {...p} type="date" value={data.filters.from} onChange={(e) => set({ from: e.target.value || null })} />}</Field>
        </div>
        <div className="w-[calc(50%-0.375rem)] sm:w-40">
          <Field label="Event to date">{(p) => <Input {...p} type="date" value={data.filters.to} onChange={(e) => set({ to: e.target.value || null })} />}</Field>
        </div>
        {data.filters.show ? (
          <Button variant="secondary" onClick={() => set({ show: null })} title="Show all bookings again">
            {BOOKING_SHOWS[data.filters.show as keyof typeof BOOKING_SHOWS]} <X aria-hidden />
          </Button>
        ) : null}
        {filtered ? (
          <Button
            variant="ghost"
            onClick={() => {
              setQ("");
              set({ hall: null, status: null, q: null, from: null, to: null, show: null });
            }}
          >
            <X aria-hidden /> Clear filters
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-xl bg-secondary p-1" role="group" aria-label="Show as">
          {(
            [
              ["board", "Board", LayoutGrid],
              ["list", "List", List],
            ] as const
          ).map(([v, label, Icon]) => (
            <button key={v} type="button" onClick={() => set({ view: v === "board" ? null : v })} aria-pressed={view === v} className={cn("flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium", view === v ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-primary")}>
              <Icon className="size-4" aria-hidden /> {label}
            </button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          {data.bookings.length === 1 ? "1 booking" : `${data.bookings.length} bookings`}
          {filtered ? "" : " (open ones, and those closed in the last 60 days)"}
        </p>
        <div className="ml-auto flex gap-2">
          <Button asChild variant="outline">
            <a href={`/api/venues/bookings/export${exportQs ? `?${exportQs}` : ""}`}>
              <Download aria-hidden /> Excel
            </a>
          </Button>
          {data.canBook ? (
            <Button onClick={() => set({ book: "1" }, true)}>
              <CalendarPlus aria-hidden /> New booking
            </Button>
          ) : null}
        </div>
      </div>

      {!data.bookings.length ? (
        <EmptyState icon={CalendarPlus} title={filtered ? "No bookings match" : "No bookings yet"} description={filtered ? "Try other filters." : "Bookings from the website and those made by staff show here."} />
      ) : view === "list" ? (
        <BookingList rows={data.bookings} onOpen={open} />
      ) : (
        <Board rows={data.bookings} onOpen={open} />
      )}
    </div>
  );
}

function Board({ rows, onOpen }: { rows: BookingRow[]; onOpen: (id: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setEdges({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);
  useEffect(() => {
    measure();
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [measure, rows]);
  const scrollBy = (dir: 1 | -1) => scroller.current?.scrollBy({ left: dir * Math.round(scroller.current.clientWidth * 0.8), behavior: "smooth" });

  return (
    <div className="relative">
      <div ref={scroller} onScroll={measure} className="-mx-4 overflow-x-auto scroll-smooth px-4 pb-2 md:mx-0 md:px-0">
        <div className="flex w-max gap-3">
          {BOARD_COLUMNS.map((c) => {
            const items = rows.filter((r) => c.statuses.includes(r.status));
            return (
              <section key={c.key} aria-label={c.title} className="flex w-64 shrink-0 flex-col gap-2 rounded-2xl bg-secondary/60 p-2">
                <h2 className="flex items-center justify-between px-1.5 pt-1 text-sm font-semibold text-primary">
                  {c.title}
                  <span className="rounded-full bg-card px-2 text-xs font-medium text-muted-foreground">{items.length}</span>
                </h2>
                {items.map((r) => (
                  <Card key={r.id} r={r} onOpen={onOpen} />
                ))}
                {!items.length ? <p className="px-1.5 pb-2 text-sm text-muted-foreground">None</p> : null}
              </section>
            );
          })}
        </div>
      </div>
      {/* A soft fade and a scroll button on each side that has more columns. */}
      {edges.left ? (
        <>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r md:w-12 from-background to-transparent" />
          <Button type="button" variant="outline" size="icon" onClick={() => scrollBy(-1)} aria-label="Show earlier columns" className="absolute top-1/2 left-1 -translate-y-1/2 rounded-full shadow-md">
            <ChevronLeft />
          </Button>
        </>
      ) : null}
      {edges.right ? (
        <>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l md:w-12 from-background to-transparent" />
          <Button type="button" variant="outline" size="icon" onClick={() => scrollBy(1)} aria-label="Show more columns" className="absolute top-1/2 right-1 -translate-y-1/2 rounded-full shadow-md">
            <ChevronRight />
          </Button>
        </>
      ) : null}
    </div>
  );
}

const HOLD_WORDS: Partial<Record<BookingRow["status"], string>> = { PENCIL: "Pencil until", PAYING: "Paying online until", APPROVED: "Pay by", ADVANCE_PAID: "Balance by" };

function Card({ r, onOpen }: { r: BookingRow; onOpen: (id: string) => void }) {
  const due = r.totalPaise - r.paidPaise;
  const pct = r.totalPaise > 0 ? Math.floor((r.paidPaise / r.totalPaise) * 100) : 0;
  return (
    <button type="button" onClick={() => onOpen(r.id)} className="flex flex-col gap-1 rounded-xl border bg-card p-3 text-left shadow-sm transition hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <span className="line-clamp-2 font-medium text-primary" title={r.companyName}>
        {r.companyName}
      </span>
      <span className="-mt-0.5 text-xs text-muted-foreground tabular-nums">{r.bookingNo}</span>
      <span className="text-sm">{r.hallName}</span>
      <span className="text-sm text-muted-foreground">{dateRange(r.eventStart, r.eventEnd)}</span>
      <span className="truncate text-sm text-muted-foreground">{r.eventName}</span>
      <span className="mt-1 flex flex-wrap items-center gap-1.5">
        {r.status === "PAYING" || r.status === "PENCIL" ? <StatusBadge status={r.status} className="text-xs" /> : null}
        <span className="text-sm tabular-nums">{rupees(r.totalPaise)}</span>
      </span>
      {due > 0 && r.paidPaise > 0 ? (
        <span className="text-xs text-muted-foreground tabular-nums">
          {pct}% paid ({rupees(r.paidPaise)}), {rupees(due)} due
        </span>
      ) : null}
      {r.holdUntil ? (
        <span className="text-xs text-amber-800 dark:text-amber-200">
          {HOLD_WORDS[r.status] ?? "Until"} {when(r.holdUntil)}
        </span>
      ) : null}
    </button>
  );
}

function BookingList({ rows, onOpen }: { rows: BookingRow[]; onOpen: (id: string) => void }) {
  return (
    <>
      <ul className="flex flex-col gap-2 md:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r.id)} className="flex w-full flex-col gap-1 rounded-xl border bg-card p-3 text-left">
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0 font-medium text-primary wrap-anywhere">{r.companyName}</span>
                <StatusBadge status={r.status} className="text-xs" />
              </span>
              <span className="text-sm">
                {r.hallName} · {dateRange(r.eventStart, r.eventEnd)}
              </span>
              <span className="text-sm text-muted-foreground">
                {r.bookingNo} · {rupees(r.totalPaise)} · paid {rupees(r.paidPaise)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block">
        <table className="w-full text-sm">
          <thead className="bg-secondary text-left">
            <tr>
              {["Booking", "Hall", "Event dates", "Company", "Event", "Status", "Total", "Paid", "Hold until"].map((h) => (
                <th key={h} scope="col" className={cn("px-3 py-2.5 font-medium", (h === "Total" || h === "Paid") && "text-right")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="cursor-pointer border-t hover:bg-secondary/60" onClick={() => onOpen(r.id)}>
                <td className="px-3 py-2.5">
                  <button type="button" className="font-medium text-primary hover:underline" onClick={() => onOpen(r.id)}>
                    {r.bookingNo}
                  </button>
                </td>
                <td className="px-3 py-2.5">{r.hallName}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">{dateRange(r.eventStart, r.eventEnd)}</td>
                <td className="px-3 py-2.5">
                  {r.companyName}
                  <span className="block text-muted-foreground">{r.contactName}</span>
                </td>
                <td className="max-w-48 truncate px-3 py-2.5">{r.eventName}</td>
                <td className="px-3 py-2.5">
                  <StatusBadge status={r.status} />
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">{rupees(r.totalPaise)}</td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">{rupees(r.paidPaise)}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">{when(r.holdUntil)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
