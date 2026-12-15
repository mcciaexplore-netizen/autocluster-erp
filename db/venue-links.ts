/**
 * Halls that share floor space (Exhibition Centre: Hall A, Hall B and Hall A + B). A hall's linked halls
 * are the bigger hall it is part of and the halls that are part of it; two parts of the same hall aren't
 * linked to each other. A date taken on a linked hall can't be booked on this one.
 *
 * Each booking still claims dates on its own hall only (the unique hall-and-date row). Linked halls are
 * checked under one lock shared by the whole group, so two bookings of linked halls can't both get in.
 */
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { venueBookings, venueDays, venueHalls } from "./schema";

type Db = DB | Tx;

/** The halls that share floor space with this one (not the hall itself). */
export async function linkedHalls(db: Db, hallId: string): Promise<{ id: string; name: string }[]> {
  const [h] = await db.select({ partOf: venueHalls.partOfHallId }).from(venueHalls).where(eq(venueHalls.id, hallId));
  if (!h) return [];
  const cond = h.partOf ? or(eq(venueHalls.partOfHallId, hallId), eq(venueHalls.id, h.partOf)) : eq(venueHalls.partOfHallId, hallId);
  return db.select({ id: venueHalls.id, name: venueHalls.name }).from(venueHalls).where(and(cond, ne(venueHalls.id, hallId)));
}

/** The lock for a hall and every hall it shares floor space with (one key for the whole group). */
export async function lockHallGroup(tx: Tx, hallId: string) {
  const [h] = await tx.select({ partOf: venueHalls.partOfHallId }).from(venueHalls).where(eq(venueHalls.id, hallId));
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`venue-hall:${h?.partOf ?? hallId}`}))`);
}

export interface LinkedDay {
  date: string;
  status: string;
  hallName: string;
  booking: { id: string; bookingNo: string; companyName: string; status: string } | null;
}

/** Dates between from and to that a linked hall has taken (anything but a plain open date). */
export async function linkedTakenDays(db: Db, hallId: string, from: string, to: string): Promise<Map<string, LinkedDay>> {
  const out = new Map<string, LinkedDay>();
  const linked = await linkedHalls(db, hallId);
  if (!linked.length) return out;
  const names = new Map(linked.map((l) => [l.id, l.name]));
  const rows = await db
    .select({ hallId: venueDays.hallId, date: venueDays.date, status: venueDays.status, bId: venueBookings.id, bookingNo: venueBookings.bookingNo, companyName: venueBookings.companyName, bStatus: venueBookings.status })
    .from(venueDays)
    .leftJoin(venueBookings, eq(venueBookings.id, venueDays.bookingId))
    .where(and(inArray(venueDays.hallId, [...names.keys()]), ne(venueDays.status, "OPEN"), sql`${venueDays.date} between ${from} and ${to}`));
  for (const r of rows.sort((a, b) => a.date.localeCompare(b.date))) {
    if (out.has(r.date)) continue;
    out.set(r.date, { date: r.date, status: r.status, hallName: names.get(r.hallId) ?? "", booking: r.bId ? { id: r.bId, bookingNo: r.bookingNo!, companyName: r.companyName!, status: r.bStatus! } : null });
  }
  return out;
}

/** Every hall's linked halls, for screens that show many halls at once (calendar, insights). */
export async function hallLinks(db: Db): Promise<Map<string, string[]>> {
  const rows = await db.select({ id: venueHalls.id, partOf: venueHalls.partOfHallId }).from(venueHalls);
  const links = new Map<string, string[]>(rows.map((r) => [r.id, []]));
  for (const r of rows) {
    if (!r.partOf || !links.has(r.partOf)) continue;
    links.get(r.id)!.push(r.partOf);
    links.get(r.partOf)!.push(r.id);
  }
  return links;
}
