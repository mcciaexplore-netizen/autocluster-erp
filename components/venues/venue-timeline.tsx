"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format";
import { BOOKING_STATUS } from "@/lib/venues/booking-rules";
import { lanes, timesOn } from "@/lib/venues/box-rules";
import { HOLIDAY_KIND } from "@/lib/venues/holidays";
import { PAY_STATUS } from "@/lib/venues/home-rules";
import { addDaysTo, DAY_STATUS } from "@/lib/venues/rules";
import type { CalendarHall, TimelineBar, TimelineHoliday, VenueTimeline } from "@/lib/venues-data";
import { dateRange, rupees } from "./booking-bits";
import { type PickedDate, useDayDialog } from "./day-dialog";

const LABEL = 184;
/** The narrowest a date's column gets before the calendar scrolls sideways. */
const COL_MIN = { day: 16, week: 104, "2w": 76, month: 32 } as const;
const ROW_H = 72;
const QUARTERS = 96;

const dayMs = 86_400_000;
const dayIndex = (first: string, d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / dayMs);
const WEEKDAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
const dayName = (d: string) => WEEKDAY.format(new Date(`${d}T00:00:00Z`));
const isWeekend = (d: string) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());

/** "10:00–14:00" for a booking with times, "Times vary" when each day differs, "" when it has none. */
function timeText(b: TimelineBar): string {
  const set = new Set(b.schedule?.length ? b.schedule.map((s) => `${s.from}–${s.to}`) : b.startTime && b.endTime ? [`${b.startTime}–${b.endTime}`] : []);
  return set.size === 1 ? [...set][0] : set.size > 1 ? "Times vary by day" : "";
}

/** Venues home: one row per hall, one column per date (hours in the Day view), like the machine timeline in Planning. */
export function VenueTimelineView({ data, onOpenBooking }: { data: VenueTimeline; onOpenBooking: (id: string) => void }) {
  const { pick, dialog } = useDayDialog(data, onOpenBooking);
  const { days, view, today } = data;
  const n = days.length;
  const holidayOn = new Map(data.holidays.map((h) => [h.date, h]));

  if (!data.halls.length)
    return (
      <p className="rounded-2xl border bg-card p-6 text-base text-muted-foreground">
        No halls are set up yet. {data.canEdit ? <Link className="font-medium text-primary underline" href="/venues/halls">Add a hall</Link> : "Ask your venue manager to add them."}
      </p>
    );

  const isDay = view === "day";
  const cols = isDay ? QUARTERS : n;
  const template = `${LABEL}px repeat(${cols}, minmax(${COL_MIN[view]}px, 1fr))`;
  const minWidth = LABEL + cols * COL_MIN[view];

  return (
    <div className="flex flex-col gap-3">
      <Legend holidays={data.holidays} />

      {/* Phones: a plain list per hall. */}
      <Agenda data={data} onOpenBooking={onOpenBooking} onPick={pick} />

      {/* The calendar (tablets and computers). */}
      <div className="hidden overflow-x-auto rounded-2xl border bg-card md:block" data-testid="venue-timeline">
        <div style={{ minWidth }}>
          {/* Header: dates (or hours in the Day view). */}
          <div className="grid border-b bg-card" style={{ gridTemplateColumns: template }}>
            <div className="sticky left-0 z-20 flex items-center border-r bg-card px-3 py-2 text-xs font-semibold text-muted-foreground">
              Hall
            </div>
            {isDay
              ? Array.from({ length: 24 }, (_, h) => (
                  <div key={h} className="border-l px-1 py-2 text-xs text-muted-foreground" style={{ gridColumn: `${h * 4 + 2} / span 4` }}>
                    {String(h).padStart(2, "0")}:00
                  </div>
                ))
              : days.map((d, i) => <DayHead key={d} date={d} index={i} view={view} today={today} holiday={holidayOn.get(d)} />)}
          </div>

          {data.halls.map((h) => (
            <HallRow key={h.id} hall={h} data={data} template={template} holidayOn={holidayOn} onPick={pick} onOpenBooking={onOpenBooking} />
          ))}
        </div>
      </div>

      {data.canEdit || data.canBook ? <p className="text-sm text-muted-foreground">Pick a free date from today on to {data.canBook ? "book it, " : ""}{data.canEdit ? "block it, hold it for our own use, or give it its own price" : ""}. Pick a booking to open it.</p> : null}

      {dialog}
    </div>
  );
}

function DayHead({ date, index, view, today, holiday }: { date: string; index: number; view: VenueTimeline["view"]; today: string; holiday: TimelineHoliday | undefined }) {
  const isToday = date === today;
  return (
    <div
      className={cn("flex flex-col items-center justify-center gap-0.5 border-l px-0.5 py-1.5 text-center text-xs leading-tight", isWeekend(date) && "bg-secondary/50", holiday && HOLIDAY_KIND[holiday.kind].cls, isToday && "font-semibold text-primary")}
      style={{ gridColumn: index + 2 }}
      title={holiday ? `${holiday.name} (${HOLIDAY_KIND[holiday.kind].label})` : formatDate(date)}
    >
      <span className={cn("text-muted-foreground", holiday && "text-inherit")}>{view === "month" ? dayName(date).slice(0, 1) : dayName(date)}</span>
      <span className={cn("grid min-w-6 place-items-center rounded-full px-1 text-sm", isToday && "bg-primary text-primary-foreground")}>{Number(date.slice(8))}</span>
      {view !== "month" && (Number(date.slice(8)) === 1 || index === 0) ? <span className="text-[10px] text-muted-foreground">{new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`))}</span> : null}
      {holiday ? <span className={cn("mt-0.5 size-1.5 rounded-full", HOLIDAY_KIND[holiday.kind].dot)} aria-label={holiday.name} /> : null}
    </div>
  );
}

function HallRow({ hall, data, template, holidayOn, onPick, onOpenBooking }: { hall: CalendarHall; data: VenueTimeline; template: string; holidayOn: Map<string, TimelineHoliday>; onPick: (p: PickedDate) => void; onOpenBooking: (id: string) => void }) {
  const { days, view, today } = data;
  const first = days[0];
  const last = days[days.length - 1];
  const isDay = view === "day";
  const bars = data.bars[hall.id] ?? [];
  // An hourly hall takes several bookings on one date (different times): bars that share dates sit one under the other.
  const segs = bars.flatMap((b) => segmentsOf(b, first, last, days, view).map((s) => ({ b, s, key: `${b.id}-${s.kind}-${s.start}` })));
  const { lane, count } = lanes(segs.map(({ s, key }) => ({ key, from: s.start, to: s.end + 1 })));
  const rows = `1 / span ${count}`;

  return (
    <div className="grid border-b last:border-b-0" style={{ gridTemplateColumns: template, gridAutoRows: ROW_H }}>
      {/* Label */}
      <div className="sticky left-0 z-20 flex items-center border-r bg-card px-3" style={{ gridColumn: 1, gridRow: rows }}>
        <div className="min-w-0">
          <Link href={`/venues/calendar?layout=timeline&hall=${hall.slug}&view=month`} className="line-clamp-2 text-sm font-semibold text-primary hover:underline" title={`Open ${hall.name}'s calendar`}>
            {hall.name}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{hall.capacity ? `${hall.capacity} people` : hall.hallType === "exhibition" ? "Exhibition floor" : "Hall"}</p>
        </div>
      </div>

      {/* Dates: each one picks the day's controls (or opens the booking that holds it). */}
      {isDay ? (
        <DateCell hall={hall} date={days[0]} data={data} holiday={holidayOn.get(days[0])} style={{ gridColumn: `2 / span ${QUARTERS}`, gridRow: rows }} onPick={onPick} wide />
      ) : (
        days.map((d, i) => <DateCell key={d} hall={hall} date={d} data={data} holiday={holidayOn.get(d)} style={{ gridColumn: i + 2, gridRow: rows }} onPick={onPick} />)
      )}

      {/* Bookings. */}
      {segs.map(({ b, s, key }) => (
        <BookingBar key={key} bar={b} seg={s} view={view} row={(lane.get(key) ?? 0) + 1} onOpen={() => onOpenBooking(b.id)} />
      ))}

      {/* Now (the Day view of today). */}
      {isDay && days[0] === today ? <NowLine span={count} /> : null}
    </div>
  );
}

function NowLine({ span }: { span: number }) {
  // The browser's clock, in India time, read once per render (the page refreshes when anything changes).
  const parts = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).formatToParts(new Date());
  const mins = Number(parts.find((p) => p.type === "hour")?.value) * 60 + Number(parts.find((p) => p.type === "minute")?.value);
  const col = Math.min(QUARTERS, Math.floor(mins / 15) + 1);
  return <div className="pointer-events-none z-[6] w-0.5 justify-self-start bg-red-500" style={{ gridColumn: col + 1, gridRow: `1 / span ${span}` }} aria-label="Now" />;
}

function DateCell({ hall, date, data, holiday, style, onPick, wide }: { hall: CalendarHall; date: string; data: VenueTimeline; holiday: TimelineHoliday | undefined; style: React.CSSProperties; onPick: (p: PickedDate) => void; wide?: boolean }) {
  const cell = data.cells[`${hall.id}|${date}`];
  const past = date < data.today;
  const staff = cell.status === "BLOCKED" || cell.status === "STAFF_HOLD";
  const s = DAY_STATUS[cell.status];
  const canAct = (data.canEdit && !past) || (data.canBook && !past) || !!cell.booking;
  return (
    <button
      type="button"
      onClick={() => onPick({ hall, date })}
      style={style}
      aria-label={`${hall.name}, ${formatDate(date)}: ${s.label}${cell.booking ? `, ${cell.booking.bookingNo} ${cell.booking.companyName}` : ""}${cell.reason ? `, ${cell.reason}` : ""}${holiday ? `, ${holiday.name}` : ""}`}
      title={[holiday ? `${holiday.name} (${HOLIDAY_KIND[holiday.kind].label})` : null, staff ? `${s.label}${cell.reason ? `: ${cell.reason}` : ""}` : null].filter(Boolean).join(" · ") || undefined}
      className={cn(
        "relative flex min-w-0 items-start justify-start overflow-hidden border-l px-1.5 pt-1 text-left text-[11px] leading-tight transition",
        isWeekend(date) && "bg-secondary/40",
        holiday && (holiday.kind === "NATIONAL" ? "bg-rose-50 dark:bg-rose-950/30" : "bg-amber-50 dark:bg-amber-950/30"),
        staff && (cell.status === "BLOCKED" ? "bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-100" : "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-100"),
        past && "opacity-60",
        date === data.today && !wide && "bg-primary/[0.06]",
        canAct ? "hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" : "cursor-default",
      )}
    >
      {staff ? <span className="line-clamp-2">{wide ? `${s.label}${cell.reason ? `: ${cell.reason}` : ""}` : cell.status === "BLOCKED" ? "Blocked" : "Hold"}</span> : null}
      {!staff && cell.via && cell.booking == null ? <span className="line-clamp-2 text-muted-foreground">{s.label}</span> : null}
      {holiday && !staff && wide ? <span className="line-clamp-2 text-muted-foreground">{holiday.name}</span> : null}
    </button>
  );
}

interface Seg {
  kind: "event" | "setup";
  /** 0-based column of the first and last date shown (Day view: quarter hours). */
  start: number;
  end: number;
  /** The first date of the part, for the label. */
  from: string;
  to: string;
}

/** The parts of a booking inside the window: the event itself, and an exhibition hall's set-up and dismantling days. */
function segmentsOf(b: TimelineBar, first: string, last: string, days: string[], view: VenueTimeline["view"]): Seg[] {
  const parts: { kind: Seg["kind"]; from: string; to: string }[] = [];
  if (b.blockedStart < b.eventStart) parts.push({ kind: "setup", from: b.blockedStart, to: addDaysTo(b.eventStart, -1) });
  parts.push({ kind: "event", from: b.eventStart, to: b.eventEnd });
  if (b.blockedEnd > b.eventEnd) parts.push({ kind: "setup", from: addDaysTo(b.eventEnd, 1), to: b.blockedEnd });
  const out: Seg[] = [];
  for (const p of parts) {
    const from = p.from < first ? first : p.from;
    const to = p.to > last ? last : p.to;
    if (from > to) continue;
    if (view === "day") {
      const date = days[0];
      const t = p.kind === "event" ? timesOn(b, date) : null;
      const a = t ? Math.max(0, Math.floor(t.from / 15)) : 0;
      const z = t ? Math.min(QUARTERS - 1, Math.max(a, Math.ceil(t.to / 15) - 1)) : QUARTERS - 1;
      out.push({ kind: p.kind, start: a, end: z, from: p.from, to: p.to });
    } else out.push({ kind: p.kind, start: dayIndex(first, from), end: dayIndex(first, to), from: p.from, to: p.to });
  }
  return out;
}

function BookingBar({ bar, seg, view, row, onOpen }: { bar: TimelineBar; seg: Seg; view: VenueTimeline["view"]; row: number; onOpen: () => void }) {
  const st = BOOKING_STATUS[bar.status];
  const setup = seg.kind === "setup";
  const time = timeText(bar);
  const span = seg.end - seg.start + 1;
  const narrow = view !== "day" && span === 1;
  const title = [
    `${bar.bookingNo} · ${bar.companyName}`,
    bar.eventName,
    `${setup ? (seg.from < bar.eventStart ? "Set-up" : "Dismantling") : "Event"}: ${dateRange(seg.from, seg.to)}`,
    time,
    `${st.label}${bar.via ? ` · through ${bar.via}` : ""}`,
    `${PAY_STATUS[bar.payStatus].label}: ${rupees(bar.paidPaise)} of ${rupees(bar.totalPaise)}`,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <button
      type="button"
      onClick={onOpen}
      title={title}
      aria-label={`${bar.bookingNo}, ${bar.companyName}, ${st.label}, ${dateRange(seg.from, seg.to)}${time ? `, ${time}` : ""}`}
      style={{ gridColumn: `${seg.start + 2} / ${seg.end + 3}`, gridRow: row }}
      className={cn(
        "z-[5] mx-0.5 my-auto flex h-[calc(100%-14px)] min-w-0 flex-col justify-center overflow-hidden rounded-md border px-1.5 text-left text-xs leading-tight shadow-sm transition hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        setup ? "border-dashed bg-card/80 text-muted-foreground" : st.cls,
        bar.via && !setup && "border-dashed opacity-80",
      )}
    >
      {setup ? (
        <span className="truncate font-medium">{seg.from < bar.eventStart ? "Set-up" : "Dismantling"}</span>
      ) : (
        <>
          <span className="truncate font-semibold">{bar.via ? `${bar.companyName} (via ${bar.via})` : bar.companyName}</span>
          {!narrow ? (
            <span className="truncate opacity-80">
              {[bar.bookingNo, time || bar.eventName].filter(Boolean).join(" · ")}
            </span>
          ) : time ? (
            <span className="truncate opacity-80">{time}</span>
          ) : null}
        </>
      )}
    </button>
  );
}

export function Legend({ holidays }: { holidays: TimelineHoliday[] }) {
  const book = ["PENCIL", "REQUESTED", "APPROVED", "ADVANCE_PAID", "CONFIRMED", "COMPLETED"] as const;
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-wrap items-center gap-2 text-xs sm:text-sm" aria-label="Colours">
        {book.map((s) => (
          <li key={s} className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5", BOOKING_STATUS[s].cls)} title={BOOKING_STATUS[s].help}>
            {BOOKING_STATUS[s].label}
          </li>
        ))}
        <li className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5", DAY_STATUS.BLOCKED.cls)} title={DAY_STATUS.BLOCKED.help}>
          Blocked
        </li>
        <li className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5", DAY_STATUS.STAFF_HOLD.cls)} title={DAY_STATUS.STAFF_HOLD.help}>
          Staff hold
        </li>
        <li className="inline-flex items-center rounded-full border border-dashed px-2.5 py-0.5 text-muted-foreground" title="An exhibition hall's set-up and dismantling days">
          Set-up / dismantling
        </li>
        {(["AUTO_CLUSTER", "NATIONAL"] as const).map((k) => (
          <li key={k} className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span className={cn("size-2 rounded-full", HOLIDAY_KIND[k].dot)} aria-hidden /> {HOLIDAY_KIND[k].label}
          </li>
        ))}
      </ul>
      {holidays.length ? (
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Holidays in this period:</span>{" "}
          {holidays.map((h, i) => (
            <span key={h.date}>
              {i ? " · " : ""}
              {formatDate(h.date)} {h.name} <span className="text-xs">({h.kind === "NATIONAL" ? "National" : "Auto Cluster"})</span>
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

/** Phones: for each hall, what is booked or blocked in the period, in date order. */
function Agenda({ data, onOpenBooking, onPick }: { data: VenueTimeline; onOpenBooking: (id: string) => void; onPick: (p: PickedDate) => void }) {
  const first = data.days[0];
  const last = data.days[data.days.length - 1];
  return (
    <div className="flex flex-col gap-3 md:hidden">
      {data.halls.map((h) => {
        const bars = (data.bars[h.id] ?? []).filter((b) => b.eventEnd >= first && b.eventStart <= last);
        const blocked = data.days.filter((d) => ["BLOCKED", "STAFF_HOLD"].includes(data.cells[`${h.id}|${d}`]?.status ?? ""));
        return (
          <section key={h.id} className="overflow-hidden rounded-2xl border bg-card" aria-label={h.name}>
            <div className="flex items-center gap-3 border-b p-3">
              <div className="min-w-0">
                <h3 className="font-semibold text-primary">{h.name}</h3>
                <p className="text-sm text-muted-foreground">{h.capacity ? `${h.capacity} people` : "Exhibition floor"}</p>
              </div>
            </div>
            <ul className="divide-y">
              {bars.map((b) => (
                <li key={b.id}>
                  <button type="button" onClick={() => onOpenBooking(b.id)} className="flex w-full flex-col gap-0.5 p-3 text-left">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 font-medium wrap-anywhere">{b.companyName}</span>
                      <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-xs", BOOKING_STATUS[b.status].cls)}>{BOOKING_STATUS[b.status].label}</span>
                    </span>
                    <span className="text-sm">{dateRange(b.eventStart, b.eventEnd)}{timeText(b) ? ` · ${timeText(b)}` : ""}</span>
                    <span className="text-sm text-muted-foreground">{b.bookingNo}{b.via ? ` · through ${b.via}` : ""}</span>
                  </button>
                </li>
              ))}
              {blocked.map((d) => (
                <li key={d}>
                  <button type="button" onClick={() => onPick({ hall: h, date: d })} className="flex w-full flex-col p-3 text-left text-sm">
                    <span className="font-medium">{formatDate(d)}: {DAY_STATUS[data.cells[`${h.id}|${d}`].status].label}</span>
                    <span className="text-muted-foreground">{data.cells[`${h.id}|${d}`].reason}</span>
                  </button>
                </li>
              ))}
              {!bars.length && !blocked.length ? <li className="p-3 text-sm text-muted-foreground">Nothing booked or blocked in this period.</li> : null}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
