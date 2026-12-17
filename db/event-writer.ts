/**
 * Events: register, change, cancel, show or hide on the website, delete. Kept free of Next.js imports so scripts and
 * tests can use it. The page's rules (slugs, cleaning the form) are in lib/events/rules.ts.
 */
import { eq, like } from "drizzle-orm";
import { isUploadedPoster, posterPath, type PosterChange } from "@/lib/events/poster";
import { eventColumns, eventSlugBase, freeSlug, type EventStatus } from "@/lib/events/rules";
import type { EventFormValues } from "@/lib/validation/events";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { eventPosters, events } from "./schema";

const NOT_FOUND = "This event could not be found. It may have been deleted.";

/** Postgres "unique violation" (the slug was taken a moment ago by another save). */
const isUniqueViolation = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code === "23505" || x?.cause?.code === "23505";
};

/**
 * Settles the event's poster after the other columns are saved. The poster link typed in the form is `link` (null when
 * empty); `current` is what the event had. A picture uploaded now wins; else a typed link wins (and drops any uploaded
 * picture); else "remove" clears it; else an uploaded picture stays and a link that was emptied is cleared.
 */
async function settlePoster(tx: Tx, id: string, slug: string, link: string | null, change: PosterChange, current: string | null) {
  let posterUrl: string | null;
  if (change.kind === "set") {
    await tx
      .insert(eventPosters)
      .values({ eventId: id, contentType: change.contentType, data: change.data })
      .onConflictDoUpdate({ target: eventPosters.eventId, set: { contentType: change.contentType, data: change.data, updatedAt: new Date() } });
    posterUrl = posterPath(slug, Date.now());
  } else if (link) {
    await tx.delete(eventPosters).where(eq(eventPosters.eventId, id));
    posterUrl = link;
  } else if (change.kind === "remove") {
    await tx.delete(eventPosters).where(eq(eventPosters.eventId, id));
    posterUrl = null;
  } else {
    posterUrl = isUploadedPoster(current) ? current : null;
  }
  await tx.update(events).set({ posterUrl }).where(eq(events.id, id));
}

/** Registers an event. It is shown on the website straight away unless the form says otherwise. `poster`: a picture uploaded with it, if any. */
export async function createEvent(db: DB | Tx, v: EventFormValues, userId: string | null, poster: PosterChange = { kind: "keep" }) {
  const cols = eventColumns(v);
  const base = eventSlugBase(cols.title, cols.startDate);
  for (let attempt = 0; ; attempt++) {
    const taken = await db.select({ slug: events.slug }).from(events).where(like(events.slug, `${base}%`));
    const slug = freeSlug(base, taken.map((t) => t.slug));
    try {
      return await db.transaction(async (tx) => {
        const [row] = await tx.insert(events).values({ ...cols, slug, createdById: userId }).returning({ id: events.id, slug: events.slug, title: events.title });
        if (poster.kind === "set") await settlePoster(tx, row.id, row.slug, cols.posterUrl, poster, null);
        return row;
      });
    } catch (e) {
      if (!isUniqueViolation(e) || attempt >= 3) throw e;
    }
  }
}

/** Changes an event. Its website address (slug) stays as it was, so links already shared keep working. */
export async function updateEvent(db: DB | Tx, id: string, v: EventFormValues, poster: PosterChange = { kind: "keep" }) {
  const { posterUrl: link, ...cols } = eventColumns(v);
  return db.transaction(async (tx) => {
    const [before] = await tx.select({ posterUrl: events.posterUrl }).from(events).where(eq(events.id, id));
    if (!before) throw new UserFacingError(NOT_FOUND);
    const [row] = await tx.update(events).set(cols).where(eq(events.id, id)).returning({ id: events.id, slug: events.slug, title: events.title });
    if (!row) throw new UserFacingError(NOT_FOUND);
    await settlePoster(tx, id, row.slug, link, poster, before.posterUrl);
    return row;
  });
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
