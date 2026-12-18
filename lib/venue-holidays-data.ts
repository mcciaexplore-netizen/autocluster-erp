/** Venues > Holidays: the ERP's holiday list, with each holiday's type. */
import "server-only";
import { asc } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { holidays } from "@/db/schema";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { todayInIndia } from "@/lib/tickets";
import { holidayKind, isHolidayFilter, type HolidayFilter, type HolidayKind } from "@/lib/venues/holidays";

export interface HolidayRow {
  id: number;
  date: string;
  name: string;
  kind: HolidayKind;
}

export async function getVenueHolidays(opts: { kind?: string | null; past?: string | null }) {
  await connection();
  const me = await need(["venues.view"]);
  const today = todayInIndia();
  const rows: HolidayRow[] = (await db.select().from(holidays).orderBy(asc(holidays.date))).map((h) => ({ id: h.id, date: h.date, name: h.name, kind: holidayKind(h) }));
  const filter: HolidayFilter = isHolidayFilter(opts.kind) ? opts.kind : "all";
  const showPast = opts.past === "1";
  const ofKind = filter === "all" ? rows : rows.filter((h) => h.kind === filter);
  const upcoming = ofKind.filter((h) => h.date >= today);
  return {
    /** Same rule as the actions (lib/actions/venues.ts): holidays move every department's machine schedules too. */
    canEdit: can(me, "venues.availability") && can(me, "planning.machines", { dept: null }),
    today,
    filter,
    showPast,
    /** Counts for the filter chips, for upcoming holidays. */
    counts: { all: rows.filter((h) => h.date >= today).length, AUTO_CLUSTER: rows.filter((h) => h.kind === "AUTO_CLUSTER" && h.date >= today).length, NATIONAL: rows.filter((h) => h.kind === "NATIONAL" && h.date >= today).length },
    holidays: showPast ? ofKind : upcoming,
    pastCount: ofKind.length - upcoming.length,
  };
}
export type VenueHolidays = Awaited<ReturnType<typeof getVenueHolidays>>;
