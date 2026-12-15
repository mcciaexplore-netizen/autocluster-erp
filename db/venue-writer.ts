/**
 * Venues: halls and the per-date controls (block, staff hold, price override). Works on any
 * database handle (the app, scripts and tests).
 *
 * A date is one venue_days row, unique per hall: whoever writes it first owns it. Staff controls
 * never overwrite a date a booking holds (paying now, pencil or booked), even one taken at the
 * same moment: the upsert only updates rows still in a staff status.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { venueDays, venueHalls } from "./schema";
import { UserFacingError } from "./quote-writer";
import { dayControlSchema, hallSchema, STAFF_STATUSES, type DayControlInput, type HallInput } from "@/lib/venues/rules";

const PG_UNIQUE = "23505";
const isUnique = (e: unknown) => (e as { code?: string })?.code === PG_UNIQUE || (e as { cause?: { code?: string } })?.cause?.code === PG_UNIQUE;

/** Adds or changes a hall. Returns its id and a short summary of what changed (for the Activity log). */
export async function saveHall(db: DB | Tx, input: HallInput): Promise<{ id: string; created: boolean; summary: string }> {
  const parsed = hallSchema.safeParse(input);
  if (!parsed.success) throw new UserFacingError(parsed.error.issues[0]?.message ?? "Some details need a second look.");
  const { id, ...h } = parsed.data;
  const values = {
    ...h,
    capacity: h.capacity,
    area: h.area || null,
    description: h.description || null,
    rateNote: h.rateNote || null,
    gstPct: String(h.gstPct),
    // Only the prices that apply to this kind of hall are kept.
    dayPricePaise: h.pricingMode === "day" ? h.dayPricePaise : null,
    setupDayPricePaise: h.hallType === "exhibition" ? h.setupDayPricePaise : null,
    hourlyTiers: h.pricingMode === "hourly" ? [...h.hourlyTiers].sort((a, b) => a.hours - b.hours) : [],
  };
  // Shared floors are one level deep: Hall A and Hall B are part of Hall A + B, which is part of nothing.
  if (h.partOfHallId) {
    if (h.partOfHallId === id) throw new UserFacingError("A hall can't be part of itself.");
    const [big] = await db.select({ name: venueHalls.name, partOf: venueHalls.partOfHallId }).from(venueHalls).where(eq(venueHalls.id, h.partOfHallId));
    if (!big) throw new UserFacingError("That bigger hall could not be found. Please reload the page.");
    if (big.partOf) throw new UserFacingError(`The ${big.name} is itself part of another hall. Pick the biggest hall.`);
    if (id) {
      const [part] = await db.select({ name: venueHalls.name }).from(venueHalls).where(eq(venueHalls.partOfHallId, id)).limit(1);
      if (part) throw new UserFacingError(`The ${part.name} is part of this hall, so this hall can't be part of another one.`);
    }
  }
  try {
    if (!id) {
      const [row] = await db.insert(venueHalls).values(values).returning({ id: venueHalls.id });
      return { id: row.id, created: true, summary: `Added hall ${h.name}` };
    }
    const [before] = await db.select().from(venueHalls).where(eq(venueHalls.id, id));
    if (!before) throw new UserFacingError("That hall could not be found. Please reload the page.");
    await db.update(venueHalls).set(values).where(eq(venueHalls.id, id));
    return { id, created: false, summary: `Changed hall ${h.name}: ${hallChanges(before, values).join(", ") || "no changes"}` };
  } catch (e) {
    if (isUnique(e)) throw new UserFacingError(`Another hall already uses the web address name "${h.slug}".`);
    throw e;
  }
}

function hallChanges(a: typeof venueHalls.$inferSelect, b: Record<string, unknown>): string[] {
  const out: string[] = [];
  const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  const labels: [keyof typeof a, string][] = [
    ["name", "name"], ["slug", "web address"], ["capacity", "capacity"], ["dayPricePaise", "day rate"], ["setupDayPricePaise", "set-up day rate"],
    ["hourlyTiers", "hourly rates"], ["gstPct", "GST"], ["securityDepositPaise", "security deposit"], ["pencilAllowed", "pencil booking"], ["partOfHallId", "shared floor"],
    ["showOnWebsite", "shown on website"], ["isActive", "active"], ["pricingMode", "pricing"], ["hallType", "kind of hall"],
  ];
  for (const [k, label] of labels) {
    const av = k === "gstPct" ? Number(a[k]) : a[k];
    const bv = k === "gstPct" ? Number(b[k]) : b[k];
    if (!same(av, bv)) out.push(typeof bv === "boolean" ? `${label} ${bv ? "on" : "off"}` : label);
  }
  if (!same(a.layouts, b.layouts) || !same(a.amenities, b.amenities) || !same(a.description, b.description) || !same(a.area, b.area) || !same(a.openFrom, b.openFrom) || !same(a.openTo, b.openTo) || !same(a.rateNote, b.rateNote)) out.push("details");
  return out;
}

export interface DaysResult {
  hallName: string;
  changed: string[];
  /** Dates a booking holds: left as they are. */
  skipped: string[];
}

/**
 * Sets the status and price of one or more dates of a hall. "Free at the usual price" removes the
 * date's row. Past dates (India time) are refused.
 */
export async function setVenueDays(db: DB, input: DayControlInput, by: string, today: string): Promise<DaysResult> {
  const parsed = dayControlSchema.safeParse(input);
  if (!parsed.success) throw new UserFacingError(parsed.error.issues[0]?.message ?? "Some details need a second look.");
  const d = parsed.data;
  const dates = [...new Set(d.dates)].sort();
  if (dates[0] < today) throw new UserFacingError("Dates in the past can't be changed.");
  const [hall] = await db.select().from(venueHalls).where(eq(venueHalls.id, d.hallId));
  if (!hall) throw new UserFacingError("That hall could not be found. Please reload the page.");

  const hourly = hall.pricingMode === "hourly";
  const pricePaise = hourly ? null : d.pricePaise;
  // Only tiers the hall has, and only when they differ from its usual price.
  const tierPrices = hourly && d.tierPrices ? d.tierPrices.filter((t) => hall.hourlyTiers.some((h) => h.hours === t.hours && h.pricePaise !== t.pricePaise)) : [];
  const plain = d.status === "OPEN" && pricePaise == null && !tierPrices.length;
  const staff = [...STAFF_STATUSES] as string[];

  return db.transaction(async (tx) => {
    const existing = await tx.select().from(venueDays).where(and(eq(venueDays.hallId, hall.id), inArray(venueDays.date, dates))).for("update");
    const held = new Set(existing.filter((r) => !staff.includes(r.status)).map((r) => r.date));
    const changed: string[] = [];
    for (const date of dates) {
      if (held.has(date)) continue;
      if (plain) {
        const gone = await tx.delete(venueDays).where(and(eq(venueDays.hallId, hall.id), eq(venueDays.date, date), inArray(venueDays.status, staff))).returning({ id: venueDays.id });
        if (gone.length) changed.push(date);
        continue;
      }
      const values = {
        hallId: hall.id,
        date,
        status: d.status,
        reason: d.status === "OPEN" ? null : d.reason,
        pricePaise,
        tierPrices: tierPrices.length ? tierPrices : null,
        priceNote: pricePaise != null || tierPrices.length ? d.priceNote || null : null,
        updatedBy: by,
        updatedAt: new Date(),
      };
      const rows = await tx
        .insert(venueDays)
        .values(values)
        .onConflictDoUpdate({ target: [venueDays.hallId, venueDays.date], set: values, setWhere: inArray(venueDays.status, staff) })
        .returning({ id: venueDays.id });
      if (rows.length) changed.push(date);
      else held.add(date);
    }
    return { hallName: hall.name, changed, skipped: [...held].sort() };
  });
}

/** Rows of a hall (or every hall) between two dates, for the calendar and the website. */
export async function venueDaysBetween(db: DB | Tx, from: string, to: string, hallIds?: string[]) {
  const where = and(sql`${venueDays.date} between ${from} and ${to}`, hallIds ? inArray(venueDays.hallId, hallIds) : undefined);
  return db.select().from(venueDays).where(where);
}

