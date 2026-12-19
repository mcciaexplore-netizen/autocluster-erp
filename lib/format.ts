import { formatINR, toPaise } from "./pricing";

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const dateFmtIndia = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * "2026-11-18" -> "18 Nov 2026". A plain day is shown as it is. A moment (a Date, or a timestamp with a time such as "2026-12-19T19:10:00Z")
 * is shown on its day in INDIA, whatever the computer's time zone: that one is 20 Dec 2026, not the 19th (issue #40). Cutting a
 * timestamp's first 10 letters gives its day in UTC, which is a day early between midnight and 5:30 am here.
 */
export function formatDate(iso: string | Date | null | undefined): string {
  if (!iso) return "";
  if (typeof iso === "string" && iso.length <= 10) return dateFmt.format(new Date(`${iso.slice(0, 10)}T00:00:00`));
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return typeof iso === "string" ? dateFmt.format(new Date(`${iso.slice(0, 10)}T00:00:00`)) : "";
  return dateFmtIndia.format(d);
}

/** Today's date as YYYY-MM-DD in local time. */
export function todayIso(): string {
  return toIso(new Date());
}

export function toIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return toIso(d);
}

/** Formats a money value stored as a numeric string in the database. null = hidden from this person. */
export function money(rupees: string | number | null): string {
  return rupees == null ? "Hidden" : formatINR(toPaise(rupees));
}
