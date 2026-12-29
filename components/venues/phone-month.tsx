"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { dayItems, dayMarks, type DayMark, markText, type PanelData } from "@/lib/venues/day-panel";
import { HOLIDAY_KIND } from "@/lib/venues/holidays";
import { stepDate } from "@/lib/venues/home-rules";
import type { TimelineHoliday, VenueTimeline } from "@/lib/venues-data";
import { useParamPatch } from "./booking-bits";
import { DayPanel } from "./day-panel";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const monthTitle = (d: string) => new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

export interface MonthGridProps {
  month: string;
  days: string[];
  today: string;
  marks: Record<string, DayMark>;
  holidays: TimelineHoliday[];
  onPick: (date: string) => void;
  onStep: (dir: 1 | -1) => void;
  onToday: () => void;
}

/** The month as whole weeks (Monday first), a dot on each date with bookings and one on each with blocks or holds. Nothing here scrolls sideways. */
export function MonthGrid({ month, days, today, marks, holidays, onPick, onStep, onToday }: MonthGridProps) {
  const holidayOn = new Map(holidays.map((h) => [h.date, h]));
  return (
    <section className="rounded-2xl border bg-card p-2" aria-label={`${monthTitle(month)}, month view`}>
      <div className="mb-2 flex items-center justify-between gap-1">
        <Button variant="outline" size="icon-sm" aria-label="Previous month" onClick={() => onStep(-1)}>
          <ChevronLeft aria-hidden />
        </Button>
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="min-w-0 truncate text-base font-semibold text-primary">{monthTitle(month)}</h3>
          <Button variant="outline" size="sm" onClick={onToday}>
            Today
          </Button>
        </div>
        <Button variant="outline" size="icon-sm" aria-label="Next month" onClick={() => onStep(1)}>
          <ChevronRight aria-hidden />
        </Button>
      </div>
      <div className="grid grid-cols-7 text-center text-xs font-medium text-muted-foreground" aria-hidden>
        {WEEKDAYS.map((w) => (
          <span key={w} className="min-w-0 truncate pb-1">
            {w}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {days.map((d) => {
          const m = marks[d];
          const hol = holidayOn.get(d);
          const inMonth = d.slice(0, 7) === month.slice(0, 7);
          const isToday = d === today;
          return (
            <button
              key={d}
              type="button"
              onClick={() => onPick(d)}
              aria-label={`${formatDate(d)}: ${markText(m)}${hol ? `, ${hol.name}` : ""}`}
              className={cn(
                "flex h-12 min-w-0 flex-col items-center justify-start gap-0.5 rounded-lg pt-1.5 text-sm transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                hol ? (hol.kind === "NATIONAL" ? "bg-rose-50 dark:bg-rose-950/30" : "bg-amber-50 dark:bg-amber-950/30") : "hover:bg-secondary",
                !inMonth && "text-muted-foreground/60",
              )}
            >
              <span className={cn("grid size-6 place-items-center rounded-full tabular-nums", isToday && "bg-primary font-semibold text-primary-foreground")}>{Number(d.slice(8))}</span>
              <span className="flex h-1.5 items-center gap-0.5" aria-hidden>
                {m?.bookings ? <span className="size-1.5 rounded-full bg-primary" /> : null}
                {m?.blocks ? <span className="size-1.5 rounded-full bg-zinc-500 dark:bg-zinc-400" /> : null}
              </span>
            </button>
          );
        })}
      </div>
      <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="What the dots mean">
        <li className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-primary" aria-hidden /> Booked
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-zinc-500 dark:bg-zinc-400" aria-hidden /> Blocked or held
        </li>
        {(["AUTO_CLUSTER", "NATIONAL"] as const).map((k) => (
          <li key={k} className="flex items-center gap-1.5">
            <span className={cn("size-1.5 rounded-full", HOLIDAY_KIND[k].dot)} aria-hidden /> {HOLIDAY_KIND[k].label}
          </li>
        ))}
        <li className="basis-full">Tap a date to see everything on it.</li>
      </ul>
    </section>
  );
}

/**
 * Phones: the month as a grid with dots. A date opens the day panel with every booking and block on it; a booking in the
 * panel opens the booking panel. Tablets and computers keep the hall boxes and the timeline.
 */
export function PhoneMonth({ data, onOpenBooking }: { data: VenueTimeline; onOpenBooking: (id: string) => void }) {
  const { set } = useParamPatch();
  const [picked, setPicked] = useState<string | null>(null);
  const grid = data.grid;
  if (!grid || !data.halls.length) return null;
  const panel: PanelData = data;
  const marks = dayMarks(panel, grid.days);
  return (
    <div className="md:hidden">
      <MonthGrid month={grid.month} days={grid.days} today={data.today} marks={marks} holidays={grid.holidays} onPick={setPicked} onStep={(dir) => set({ date: stepDate("month", data.date, dir) })} onToday={() => set({ date: null })} />
      {picked ? (
        <DayPanel
          key={picked}
          date={picked}
          today={data.today}
          items={dayItems(panel, picked)}
          canBook={data.canBook}
          onOpenBooking={(id) => {
            setPicked(null);
            onOpenBooking(id);
          }}
          onNew={() => {
            setPicked(null);
            set({ book: "1", bookDate: picked, bookHall: data.hall?.slug ?? null }, true);
          }}
          onClose={() => setPicked(null)}
        />
      ) : null}
    </div>
  );
}
