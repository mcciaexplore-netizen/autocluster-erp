/**
 * Events: register, change, cancel, show or hide on the website, delete. Kept free of Next.js imports so scripts and
 * tests can use it. The page's rules (slugs, cleaning the form) are in lib/events/rules.ts.
 */
import { eq, like } from "drizzle-orm";
import { eventColumns, eventSlugBase, freeSlug, type EventStatus } from "@/lib/events/rules";
import type { EventFormValues } from "@/lib/validation/events";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { events } from "./schema";

const NOT_FOUND = "This event could not be found. It may have been deleted.";

/** Postgres "unique violation" (the slug was taken a moment ago by another save). */
const isUniqueViolation = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code === "23505" || x?.cause?.code === "23505";
};

/** Registers an event. It is shown on the website straight away unless the form says otherwise. */
export async function createEvent(db: DB | Tx, v: EventFormValues, userId: string | null) {
  const cols = eventColumns(v);
  const base = eventSlugBase(cols.title, cols.startDate);
  for (let attempt = 0; ; attempt++) {
    const taken = await db.select({ slug: events.slug }).from(events).where(like(events.slug, `${base}%`));
    const slug = freeSlug(base, taken.map((t) => t.slug));
    try {
      const [row] = await db.insert(events).values({ ...cols, slug, createdById: userId }).returning({ id: events.id, slug: events.slug, title: events.title });
      return row;
    } catch (e) {
      if (!isUniqueViolation(e) || attempt >= 3) throw e;
    }
  }
}

/** Changes an event. Its website address (slug) stays as it was, so links already shared keep working. */
export async function updateEvent(db: DB | Tx, id: string, v: EventFormValues) {
  const [row] = await db.update(events).set(eventColumns(v)).where(eq(events.id, id)).returning({ id: events.id, slug: events.slug, title: events.title });
  if (!row) throw new UserFacingError(NOT_FOUND);
  return row;
}

export async function setEventStatus(db: DB | Tx, id: string, status: EventStatus) {
  const [row] = await db.update(events).set({ status }).where(eq(events.id, id)).returning({ id: events.id, title: events.title });
  if (!row) throw new UserFacingError(NOT_FOUND);
  return row;
}

export async function setEventWebsite(db: DB | Tx, id: string, show: boolean) {
  const [row] = await db.update(events).set({ showOnWebsite: show }).where(eq(events.id, id)).returning({ id: events.id, title: events.title });
  if (!row) throw new UserFacingError(NOT_FOUND);
  return row;
}

export async function deleteEvent(db: DB | Tx, id: string) {
  const [row] = await db.delete(events).where(eq(events.id, id)).returning({ id: events.id, title: events.title });
  if (!row) throw new UserFacingError(NOT_FOUND);
  return row;
}
