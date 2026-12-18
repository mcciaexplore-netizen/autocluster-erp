/**
 * Payment Desk date helpers (India time). Pure: nothing here reads the clock. Every function that
 * needs "now" takes it as a parameter, so business dates stay testable and the server decides what
 * "today" is.
 *
 * Dates that the module stores in `date` columns are plain `YYYY-MM-DD` strings; timestamps are
 * `Date` values. Both are formatted for people with the helpers below (day/month/year, India time).
 */
import { todayInIndia } from "../tickets";

export const IST_TIME_ZONE = "Asia/Kolkata";

const istDateParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The calendar year, month (1-12) and day of an instant as seen in India. */
export function istCalendarParts(value: Date | string): { year: number; month: number; day: number } {
  const date = value instanceof Date ? value : new Date(value);
  const parts = Object.fromEntries(istDateParts.formatToParts(date).map((part) => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

/** Today's date in India as YYYY-MM-DD. `now` is required: the caller owns the clock. */
export function todayInIst(now: Date): string {
  return todayInIndia(now);
}

/** Formats a PostgreSQL `date` value (YYYY-MM-DD) as DD/MM/YYYY without converting it through a time zone. */
export function formatDateOnly(value: string | null | undefined): string {
  if (!value) return "-";
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return value;
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

/** Adds (or subtracts) calendar days to a YYYY-MM-DD string. */
export function addCalendarDays(value: string, days: number): string {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

/** Day of the week of a YYYY-MM-DD string (0 = Sunday). */
export function calendarDayOfWeek(value: string): number {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** Whole calendar days from `start` to `end` (both YYYY-MM-DD). Positive when `end` is later. */
export function calendarDaysBetween(start: string, end: string): number {
  return Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
}

/** "2026-10-06" -> "06 Oct". */
export function formatDateOnlyShort(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, day)));
}

/** A timestamp as DD/MM/YYYY in India time. */
export function formatIstDate(value: Date | string | null | undefined): string {
  if (!value) return "-";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(value instanceof Date ? value : new Date(value));
}

/** A timestamp as DD/MM/YYYY, hh:mm am/pm in India time. */
export function formatIstDateTime(value: Date | string | null | undefined): string {
  if (!value) return "-";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(value instanceof Date ? value : new Date(value));
}
