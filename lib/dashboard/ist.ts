/** India time helpers for the dashboard's queries: a range of whole days becomes two instants, so an index on the time column can be used. */
import type { DateRange } from "@/lib/date-ranges";

const addDay = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** [from, to): midnight India time at the start of the first day, and at the start of the day after the last. */
export function istBounds(r: Pick<DateRange, "from" | "to">): { from: Date; to: Date } {
  return { from: new Date(`${r.from}T00:00:00+05:30`), to: new Date(`${addDay(r.to, 1)}T00:00:00+05:30`) };
}
