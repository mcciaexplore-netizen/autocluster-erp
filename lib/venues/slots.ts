/**
 * Venues: time slots on a day (no database). An hourly hall can take several bookings on the same date as long as their
 * times don't overlap: 1:00 to 2:00 pm and 2:30 to 3:30 pm both fit, 1:00 to 2:00 and 1:30 to 2:30 don't. A slot that ends
 * exactly when the next one starts is fine. Day-priced halls (an exhibition hall) are taken for whole dates as before.
 * Times are India "HH:MM"; minutes count from midnight.
 */
import type { VenueTier } from "@/db/schema";

export const isTime = (s: string | null | undefined): s is string => !!s && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** "1:00 pm", "2:30 pm", "12:00 am". */
export function timeLabel(t: string): string {
  const m = toMin(t);
  const h = Math.floor(m / 60);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/** "1:00 pm to 2:00 pm". */
export const slotLabel = (from: string, to: string) => `${timeLabel(from)} to ${timeLabel(to)}`;

/** Halls that are booked by the hour (the others by the whole date). */
export const isSlotHall = (h: { pricingMode: string }) => h.pricingMode === "hourly";

export interface Slot {
  from: string;
  to: string;
}

/** Do two slots on the same date share any time? One ending when the other starts does not count. */
export const slotsOverlap = (a: Slot, b: Slot) => toMin(a.from) < toMin(b.to) && toMin(b.from) < toMin(a.to);

/** The shortest duration price that covers a slot of this many minutes, or null when the slot is longer than the longest. */
export function tierFor(tiers: VenueTier[], minutes: number): VenueTier | null {
  return [...tiers].sort((a, b) => a.hours - b.hours).find((t) => t.hours * 60 >= minutes) ?? null;
}

/** A slot's length as words: "1 hour", "1 hour 30 minutes", "45 minutes". */
export function lengthText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h ? `${h} hour${h === 1 ? "" : "s"}` : "";
  const mins = m ? `${m} minutes` : "";
  return [hours, mins].filter(Boolean).join(" ");
}

/** The free stretches of an opening day between the slots already booked (booked slots may overlap each other, e.g. a hold and a booking). */
export function freeSlots(open: Slot, booked: Slot[]): Slot[] {
  const sorted = booked.map((b) => ({ from: toMin(b.from), to: toMin(b.to) })).sort((a, b) => a.from - b.from);
  const out: Slot[] = [];
  let cursor = toMin(open.from);
  const end = toMin(open.to);
  for (const b of sorted) {
    if (b.to <= cursor) continue;
    if (b.from > cursor) out.push({ from: fromMin(cursor), to: fromMin(Math.min(b.from, end)) });
    cursor = Math.max(cursor, b.to);
    if (cursor >= end) break;
  }
  if (cursor < end) out.push({ from: fromMin(cursor), to: fromMin(end) });
  return out.filter((s) => toMin(s.to) > toMin(s.from));
}
