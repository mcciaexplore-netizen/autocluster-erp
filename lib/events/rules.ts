/**
 * Events as plain functions (no database, no clock of their own): the address of an event, whether it is still to
 * come, how its dates read, and what the website is given. Shared by the ERP pages, the public page, the public feed
 * and the tests.
 */

export type EventStatus = "SCHEDULED" | "CANCELLED";

/** The columns the rules look at. */
export interface EventLike {
  id: string;
  slug: string;
  title: string;
  category: string | null;
  summary: string | null;
  description: string | null;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  venue: string | null;
  address: string | null;
  posterUrl: string | null;
  registrationUrl: string | null;
  status: string;
}

/** "Design Expo 2027!" -> "design-expo-2027". Letters and digits only, at most 60 characters; "event" when nothing is left. */
export function slugify(title: string): string {
  const s = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return s || "event";
}

/** The address an event gets when it is registered: its name and first day, e.g. "design-expo-2027-2027-01-12". */
export const eventSlugBase = (title: string, startDate: string) => `${slugify(title)}-${startDate}`;

/** The first free slug: the base, then base-2, base-3 ... `taken` is every slug already used that starts with the base. */
export function freeSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Still to come or going on today (today is YYYY-MM-DD, India time). */
export const isUpcoming = (e: Pick<EventLike, "endDate">, today: string) => e.endDate >= today;

export type EventTiming = "upcoming" | "today" | "past";
export function timingOf(e: Pick<EventLike, "startDate" | "endDate">, today: string): EventTiming {
  if (e.endDate < today) return "past";
  if (e.startDate <= today) return "today";
  return "upcoming";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => ({ y: +iso.slice(0, 4), m: +iso.slice(5, 7), d: +iso.slice(8, 10) });

/** "Jan" for 2027-01-12: the same text on the server and in the browser (no locale formatting). */
export const monthShort = (iso: string) => MONTHS[+iso.slice(5, 7) - 1] ?? "";

/** "12 Jan 2027", "12–14 Jan 2027", "30 Jan – 2 Feb 2027" or "30 Dec 2026 – 2 Jan 2027". */
export function dateRangeLabel(startDate: string, endDate: string): string {
  const a = day(startDate);
  const b = day(endDate);
  if (startDate === endDate) return `${a.d} ${MONTHS[a.m - 1]} ${a.y}`;
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[a.m - 1]} ${a.y}`;
  if (a.y === b.y) return `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]} ${a.y}`;
  return `${a.d} ${MONTHS[a.m - 1]} ${a.y} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
}

/** "10:00" -> "10:00 am"; "15:30" -> "3:30 pm". */
export function timeLabel(t: string | null | undefined): string {
  if (!t || !/^\d{2}:\d{2}$/.test(t)) return "";
  const h = +t.slice(0, 2);
  const suffix = h >= 12 ? "pm" : "am";
  return `${h % 12 === 0 ? 12 : h % 12}:${t.slice(3, 5)} ${suffix}`;
}

/** "10:00 am – 4:00 pm", "10:00 am" or "". */
export function timeRangeLabel(start: string | null | undefined, end: string | null | undefined): string {
  const a = timeLabel(start);
  const b = timeLabel(end);
  return a && b ? `${a} – ${b}` : a;
}

/** The venue and address on one line, e.g. "Exhibition Centre, H-Block, Chinchwad". */
export const placeLabel = (e: Pick<EventLike, "venue" | "address">) => [e.venue, e.address].filter(Boolean).join(", ");

/** Cleans what the form sent for storing: trimmed, empty -> null, a missing end date = the start date. */
export function eventColumns(v: {
  title: string; category: string; summary: string; description: string; startDate: string; endDate: string; startTime: string; endTime: string;
  venue: string; address: string; posterUrl: string; registrationUrl: string; showOnWebsite: boolean;
}) {
  const n = (s: string) => (s.trim() === "" ? null : s.trim());
  return {
    title: v.title.trim(),
    category: n(v.category),
    summary: n(v.summary),
    description: n(v.description),
    startDate: v.startDate,
    endDate: v.endDate || v.startDate,
    startTime: n(v.startTime),
    endTime: n(v.endTime),
    venue: n(v.venue),
    address: n(v.address),
    posterUrl: n(v.posterUrl),
    registrationUrl: n(v.registrationUrl),
    showOnWebsite: v.showOnWebsite,
  };
}

/** One event as the website receives it. Nothing internal (ids of people, created or changed times, whether it is hidden). */
export interface PublicEvent {
  id: string;
  slug: string;
  title: string;
  category: string | null;
  summary: string | null;
  description: string | null;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  venue: string | null;
  address: string | null;
  posterUrl: string | null;
  registrationUrl: string | null;
  status: "scheduled" | "cancelled";
  /** upcoming, today (going on now) or past, worked out for India's today when the feed is read. */
  timing: EventTiming;
  /** The dates as a ready-to-show line, e.g. "12–14 Jan 2027". */
  dateLabel: string;
  /** The times as a ready-to-show line, e.g. "10:00 am – 4:00 pm" ("" when none were given). */
  timeLabel: string;
  /** Where it is, as one line ("" when none was given). */
  placeLabel: string;
}

export function toPublicEvent(e: EventLike, today: string): PublicEvent {
  return {
    id: e.id,
    slug: e.slug,
    title: e.title,
    category: e.category,
    summary: e.summary,
    description: e.description,
    startDate: e.startDate,
    endDate: e.endDate,
    startTime: e.startTime,
    endTime: e.endTime,
    venue: e.venue,
    address: e.address,
    posterUrl: e.posterUrl,
    registrationUrl: e.registrationUrl,
    status: e.status === "CANCELLED" ? "cancelled" : "scheduled",
    timing: timingOf(e, today),
    dateLabel: dateRangeLabel(e.startDate, e.endDate),
    timeLabel: timeRangeLabel(e.startTime, e.endTime),
    placeLabel: placeLabel(e),
  };
}
