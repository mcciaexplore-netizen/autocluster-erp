/**
 * The Venues calendar's day panel and the phone's month grid: what is on one date across the halls (every booking, each
 * block or staff hold, the halls with nothing on) and which dates get a dot. Pure: it reads what the calendar already
 * loaded. Dates are "YYYY-MM-DD" (India), times "HH:MM".
 */
import type { BookingStatus } from "./booking-rules";
import { type BarTimes, toMin } from "./box-rules";
import { slotLabel } from "./slots";

/** A booking as the calendar loaded it, on one hall's row (a hall sharing the floor shows it too, with `via` set). */
export interface PanelBar extends BarTimes {
  id: string;
  bookingNo: string;
  status: BookingStatus;
  via: string | null;
  companyName: string;
  eventName: string;
}
export interface PanelCell {
  status: string;
  reason: string | null;
  via: string | null;
}
export interface PanelData {
  halls: { id: string; name: string }[];
  bars: Record<string, PanelBar[]>;
  cells: Record<string, PanelCell>;
}

export interface DayBooking {
  id: string;
  bookingNo: string;
  /** The hall the booking is made for (not a hall that only shares its floor). */
  hall: string;
  /** The event's name, else the company. */
  title: string;
  company: string;
  status: BookingStatus;
  /** "10:00 am to 2:00 pm", "Whole day", "Set-up day" or "Dismantling day". */
  when: string;
  part: "event" | "setup" | "dismantling";
  /** For the order: minutes from midnight, -1 for a whole day. */
  startMin: number;
}
export interface DayBlock {
  hall: string;
  kind: "BLOCKED" | "STAFF_HOLD";
  reason: string;
}
export interface DayItems {
  bookings: DayBooking[];
  blocks: DayBlock[];
  /** Halls with nothing booked, blocked or held on the date. */
  free: string[];
}

/** The booking's time on the date: from its day-by-day schedule, else its times, else the whole date. */
function eventTime(b: BarTimes, date: string): { text: string; startMin: number } {
  const s = b.schedule?.find((x) => x.date === date);
  if (s) return { text: slotLabel(s.from, s.to), startMin: toMin(s.from) };
  if (b.startTime && b.endTime) return { text: slotLabel(b.startTime, b.endTime), startMin: toMin(b.startTime) };
  return { text: "Whole day", startMin: -1 };
}

/** Everything on one date, for every hall the calendar shows. A booking is listed once, even where several halls show it. */
export function dayItems(data: PanelData, date: string): DayItems {
  const seen = new Set<string>();
  const bookings: DayBooking[] = [];
  const blocks: DayBlock[] = [];
  const busy = new Set<string>();
  for (const h of data.halls) {
    for (const b of data.bars[h.id] ?? []) {
      if (date < b.blockedStart || date > b.blockedEnd) continue;
      busy.add(h.id);
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      const part = date < b.eventStart ? "setup" : date > b.eventEnd ? "dismantling" : "event";
      const t = part === "event" ? eventTime(b, date) : { text: part === "setup" ? "Set-up day" : "Dismantling day", startMin: -1 };
      bookings.push({ id: b.id, bookingNo: b.bookingNo, hall: b.via ?? h.name, title: b.eventName || b.companyName, company: b.companyName, status: b.status, when: t.text, part, startMin: t.startMin });
    }
    const cell = data.cells[`${h.id}|${date}`];
    if (cell && (cell.status === "BLOCKED" || cell.status === "STAFF_HOLD")) {
      busy.add(h.id);
      blocks.push({ hall: h.name, kind: cell.status, reason: cell.reason ?? "" });
    } else if (cell && cell.status !== "OPEN") busy.add(h.id);
  }
  bookings.sort((a, b) => a.startMin - b.startMin || a.bookingNo.localeCompare(b.bookingNo));
  return { bookings, blocks, free: data.halls.filter((h) => !busy.has(h.id)).map((h) => h.name) };
}

/** What the month grid draws on a date: a dot for bookings, a dot for blocks and holds. */
export interface DayMark {
  bookings: number;
  blocks: number;
}
export function dayMarks(data: PanelData, dates: string[]): Record<string, DayMark> {
  const out: Record<string, DayMark> = {};
  for (const d of dates) {
    const it = dayItems(data, d);
    out[d] = { bookings: it.bookings.length, blocks: it.blocks.length };
  }
  return out;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** The words a screen reader says for a date of the grid. */
export function markText(m: DayMark | undefined): string {
  if (!m || (!m.bookings && !m.blocks)) return "nothing booked";
  return [m.bookings ? plural(m.bookings, "booking", "bookings") : "", m.blocks ? plural(m.blocks, "block or hold", "blocks or holds") : ""].filter(Boolean).join(", ");
}

/** The first line of the panel: what a past date says, and whether it may take a new booking. Booking rules are not changed here. */
export function dayNote(date: string, today: string): { passed: boolean; text: string | null } {
  const passed = date < today;
  return { passed, text: passed ? "This date has passed." : null };
}
export const mayBookOn = (date: string, today: string, canBook: boolean) => canBook && date >= today;
