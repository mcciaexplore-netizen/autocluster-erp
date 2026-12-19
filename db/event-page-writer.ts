/**
 * Event pages: save the page staff wrote for an event. Kept free of Next.js imports so scripts and tests can use it.
 * Whatever is given is cleaned here (lib/events/page-html.ts), so nothing unclean can reach the database, whoever calls.
 */
import { eq } from "drizzle-orm";
import { MAX_PAGE_HTML, sanitizeEventHtml } from "@/lib/events/page-html";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { eventPages, events } from "./schema";

export type EventPageMode = "visual" | "html";

const NOT_FOUND = "This event could not be found. It may have been deleted.";

/** Saves (or replaces) the page of an event and returns what was stored: the cleaned html and what was left out. */
export async function saveEventPage(db: DB | Tx, eventId: string, v: { mode: EventPageMode; html: string }, userId: string | null) {
  if (v.html.length > MAX_PAGE_HTML) throw new UserFacingError(`This page is too long (more than ${MAX_PAGE_HTML.toLocaleString("en-IN")} characters). Remove some text or smaller pictures.`);
  const cleaned = sanitizeEventHtml(v.html);
  const [ev] = await db.select({ id: events.id, slug: events.slug, title: events.title }).from(events).where(eq(events.id, eventId));
  if (!ev) throw new UserFacingError(NOT_FOUND);
  const [row] = await db
    .insert(eventPages)
    .values({ eventId, mode: v.mode, html: cleaned.html, updatedById: userId })
    .onConflictDoUpdate({ target: eventPages.eventId, set: { mode: v.mode, html: cleaned.html, updatedById: userId, updatedAt: new Date() } })
    .returning({ updatedAt: eventPages.updatedAt });
  return { event: ev, html: cleaned.html, removed: cleaned.removed, updatedAt: row.updatedAt };
}

/** Takes the page away (the event stays). */
export async function clearEventPage(db: DB | Tx, eventId: string) {
  await db.delete(eventPages).where(eq(eventPages.eventId, eventId));
}
