/**
 * The Venues calendar's hall boxes (like Planning's department board): where each booking sits in a hall's day (hours
 * down the side), which hours the boxes show, how much of the week a hall is taken, and what it is doing right now.
 * Pure, India time. Dates are "YYYY-MM-DD", times "HH:MM", minutes are from midnight.
 */
import type { BookingStatus } from "./booking-rules";

export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const DAY = 1440;

/** What the boxes need to know of a booking's dates and times. */
export interface BarTimes {
  eventStart: string;
  eventEnd: string;
  /** With an exhibition hall's set-up and dismantling days. */
  blockedStart: string;
  blockedEnd: string;
  startTime: string | null;
  endTime: string | null;
  schedule: { date: string; from: string; to: string }[] | null;
}

/** A booking's time on one date; null when it has no times (the whole date is taken). */
export function timesOn(b: BarTimes, date: string): { from: number; to: number } | null {
  const s = b.schedule?.find((x) => x.date === date);
  if (s) return { from: toMin(s.from), to: toMin(s.to) };
  return b.startTime && b.endTime ? { from: toMin(b.startTime), to: toMin(b.endTime) } : null;
}

export interface Span {
  from: number;
  to: number;
}
export interface DayPart extends Span {
  kind: "event" | "setup";
}

/** A hall's opening hours as minutes. */
export const openSpan = (h: { openFrom: string; openTo: string }): Span => ({ from: toMin(h.openFrom), to: toMin(h.openTo) });

/**
 * The part of one date a booking takes: set-up and dismantling days take the hall's whole opening time; an event day
 * takes its times, or the whole opening time when it has none. Null when the booking does not touch that date.
 */
export function partOn(b: BarTimes, date: string, open: Span): DayPart | null {
  if (date < b.blockedStart || date > b.blockedEnd) return null;
  if (date < b.eventStart || date > b.eventEnd) return { kind: "setup", ...open };
  const t = timesOn(b, date);
  if (!t) return { kind: "event", ...open };
  return { kind: "event", from: t.from, to: t.to > t.from ? t.to : DAY };
}

/** The hours the boxes show: the halls' opening hours plus an hour either side (whole hours), or the whole day. */
export function boxRange(halls: { openFrom: string; openTo: string }[], full24: boolean): Span {
  if (full24 || !halls.length) return { from: 0, to: DAY };
  const from = Math.max(0, Math.min(...halls.map((h) => toMin(h.openFrom))) - 60);
  const to = Math.min(DAY, Math.max(...halls.map((h) => toMin(h.openTo))) + 60);
  return { from: Math.floor(from / 60) * 60, to: Math.min(DAY, Math.ceil(to / 60) * 60) };
}

/** Minutes covered by the spans, counting overlaps once. */
export function coveredMinutes(spans: Span[]): number {
  let total = 0;
  let curFrom = -1;
  let curTo = -1;
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    if (s.from > curTo) {
      if (curTo > curFrom) total += curTo - curFrom;
      curFrom = s.from;
      curTo = s.to;
    } else curTo = Math.max(curTo, s.to);
  }
  return total + (curTo > curFrom ? curTo - curFrom : 0);
}

/** The time taken on one date inside the hall's opening hours: its bookings, and the whole day when staff blocked or held it. */
export function takenSpans(date: string, bars: BarTimes[], staffTaken: boolean, open: Span): Span[] {
  const spans: Span[] = staffTaken ? [open] : [];
  for (const b of bars) {
    const p = partOn(b, date, open);
    if (p) spans.push({ from: Math.max(open.from, p.from), to: Math.min(open.to, p.to) });
  }
  return spans.filter((s) => s.to > s.from);
}

/** Hours taken on each date ("6.5"), and the share of the opening time taken over all of them (0 to 100). */
export function weekUse(dates: string[], bars: BarTimes[], staffTaken: (date: string) => boolean, open: Span): { hours: number[]; pct: number } {
  const minutes = dates.map((d) => coveredMinutes(takenSpans(d, bars, staffTaken(d), open)));
  const capacity = (open.to - open.from) * dates.length;
  return { hours: minutes.map((m) => Math.round((m / 60) * 10) / 10), pct: capacity > 0 ? (minutes.reduce((a, b) => a + b, 0) / capacity) * 100 : 0 };
}

/** Bookings that overlap in time sit side by side: the lane of each, and how many lanes there are. */
export function lanes(items: { key: string; from: number; to: number }[]): { lane: Map<string, number>; count: number } {
  const laneEnd: number[] = [];
  const lane = new Map<string, number>();
  for (const s of [...items].sort((a, b) => a.from - b.from)) {
    let i = laneEnd.findIndex((e) => e <= s.from);
    if (i < 0) i = laneEnd.push(0) - 1;
    laneEnd[i] = s.to;
    lane.set(s.key, i);
  }
  return { lane, count: Math.max(1, laneEnd.length) };
}

/** Minutes from India midnight of that moment. */
export function istMinutes(nowIso: string): number {
  const d = new Date(Date.parse(nowIso) + 330 * 60_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export type LiveKind = "running" | "booked" | "free" | "blocked";
export interface LiveStatus {
  kind: LiveKind;
  label: string;
}

const REGISTERED: BookingStatus[] = ["ADVANCE_PAID", "CONFIRMED", "COMPLETED"];

/**
 * What a hall is doing right now: in use (a registered booking whose time it is), set-up or dismantling today, blocked or
 * held by staff today, a booking later today, or free. Bookings that are only pencilled or requested show as held.
 */
export function liveStatusOf(today: string, nowMin: number, bars: (BarTimes & { status: BookingStatus; companyName: string })[], staff: "BLOCKED" | "STAFF_HOLD" | null, open: Span): LiveStatus {
  const todays = bars.flatMap((b) => {
    const p = partOn(b, today, open);
    return p ? [{ b, p }] : [];
  });
  const now = todays.find(({ p }) => p.kind === "event" && nowMin >= p.from && nowMin < p.to);
  if (now) return REGISTERED.includes(now.b.status) ? { kind: "running", label: `In use now: ${now.b.companyName}` } : { kind: "booked", label: `Held now: ${now.b.companyName}` };
  const setup = todays.find(({ p }) => p.kind === "setup");
  if (setup) return { kind: "booked", label: `${today < setup.b.eventStart ? "Set-up" : "Dismantling"} today: ${setup.b.companyName}` };
  if (staff === "BLOCKED") return { kind: "blocked", label: "Blocked today" };
  if (staff === "STAFF_HOLD") return { kind: "booked", label: "Staff hold today" };
  const later = todays.filter(({ p }) => p.kind === "event" && p.from > nowMin).sort((a, b) => a.p.from - b.p.from)[0];
  if (later) return { kind: "booked", label: `Booked today ${String(Math.floor(later.p.from / 60)).padStart(2, "0")}:${String(later.p.from % 60).padStart(2, "0")}: ${later.b.companyName}` };
  return { kind: "free", label: "Free" };
}
