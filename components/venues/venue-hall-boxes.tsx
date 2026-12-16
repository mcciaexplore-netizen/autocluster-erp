"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDate } from "@/lib/format";
import { hourLabels, hoursText } from "@/lib/planning/board";
import { LIVE_CHIP } from "@/lib/planning/live-status";
import { cn } from "@/lib/utils";
import { BOOKING_STATUS } from "@/lib/venues/booking-rules";
import { boxRange, istMinutes, lanes, liveStatusOf, openSpan, partOn, weekUse, type Span } from "@/lib/venues/box-rules";
import type { TimelineBar, TimelineHoliday, VenueTimeline } from "@/lib/venues-data";
import { type PickedDate, useDayDialog } from "./day-dialog";
import { Legend } from "./venue-timeline";

type Hall = VenueTimeline["halls"][number];
type Cells = VenueTimeline["cells"];

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LONG_DAY = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const PX_PER_HOUR = { mini: 13, day: 36 } as const;
const hh = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const shortNo = (no: string) => no.split("/").pop() ?? no;
const HOLIDAY_COL = { AUTO_CLUSTER: { bg: "bg-amber-50", text: "text-amber-700" }, NATIONAL: { bg: "bg-rose-50", text: "text-rose-700" } } as const;
const staffOn = (cells: Cells, hall: Hall, date: string) => {
  const s = cells[`${hall.id}|${date}`]?.status;
  return s === "BLOCKED" || s === "STAFF_HOLD" ? s : null;
};

/**
 * Venues > Calendar, as boxes: one box per hall, each with its own week (days across, hours down), like Planning's
 * department board. A date opens its controls; a booking opens the booking.
 */
export function HallBoxes({ data, full24, onOpenBooking }: { data: VenueTimeline; full24: boolean; onOpenBooking: (id: string) => void }) {
  const { pick, dialog } = useDayDialog(data, onOpenBooking);
  const range = boxRange(data.halls, full24);
  const holidayOn = new Map(data.holidays.map((h) => [h.date, h]));
  const nowMin = istMinutes(data.nowIso);

  if (!data.halls.length)
    return (
      <p className="rounded-2xl border bg-card p-6 text-base text-muted-foreground">
        No halls are set up yet. {data.canEdit ? <Link className="font-medium text-primary underline" href="/venues/halls">Add a hall</Link> : "Ask your venue manager to add them."}
      </p>
    );

  const boxes = data.halls.map((hall) => {
    const open = openSpan(hall);
    const bars = data.bars[hall.id] ?? [];
    const use = weekUse(data.days, bars, (d) => !!staffOn(data.cells, hall, d), open);
    const live = liveStatusOf(data.today, nowMin, bars, staffOn(data.cells, hall, data.today), open);
    return { hall, bars, open, use, live };
  });
  const inUse = boxes.filter((b) => b.live.kind === "running").length;
  const free = boxes.filter((b) => b.live.kind === "free").length;
  const weekPct = boxes.reduce((a, b) => a + b.use.pct, 0) / boxes.length;
  const common = { data, range, holidayOn, nowMin, onPick: pick, onOpenBooking };

  return (
    <div className="flex flex-col gap-3">
      <Legend holidays={data.holidays} />
      <p className="text-sm font-medium" aria-live="polite">
        {`In use now: ${inUse} · Free now: ${free} · This week: ${Math.round(weekPct)}% booked`}
      </p>

      {/* Tablets and computers: a box per hall */}
      <div className="hidden gap-4 md:grid md:grid-cols-2 xl:grid-cols-3">
        {boxes.map((b) => (
          <section key={b.hall.id} className="min-w-0 rounded-2xl border bg-card p-3" aria-label={b.hall.name}>
            <BoxHeader {...b} data={data} />
            <HallWeek {...common} hall={b.hall} bars={b.bars} open={b.open} hours={b.use.hours} size="mini" />
          </section>
        ))}
      </div>
      {/* Phones: one hall, one day */}
      <PhoneBoxes boxes={boxes} common={common} />

      {data.canEdit || data.canBook ? <p className="text-sm text-muted-foreground">Pick a date from today on to {data.canBook ? "book it, " : ""}{data.canEdit ? "block it, hold it for our own use, or give it its own price" : ""}. Pick a booking to open it.</p> : null}
      {dialog}
    </div>
  );
}

type Box = { hall: Hall; bars: TimelineBar[]; open: Span; use: { hours: number[]; pct: number }; live: { kind: keyof typeof LIVE_CHIP; label: string } };
type Common = { data: VenueTimeline; range: Span; holidayOn: Map<string, TimelineHoliday>; nowMin: number; onPick: (p: PickedDate) => void; onOpenBooking: (id: string) => void };

function BoxHeader({ hall, use, live, data }: Box & { data: VenueTimeline }) {
  return (
    <div className="mb-2 p-1">
      <div className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2">
          <span className="min-w-0 font-semibold text-primary">{hall.name}</span>
          {hall.capacity ? <span className="text-xs text-muted-foreground">{hall.capacity} people</span> : null}
        </span>
        <span className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
          <span className={cn("inline-flex max-w-full items-center truncate rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", LIVE_CHIP[live.kind])} title={live.label}>
            {live.label}
          </span>
          <span className="text-muted-foreground">
            This week: {Math.round(use.pct)}% booked ·{" "}
            <Link href={`/venues/calendar?layout=timeline&view=month&hall=${hall.slug}&date=${data.days[0]}`} className="font-medium text-primary underline-offset-4 hover:underline" title={`See ${hall.name} for the whole month`}>
              Month
            </Link>
          </span>
        </span>
      </div>
    </div>
  );
}

function PhoneBoxes({ boxes, common }: { boxes: Box[]; common: Common }) {
  const { data } = common;
  const todayIdx = data.days.indexOf(data.today);
  const [day, setDay] = useState(todayIdx >= 0 ? todayIdx : 0);
  const [id, setId] = useState(boxes[0]?.hall.id ?? "");
  const touch = useRef<number | null>(null);
  const b = boxes.find((x) => x.hall.id === id) ?? boxes[0];
  if (!b) return null;
  const move = (d: number) => setDay((x) => Math.min(6, Math.max(0, x + d)));
  return (
    <div className="flex flex-col gap-3 md:hidden">
      <Select value={b.hall.id} onValueChange={setId}>
        <SelectTrigger className="h-11 w-full bg-card" aria-label="Hall">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {boxes.map((x) => (
            <SelectItem key={x.hall.id} value={x.hall.id}>
              {x.hall.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <section className="rounded-2xl border bg-card p-3" aria-label={b.hall.name}>
        <BoxHeader {...b} data={data} />
        <div className="mb-2 flex items-center justify-between">
          <Button variant="outline" size="icon-sm" aria-label="Previous day" disabled={day === 0} onClick={() => move(-1)}>
            <ChevronLeft aria-hidden />
          </Button>
          <span className="text-sm font-semibold">
            {LONG_DAY[day]} {formatDate(data.days[day])}
          </span>
          <Button variant="outline" size="icon-sm" aria-label="Next day" disabled={day === 6} onClick={() => move(1)}>
            <ChevronRight aria-hidden />
          </Button>
        </div>
        <div
          onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
          onTouchEnd={(e) => {
            if (touch.current == null) return;
            const dx = e.changedTouches[0].clientX - touch.current;
            if (Math.abs(dx) > 50) move(dx < 0 ? 1 : -1);
            touch.current = null;
          }}
        >
          <HallWeek {...common} hall={b.hall} bars={b.bars} open={b.open} hours={b.use.hours} size="day" days={[day]} />
        </div>
      </section>
    </div>
  );
}

/** One hall's week: days across, hours down; bookings as blocks, set-up days dashed, staff blocks and holds shaded, opening hours clear. */
function HallWeek({ hall, bars, open, hours, size, days, data, range, holidayOn, nowMin, onPick, onOpenBooking }: Common & { hall: Hall; bars: TimelineBar[]; open: Span; hours: number[]; size: keyof typeof PX_PER_HOUR; days?: number[] }) {
  const dates = data.days;
  const show = days ?? [0, 1, 2, 3, 4, 5, 6];
  const pxH = PX_PER_HOUR[size];
  const height = ((range.to - range.from) / 60) * pxH;
  const y = (min: number) => ((Math.max(range.from, Math.min(range.to, min)) - range.from) / 60) * pxH;
  const labelW = size === "mini" ? "w-8" : "w-11";
  const text = size === "mini" ? "text-[9px]" : "text-xs";

  return (
    <div className={cn("select-none", text)}>
      {/* Day names */}
      <div className="flex">
        <div className={cn("shrink-0", labelW)} />
        {show.map((d) => {
          const hol = holidayOn.get(dates[d]);
          return (
            <div key={d} title={hol ? `${hol.name} (${hol.kind === "NATIONAL" ? "national holiday" : "Auto Cluster holiday"})` : undefined} className={cn("min-w-0 flex-1 truncate pb-1 text-center font-medium text-muted-foreground", dates[d] === data.today && "text-primary", hol && HOLIDAY_COL[hol.kind].text)}>
              {DAY_NAMES[d]} {Number(dates[d].slice(8))}
            </div>
          );
        })}
      </div>
      <div className="flex">
        {/* Hours down the side, every 2 hours */}
        <div className={cn("relative shrink-0", labelW)} style={{ height }}>
          {hourLabels(range).map((m) => (
            <span key={m} className="absolute right-1 -translate-y-1/2 text-muted-foreground tabular-nums" style={{ top: y(m) }}>
              {hh(m)}
            </span>
          ))}
        </div>
        {show.map((d) => {
          const date = dates[d];
          const hol = holidayOn.get(date);
          const cell = data.cells[`${hall.id}|${date}`];
          const staff = staffOn(data.cells, hall, date);
          const parts = bars.flatMap((b) => {
            const p = partOn(b, date, open);
            return p ? [{ b, p }] : [];
          });
          const { lane, count } = lanes(parts.map(({ b, p }) => ({ key: b.id, from: p.from, to: p.to })));
          return (
            <div
              key={d}
              role="button"
              tabIndex={0}
              aria-label={`${hall.name}, ${LONG_DAY[d]} ${formatDate(date)}`}
              onClick={() => onPick({ hall, date })}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onPick({ hall, date }))}
              title={hol ? `${hol.name} (${hol.kind === "NATIONAL" ? "national holiday" : "Auto Cluster holiday"})` : undefined}
              className={cn("relative min-w-0 flex-1 cursor-pointer border-l border-slate-200 first:border-l-0 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", hol && HOLIDAY_COL[hol.kind].bg)}
              style={{ height }}
            >
              {/* Hour lines */}
              {Array.from({ length: Math.round((range.to - range.from) / 60) }, (_, i) => (
                <div key={i} className="absolute inset-x-0 border-t border-slate-200" style={{ top: (i * 60 * pxH) / 60 }} />
              ))}
              {/* Outside opening hours */}
              {[
                { from: range.from, to: open.from },
                { from: open.to, to: range.to },
              ]
                .filter((w) => w.to > w.from)
                .map((w, i) => (
                  <div key={i} className="pointer-events-none absolute inset-x-0 bg-slate-100/80" style={{ top: y(w.from), height: Math.max(0, y(w.to) - y(w.from)) }} />
                ))}
              {/* Blocked, or held by staff, all day */}
              {staff ? (
                <div
                  title={`${staff === "BLOCKED" ? "Blocked" : "Staff hold"}${cell?.reason ? `: ${cell.reason}` : ""}${cell?.via ? ` (through ${cell.via})` : ""}`}
                  className={cn("pointer-events-none absolute inset-x-0.5 overflow-hidden rounded-sm border px-0.5", staff === "BLOCKED" ? "border-zinc-300 bg-zinc-200 text-zinc-800" : "border-violet-200 bg-violet-100 text-violet-900")}
                  style={{ top: y(open.from), height: Math.max(3, y(open.to) - y(open.from)) }}
                >
                  {staff === "BLOCKED" ? "Blocked" : "Hold"}
                </div>
              ) : null}
              {/* Bookings */}
              {parts.map(({ b, p }) => {
                const top = y(p.from);
                const h = Math.max(size === "mini" ? 4 : 14, y(p.to) - top);
                const l = lane.get(b.id) ?? 0;
                const st = BOOKING_STATUS[b.status];
                const setup = p.kind === "setup";
                const label = setup ? (date < b.eventStart ? "Set-up" : "Dismantling") : "Event";
                const times = setup ? "" : `${hh(p.from)}-${hh(p.to)}`;
                return (
                  <button
                    key={`${b.id}-${d}`}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenBooking(b.id);
                    }}
                    title={[`${b.bookingNo} · ${b.companyName}`, b.eventName, `${label}${times ? ` ${times}` : ""}`, `${st.label}${b.via ? ` · through ${b.via}` : ""}`].filter(Boolean).join("\n")}
                    aria-label={`${b.bookingNo}, ${b.companyName}, ${label}, ${formatDate(date)}${times ? `, ${times}` : ""}, ${st.label}`}
                    className={cn("absolute z-[5] overflow-hidden rounded-sm border text-left leading-tight shadow-sm", setup ? "border-dashed bg-white/80 text-muted-foreground" : st.cls, b.via && !setup && "border-dashed opacity-80")}
                    style={{ top, height: h, left: `calc(${(l / count) * 100}% + 1px)`, width: `calc(${100 / count}% - 2px)` }}
                  >
                    {size === "mini" ? (
                      h >= 16 ? (
                        <span className="block px-0.5">
                          <span className="block truncate font-semibold tabular-nums">{setup ? (date < b.eventStart ? "Set-up" : "Dism.") : shortNo(b.bookingNo)}</span>
                          {h >= 30 && !setup ? <span className="block truncate">{b.companyName}</span> : null}
                        </span>
                      ) : null
                    ) : (
                      <span className="block px-1 py-0.5">
                        <span className="block truncate font-semibold tabular-nums">{setup ? label : shortNo(b.bookingNo)}</span>
                        {h >= 34 ? <span className="block truncate">{b.companyName}</span> : null}
                        {h >= 48 && times ? <span className="block truncate tabular-nums opacity-80">{times}</span> : null}
                      </span>
                    )}
                  </button>
                );
              })}
              {/* Now */}
              {date === data.today && nowMin >= range.from && nowMin <= range.to ? <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-red-500" style={{ top: y(nowMin) }} aria-label="Now" /> : null}
            </div>
          );
        })}
      </div>
      {/* Hours taken per day */}
      <div className="mt-1 flex border-t pt-1">
        <div className={cn("shrink-0 text-muted-foreground", labelW)} />
        {show.map((d) => (
          <div key={d} className="min-w-0 flex-1 truncate text-center font-medium text-muted-foreground tabular-nums">
            {hoursText(hours[d])}
          </div>
        ))}
      </div>
    </div>
  );
}
