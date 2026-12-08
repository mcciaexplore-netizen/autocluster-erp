/**
 * What the website reads about halls: the list (only active halls with "Show on website" on) and
 * each date's availability and price. Staff holds look like any other blocked date to visitors.
 */
import { and, asc, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { venueHalls } from "@/db/schema";
import { venueDaysBetween } from "@/db/venue-writer";
import { addDaysTo, isDate, priceForDate, publicStatus, type DayStatus } from "./rules";

const shown = and(eq(venueHalls.isActive, true), eq(venueHalls.showOnWebsite, true));

export async function publicHalls(db: DB) {
  const rows = await db.select().from(venueHalls).where(shown).orderBy(asc(venueHalls.sortOrder), asc(venueHalls.name));
  return rows.map((h) => ({
    slug: h.slug,
    name: h.name,
    capacity: h.capacity,
    area: h.area,
    description: h.description,
    layouts: h.layouts,
    amenities: h.amenities,
    hallType: h.hallType,
    pricingMode: h.pricingMode,
    dayPricePaise: h.dayPricePaise,
    setupDayPricePaise: h.setupDayPricePaise,
    hourlyTiers: h.hourlyTiers,
    openFrom: h.openFrom,
    openTo: h.openTo,
    gstPct: Number(h.gstPct),
    securityDepositPaise: h.securityDepositPaise,
    pencilAllowed: h.pencilAllowed,
    rateNote: h.rateNote,
  }));
}

/** Longest range one call may ask for. */
export const MAX_RANGE_DAYS = 400;

export type AvailabilityAnswer =
  | { ok: true; hall: string; from: string; to: string; days: { date: string; status: ReturnType<typeof publicStatus>; dayPricePaise: number | null; tiers: { hours: number; pricePaise: number }[] }[] }
  | { ok: false; status: 400 | 404; error: string };

export async function publicAvailability(db: DB, slug: string, from: string | null, to: string | null): Promise<AvailabilityAnswer> {
  if (!isDate(from) || !isDate(to)) return { ok: false, status: 400, error: "Give the dates as from=YYYY-MM-DD and to=YYYY-MM-DD." };
  if (to < from) return { ok: false, status: 400, error: "The end date is before the start date." };
  if (addDaysTo(from, MAX_RANGE_DAYS) < to) return { ok: false, status: 400, error: `Ask for at most ${MAX_RANGE_DAYS} days at a time.` };
  const [hall] = await db.select().from(venueHalls).where(and(shown, eq(venueHalls.slug, slug)));
  if (!hall) return { ok: false, status: 404, error: "That hall isn't available for booking." };
  const rows = new Map((await venueDaysBetween(db, from, to, [hall.id])).map((r) => [r.date, r]));
  const days = [];
  for (let d = from; d <= to; d = addDaysTo(d, 1)) {
    const r = rows.get(d);
    const p = priceForDate(hall, r);
    days.push({ date: d, status: publicStatus((r?.status ?? "OPEN") as DayStatus), dayPricePaise: p.dayPaise, tiers: p.tiers });
  }
  return { ok: true, hall: hall.slug, from, to, days };
}
