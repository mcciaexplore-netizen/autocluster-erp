"use client";

import { CalendarPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type DayItems, dayNote, mayBookOn } from "@/lib/venues/day-panel";
import { DAY_STATUS } from "@/lib/venues/rules";
import { StatusBadge } from "./booking-bits";

const WEEKDAY = new Intl.DateTimeFormat("en-IN", { weekday: "long", timeZone: "UTC" });
const weekdayName = (d: string) => WEEKDAY.format(new Date(`${d}T00:00:00Z`));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface DayPanelProps {
  date: string;
  today: string;
  items: DayItems;
  /** May this person make a booking (venues.bookings)? Everyone who may open Venues sees the list. */
  canBook: boolean;
  onOpenBooking: (id: string) => void;
  /** Opens the staff booking form with this date filled in. */
  onNew: () => void;
}

/**
 * What is on one date, for every hall: each booking (time, hall, title, status; a tap opens the booking), each block or
 * staff hold, and the halls with nothing on. A date that has passed says so and still lists what was on it. "New booking"
 * is only for people who may book, and only from today on.
 */
export function DayPanelBody({ date, today, items, canBook, onOpenBooking, onNew }: DayPanelProps) {
  const note = dayNote(date, today);
  const empty = !items.bookings.length && !items.blocks.length;
  return (
    <div className="flex flex-col gap-4 px-4 pb-4">
      {note.text ? <p className="rounded-xl bg-secondary p-3 text-base font-medium">{note.text}</p> : null}

      {items.bookings.length ? (
        <section aria-label="Bookings on this date" className="flex flex-col gap-2">
          <h3 className="text-base font-semibold">{plural(items.bookings.length, "booking", "bookings")}</h3>
          <ul className="flex flex-col gap-2">
            {items.bookings.map((b) => (
              <li key={b.id}>
                <button type="button" onClick={() => onOpenBooking(b.id)} className="flex w-full min-w-0 flex-col gap-1 rounded-xl border bg-card p-3 text-left hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0 font-medium tabular-nums">{b.when}</span>
                    <StatusBadge status={b.status} className="shrink-0 text-xs" />
                  </span>
                  <span className="text-base font-medium wrap-anywhere">{b.title}</span>
                  <span className="text-sm text-muted-foreground wrap-anywhere">
                    {b.hall} · {b.bookingNo}
                    {b.company && b.company !== b.title ? ` · ${b.company}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {items.blocks.length ? (
        <section aria-label="Blocked or held on this date" className="flex flex-col gap-2">
          <h3 className="text-base font-semibold">Blocked or held</h3>
          <ul className="flex flex-col gap-2">
            {items.blocks.map((k) => (
              <li key={`${k.hall}-${k.kind}`} className={cn("flex flex-col gap-0.5 rounded-xl border p-3", DAY_STATUS[k.kind].cls)}>
                <span className="font-medium wrap-anywhere">
                  {k.hall}: {DAY_STATUS[k.kind].label}
                </span>
                {k.reason ? <span className="text-sm wrap-anywhere">{k.reason}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {empty ? <p className="text-base text-muted-foreground">Nothing is booked or blocked on this date.</p> : null}
      {!note.passed && !empty && items.free.length ? <p className="text-sm text-muted-foreground wrap-anywhere">Nothing on: {items.free.join(", ")}.</p> : null}

      {mayBookOn(date, today, canBook) ? (
        <Button onClick={onNew} className="w-full">
          <CalendarPlus aria-hidden /> New booking on {formatDate(date)}
        </Button>
      ) : null}
    </div>
  );
}

/** The day panel as a sheet rising from the bottom of the screen. */
export function DayPanel({ onClose, ...p }: DayPanelProps & { onClose: () => void }) {
  const n = p.items.bookings.length + p.items.blocks.length;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="max-h-[85dvh] gap-0 overflow-y-auto rounded-t-2xl p-0">
        <SheetHeader className="p-4 pr-12">
          <SheetTitle>
            {weekdayName(p.date)}, {formatDate(p.date)}
          </SheetTitle>
          <SheetDescription>{n ? `${plural(p.items.bookings.length, "booking", "bookings")}${p.items.blocks.length ? `, ${plural(p.items.blocks.length, "block or hold", "blocks or holds")}` : ""}` : "Nothing booked or blocked"}</SheetDescription>
        </SheetHeader>
        <DayPanelBody {...p} />
      </SheetContent>
    </Sheet>
  );
}
