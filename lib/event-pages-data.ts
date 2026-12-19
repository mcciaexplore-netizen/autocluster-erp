/**
 * Event page queries. Every function calls connection() first, so data is read fresh at request time (the build never
 * touches the database). The editor's loader checks who is signed in; the public one is open to everyone and only ever
 * returns the page of an event that is switched on for the website. Pages are cleaned again on the way out.
 */
import "server-only";
import { and, eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { eventPages, events, settings } from "@/db/schema";
import { need } from "@/lib/auth/guard";
import { moduleOn } from "@/lib/module-switches";
import { hasPageContent, sanitizeEventHtml } from "@/lib/events/page-html";
import { toPublicEvent, type PublicEvent } from "@/lib/events/rules";
import { todayInIndia } from "@/lib/tickets";

export interface EventPageForEditor {
  event: { id: string; slug: string; title: string; showOnWebsite: boolean };
  /** The event as the website shows it (dates, times and place already worded), for the preview and the templates. */
  preview: PublicEvent;
  page: { mode: "visual" | "html"; html: string; updatedAt: Date } | null;
  org: string;
}

/** The event and its page for the editor (null when the event does not exist). */
export async function getEventPageForEditor(eventId: string): Promise<EventPageForEditor | null> {
  await connection();
  await need("events.view");
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return null;
  const [row] = await db
    .select({ e: events, p: eventPages, org: settings.orgName })
    .from(events)
    .leftJoin(eventPages, eq(eventPages.eventId, events.id))
    .leftJoin(settings, eq(settings.id, 1))
    .where(eq(events.id, eventId));
  if (!row) return null;
  const e = row.e;
  return {
    event: { id: e.id, slug: e.slug, title: e.title, showOnWebsite: e.showOnWebsite },
    preview: toPublicEvent(e, todayInIndia()),
    page: row.p ? { mode: row.p.mode === "html" ? "html" : "visual", html: sanitizeEventHtml(row.p.html).html, updatedAt: row.p.updatedAt } : null,
    org: row.org ?? "",
  };
}

export interface PublicEventPage {
  event: PublicEvent;
  /** Cleaned html, or "" when the event has no page (or an empty one). */
  html: string;
  updatedAt: Date | null;
  org: string;
}

/** An event switched on for the website, with its page. Null when there is no such event or it is hidden. */
export async function publicEventPage(slug: string): Promise<PublicEventPage | null> {
  await connection();
  if (!(await moduleOn("events"))) return null; // Settings > Modules: Events switched off
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) return null;
  const [row] = await db
    .select({ e: events, p: eventPages, org: settings.orgName })
    .from(events)
    .leftJoin(eventPages, eq(eventPages.eventId, events.id))
    .leftJoin(settings, eq(settings.id, 1))
    .where(and(eq(events.showOnWebsite, true), eq(events.slug, slug)));
  if (!row) return null;
  const html = row.p ? sanitizeEventHtml(row.p.html).html : "";
  return { event: toPublicEvent(row.e, todayInIndia()), html: hasPageContent(html) ? html : "", updatedAt: row.p?.updatedAt ?? null, org: row.org ?? "" };
}

/**
 * What the Register / Change event form needs for the page editor inside it: the page written so far (none for a new event)
 * and the organisation's name (the templates use it). Signed-in staff only.
 */
export async function getEventPageContent(eventId: string | null): Promise<{ page: { mode: "visual" | "html"; html: string } | null; org: string }> {
  await connection();
  await need("events.view");
  const [org] = await db.select({ name: settings.orgName }).from(settings).where(eq(settings.id, 1));
  if (!eventId || !/^[0-9a-f-]{36}$/i.test(eventId)) return { page: null, org: org?.name ?? "" };
  const [p] = await db.select().from(eventPages).where(eq(eventPages.eventId, eventId));
  return { page: p ? { mode: p.mode === "html" ? "html" : "visual", html: sanitizeEventHtml(p.html).html } : null, org: org?.name ?? "" };
}
