/**
 * India time for the Maintenance forms. A "date and time" box gives a plain "2026-12-20T14:05" with no zone: it always means India time
 * (IST, UTC+05:30), whatever the computer's own clock says. Pure: safe in the browser, the server and the tests.
 */
const IST_MS = 330 * 60_000;

/** "2026-12-20T14:05": the given moment as it reads in India (the value a date-and-time box takes). */
export function istLocal(at: Date): string {
  return new Date(at.getTime() + IST_MS).toISOString().slice(0, 16);
}

/** An India date-and-time box value as an ISO moment; empty or not a date and time: null. */
export function fromIstLocal(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return null;
  const d = new Date(`${s}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** How long a period lasted, in words ("3 h 20 min", "2 days 4 h"); an open period has no length yet. */
export function lasted(from: string, to: string | null): string {
  if (!to) return "still going";
  const mins = Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60_000));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const rest = mins % 60;
  if (days) return `${days} ${days === 1 ? "day" : "days"}${hours ? ` ${hours} h` : ""}`;
  if (hours) return `${hours} h${rest ? ` ${rest} min` : ""}`;
  return `${rest} min`;
}
