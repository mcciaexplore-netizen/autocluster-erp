"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { stepDate, TIMELINE_VIEWS, TIMELINE_VIEW_LABEL, type TimelineView } from "@/lib/venues/home-rules";
import type { VenueTimeline } from "@/lib/venues-data";
import { useParamPatch } from "./booking-bits";
import { FULL_VIEW_CLASS, FullViewButton, useFullView } from "./use-full-view";
import { PhoneMonth } from "./phone-month";
import { HallBoxes } from "./venue-hall-boxes";
import { VenueTimelineView } from "./venue-timeline";

export type CalendarLayout = "boxes" | "timeline";
const LAYOUTS: { value: CalendarLayout; label: string }[] = [
  { value: "boxes", label: "Hall boxes" },
  { value: "timeline", label: "Timeline" },
];
const monthTitle = (d: string) => new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const shortDate = (d: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

/**
 * Venues > Calendar: a box per hall with its own week (like Planning's department board), or the hall-wise timeline
 * (Day, Week, 2 weeks, Month). The hall chips, the date field, Full view and what is chosen live in the page address.
 */
export function VenueCalendarHome({ timeline, layout, full24 }: { timeline: VenueTimeline; layout: CalendarLayout; full24: boolean }) {
  const { set } = useParamPatch();
  const { full, toggle } = useFullView();
  const { view, date, days } = timeline;
  const boxes = layout === "boxes";
  const chosen = timeline.hall?.slug ?? "all";
  const title = boxes ? `${shortDate(days[0])} to ${shortDate(days[days.length - 1])}` : view === "month" ? monthTitle(date) : view === "day" ? formatDate(days[0]) : `${formatDate(days[0])} to ${formatDate(days[days.length - 1])}`;
  const step = (dir: 1 | -1) => stepDate(boxes ? "week" : view, date, dir);

  return (
    <div className={cn("flex flex-col gap-4", full && FULL_VIEW_CLASS)} {...(full ? { role: "region", "aria-label": "Venues calendar, full view" } : {})}>
      <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3">
        {/* Which hall */}
        <div role="group" aria-label="Hall" className={cn("flex-wrap items-center gap-1.5", boxes ? "hidden md:flex" : "flex")}>
          {[{ slug: "all", name: "All halls" }, ...timeline.allHalls].map((h) => (
            <button
              key={h.slug}
              type="button"
              aria-pressed={chosen === h.slug}
              onClick={() => set({ hall: h.slug === "all" ? null : h.slug })}
              className={cn("h-9 rounded-full border px-3.5 text-sm font-medium transition", chosen === h.slug ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/40")}
            >
              {h.name}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon-sm" aria-label={boxes ? "Previous week" : "Earlier"} onClick={() => set({ date: step(-1) })}>
              <ChevronLeft aria-hidden />
            </Button>
            <Button variant="outline" size="sm" onClick={() => set({ date: null })}>
              Today
            </Button>
            <Button variant="outline" size="icon-sm" aria-label={boxes ? "Next week" : "Later"} onClick={() => set({ date: step(1) })}>
              <ChevronRight aria-hidden />
            </Button>
          </div>
          <label className="flex items-center gap-1.5">
            <CalendarDays className="size-4 text-muted-foreground" aria-hidden />
            <span className="sr-only">Go to date</span>
            <Input type="date" className="h-9 w-40" value={date} onChange={(e) => e.target.value && set({ date: e.target.value })} aria-label="Go to date" />
          </label>
          <span className="text-sm font-semibold text-primary">{title}</span>

          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            {boxes ? (
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={full24} onCheckedChange={(on) => set({ full: on ? "1" : null })} />
                Show full 24 hours
              </label>
            ) : (
              <div className="flex rounded-xl bg-secondary p-1" role="group" aria-label="Show">
                {TIMELINE_VIEWS.map((v: TimelineView) => (
                  <button key={v} type="button" aria-pressed={view === v} onClick={() => set({ view: v })} className={cn("h-8 rounded-lg px-2.5 text-sm font-medium", view === v ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-primary")}>
                    {TIMELINE_VIEW_LABEL[v]}
                  </button>
                ))}
              </div>
            )}
            <div className="flex rounded-xl bg-secondary p-1" role="group" aria-label="Calendar layout">
              {LAYOUTS.map((l) => (
                <button key={l.value} type="button" aria-pressed={layout === l.value} onClick={() => set({ layout: l.value === "boxes" ? null : l.value })} className={cn("h-8 rounded-lg px-2.5 text-sm font-medium", layout === l.value ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-primary")}>
                  {l.label}
                </button>
              ))}
            </div>
            <FullViewButton full={full} onToggle={toggle} what="calendar" />
          </div>
        </div>
      </div>

      <PhoneMonth data={timeline} onOpenBooking={(id) => set({ booking: id }, true)} />

      {boxes ? <HallBoxes data={timeline} full24={full24} onOpenBooking={(id) => set({ booking: id }, true)} /> : <VenueTimelineView data={timeline} onOpenBooking={(id) => set({ booking: id }, true)} />}
    </div>
  );
}
