/**
 * Events as plain functions (no database, no clock of their own): the address of an event, whether it is still to
 * come, how its dates read, and what the website is given. Shared by the ERP pages, the public page, the public feed
 * and the tests.
 */
import { withoutGrouping } from "@/lib/quotes/strict-number";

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
  /** Whole rupees: null = no fee shown, 0 = Free. */
  price: number | null;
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

// --- What an event's card on the website shows (the same wording in the ERP's preview and on the website) ---

/** "Free", "₹4000" or "" (no fee shown). From 10,000 up the digits are grouped the Indian way: "₹12,500", "₹1,25,000". */
export function priceLabel(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price) || price < 0) return "";
  if (price === 0) return "Free";
  const s = String(Math.trunc(price));
  if (s.length < 5) return `₹${s}`;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `₹${rest},${last3}`;
}

/** The date on the card, without the year: "18 Dec", "18–20 Dec" or "30 Dec – 2 Jan". */
export function cardDateLabel(startDate: string, endDate: string): string {
  if (!startDate) return "";
  const a = day(startDate);
  const b = day(endDate || startDate);
  if (startDate === endDate || !endDate) return `${a.d} ${MONTHS[a.m - 1]}`;
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[a.m - 1]}`;
  return `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]}`;
}

/** "11:00 AM to 5:00 PM", "11:00 AM" or "". */
export function cardTimeLabel(start: string | null | undefined, end: string | null | undefined): string {
  const f = (t: string | null | undefined) => timeLabel(t).replace(" am", " AM").replace(" pm", " PM");
  const a = f(start);
  const b = f(end);
  return a && b ? `${a} to ${b}` : a;
}

/** The place on the card: the venue ("SB Road", "Online"), else the address. */
export const cardPlaceLabel = (e: Pick<EventLike, "venue" | "address">) => e.venue || e.address || "";

/** "2027-01" and "January 2027": the month an event starts in, for the website's month tabs. */
export const monthKey = (iso: string) => iso.slice(0, 7);
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (key: string) => (/^\d{4}-\d{2}$/.test(key) ? `${MONTHS_LONG[+key.slice(5, 7) - 1]} ${key.slice(0, 4)}` : "");

/** Cleans what the form sent for storing: trimmed, empty -> null, a missing end date = the start date. */
export function eventColumns(v: {
  title: string; category: string; summary: string; description: string; startDate: string; endDate: string; startTime: string; endTime: string;
  venue: string; address: string; posterUrl: string; registrationUrl: string; showOnWebsite: boolean; feeKind: "none" | "free" | "paid"; feeAmount: string;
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
    price: priceFromForm(v.feeKind, v.feeAmount),
  };
}

/** The form's fee choice as stored: none -> null, free -> 0, paid -> the whole rupees typed (null when it is not a number). */
export function priceFromForm(kind: "none" | "free" | "paid", amount: string): number | null {
  if (kind === "free") return 0;
  if (kind !== "paid") return null;
  const t = withoutGrouping(amount);
  return t != null && /^\d{1,7}$/.test(t) && Number(t) > 0 ? Number(t) : null;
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
  /** A web address, or (uploaded in the ERP) a path on this site; the feed makes it a full address. */
  posterUrl: string | null;
  registrationUrl: string | null;
  /** Whole rupees: null = no fee shown, 0 = Free. */
  price: number | null;
  status: "scheduled" | "cancelled";
  /** upcoming, today (going on now) or past, worked out for India's today when the feed is read. */
  timing: EventTiming;
  /** The dates as a ready-to-show line, e.g. "12–14 Jan 2027". */
  dateLabel: string;
  /** The times as a ready-to-show line, e.g. "10:00 am – 4:00 pm" ("" when none were given). */
  timeLabel: string;
  /** Where it is, as one line ("" when none was given). */
  placeLabel: string;
  /** What the event's card shows: "Free", "₹4000" or "" when no fee is shown. */
  priceLabel: string;
  /** The date as on the card, without the year: "18 Dec", "18–20 Dec". */
  cardDate: string;
  /** The time as on the card: "11:00 AM to 5:00 PM". */
  cardTime: string;
  /** The place as on the card: the venue ("SB Road", "Online"), else the address. */
  cardPlace: string;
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
    price: e.price,
    status: e.status === "CANCELLED" ? "cancelled" : "scheduled",
    timing: timingOf(e, today),
    dateLabel: dateRangeLabel(e.startDate, e.endDate),
    timeLabel: timeRangeLabel(e.startTime, e.endTime),
    placeLabel: placeLabel(e),
    priceLabel: priceLabel(e.price),
    cardDate: cardDateLabel(e.startDate, e.endDate),
    cardTime: cardTimeLabel(e.startTime, e.endTime),
    cardPlace: cardPlaceLabel(e),
  };
}
