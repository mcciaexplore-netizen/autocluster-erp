/**
 * Event queries used by pages and the public feed. Every function calls connection() first, so data is always read
 * fresh at request time (and the build never touches the database). The ERP list checks who is signed in; the public
 * functions are open to everyone and only ever return events that are switched on for the website.
 */
import "server-only";
import { and, asc, desc, eq, gte, ilike, lt, or, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { eventPosters, events, settings } from "@/db/schema";
import { need } from "@/lib/auth/guard";
import { moduleOn } from "@/lib/module-switches";
import { timingOf, toPublicEvent, type EventTiming, type PublicEvent } from "@/lib/events/rules";
import { todayInIndia } from "@/lib/tickets";

export type EventWhen = "upcoming" | "past" | "all";
export const parseEventWhen = (v: string | null | undefined): EventWhen => (v === "past" || v === "all" ? v : "upcoming");

export interface EventListRow {
  id: string;
  slug: string;
  title: string;
  category: string | null;
  summary: string | null;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  venue: string | null;
  address: string | null;
  registrationUrl: string | null;
  posterUrl: string | null;
  showOnWebsite: boolean;
  status: string;
  timing: EventTiming;
}

/** Events for the ERP list: upcoming (soonest first), past (latest first) or all, with how many there are of each. */
export async function listEvents(when: EventWhen, q: string): Promise<{ rows: EventListRow[]; counts: Record<EventWhen, number> }> {
  await connection();
  await need("events.view");
  const today = todayInIndia();
  const search = q.trim();
  const match = search ? or(ilike(events.title, `%${search}%`), ilike(events.venue, `%${search}%`), ilike(events.category, `%${search}%`)) : undefined;
  const upcomingCond = gte(events.endDate, today);
  const [rows, [counts]] = await Promise.all([
    db
      .select()
      .from(events)
      .where(and(when === "upcoming" ? upcomingCond : when === "past" ? lt(events.endDate, today) : undefined, match))
      .orderBy(...(when === "past" ? [desc(events.startDate), desc(events.title)] : when === "all" ? [desc(events.startDate)] : [asc(events.startDate), asc(events.title)]))
      .limit(500),
    db
      .select({
        all: sql<number>`count(*)::int`,
        upcoming: sql<number>`count(*) filter (where ${events.endDate} >= ${today})::int`,
        past: sql<number>`count(*) filter (where ${events.endDate} < ${today})::int`,
      })
      .from(events)
      .where(match),
  ]);
  return {
    rows: rows.map((e) => ({
      id: e.id, slug: e.slug, title: e.title, category: e.category, summary: e.summary, startDate: e.startDate, endDate: e.endDate, startTime: e.startTime, endTime: e.endTime,
      venue: e.venue, address: e.address, registrationUrl: e.registrationUrl, posterUrl: e.posterUrl, showOnWebsite: e.showOnWebsite, status: e.status, timing: timingOf(e, today),
    })),
    counts: { all: counts?.all ?? 0, upcoming: counts?.upcoming ?? 0, past: counts?.past ?? 0 },
  };
}

/** One event for the change form (null when it does not exist). */
export async function getEvent(eventId: string) {
  await connection();
  await need("events.view");
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return null;
  const [row] = await db.select().from(events).where(eq(events.id, eventId));
  return row ?? null;
}

/** The picture uploaded for an event, as a data address the form can show (null when the event has none). */
export async function getEventPosterDataUrl(eventId: string): Promise<string | null> {
  await connection();
  await need("events.view");
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return null;
  const [row] = await db.select({ contentType: eventPosters.contentType, data: eventPosters.data }).from(eventPosters).where(eq(eventPosters.eventId, eventId));
  return row ? `data:${row.contentType};base64,${row.data}` : null;
}

/** The distinct types already used, so the form can suggest them. */
export async function listEventCategories(): Promise<string[]> {
  await connection();
  await need("events.view");
  const rows = await db.selectDistinct({ category: events.category }).from(events).where(sql`${events.category} is not null`).orderBy(asc(events.category));
  return rows.map((r) => r.category).filter((c): c is string => !!c);
}

// ---------------------------------------------------------------------------------------------
// Public: what the website reads
// ---------------------------------------------------------------------------------------------

const shown = eq(events.showOnWebsite, true);

/**
 * The events switched on for the website. `which`: upcoming (default; soonest first, includes ones going on today),
 * past (latest first) or all. `category` and `limit` narrow it. Cancelled events are included, marked "cancelled".
 */
export async function publicEvents(opts: { which?: EventWhen; category?: string | null; limit?: number } = {}): Promise<{ today: string; events: PublicEvent[] }> {
  await connection();
  const today = todayInIndia();
  if (!(await moduleOn("events"))) return { today, events: [] }; // Settings > Modules: Events switched off
  const which = opts.which ?? "upcoming";
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 100), 1), 500);
  const rows = await db
    .select()
    .from(events)
    .where(and(shown, which === "upcoming" ? gte(events.endDate, today) : which === "past" ? lt(events.endDate, today) : undefined, opts.category ? sql`lower(${events.category}) = lower(${opts.category})` : undefined))
    .orderBy(...(which === "past" ? [desc(events.startDate), desc(events.title)] : which === "all" ? [desc(events.startDate)] : [asc(events.startDate), asc(events.title)]))
    .limit(limit);
  return { today, events: rows.map((e) => toPublicEvent(e, today)) };
}

/** The organisation's name for the heading of the public Events page (Settings > Organisation profile). Public: it is on every document. */
export async function publicOrgName(): Promise<string> {
  await connection();
  const [row] = await db.select({ name: settings.orgName }).from(settings).where(eq(settings.id, 1));
  return row?.name ?? "";
}

/** The uploaded poster of an event that is switched on for the website (null when there is none). */
export async function publicEventPoster(slug: string): Promise<{ contentType: string; data: string } | null> {
  await connection();
  if (!(await moduleOn("events"))) return null; // Settings > Modules: Events switched off
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) return null;
  const [row] = await db
    .select({ contentType: eventPosters.contentType, data: eventPosters.data })
    .from(eventPosters)
    .innerJoin(events, eq(events.id, eventPosters.eventId))
    .where(and(shown, eq(events.slug, slug)));
  return row ?? null;
}

/** What the website's header and footer show about the organisation (Settings > Organisation profile). Public: it is on every document. */
export async function publicSiteInfo(): Promise<{ orgName: string; orgAddress: string; orgPhone: string; orgEmail: string; logoUrl: string | null }> {
  await connection();
  const [row] = await db
    .select({ orgName: settings.orgName, orgAddress: settings.orgAddress, orgPhone: settings.orgPhone, orgEmail: settings.orgEmail, logoUrl: settings.logoUrl })
    .from(settings)
    .where(eq(settings.id, 1));
  const logo = row?.logoUrl?.trim() ?? "";
  return {
    orgName: row?.orgName ?? "",
    orgAddress: row?.orgAddress ?? "",
    orgPhone: row?.orgPhone ?? "",
    orgEmail: row?.orgEmail ?? "",
    logoUrl: /^https:\/\/\S+$/i.test(logo) ? logo : null,
  };
}

/** One event by its website address, if it is switched on for the website. */
export async function publicEventBySlug(slug: string): Promise<PublicEvent | null> {
  await connection();
  if (!(await moduleOn("events"))) return null; // Settings > Modules: Events switched off
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) return null;
  const [row] = await db.select().from(events).where(and(shown, eq(events.slug, slug)));
  return row ? toPublicEvent(row, todayInIndia()) : null;
}
