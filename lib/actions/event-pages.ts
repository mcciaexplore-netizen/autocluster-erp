"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { saveEventPage } from "@/db/event-page-writer";
import { UserFacingError } from "@/db/quote-writer";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import { MAX_PAGE_HTML } from "@/lib/events/page-html";

type Result<T> = { ok: true; data: T } | { ok: false; message: string };

const input = z.object({ eventId: z.string().uuid(), mode: z.enum(["visual", "html"]), html: z.string().max(MAX_PAGE_HTML, { message: "This page is too long. Remove some text or smaller pictures." }) });

/**
 * Saves the page of an event (what the website shows on the event's own page). The page is cleaned before it is stored;
 * what comes back is exactly what was stored, plus a plain note of anything that had to be left out.
 */
export async function saveEventPageAction(eventId: string, mode: "visual" | "html", html: string): Promise<Result<{ html: string; removed: string[]; updatedAt: string }>> {
  const g = await allow("events.edit");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const v = input.parse({ eventId, mode, html });
    const r = await saveEventPage(db, v.eventId, { mode: v.mode, html: v.html }, g.me.id);
    await logActivity({ area: "Events", action: "page", summary: `Edited the page of event ${r.event.title}`, entityType: "event", entityId: r.event.id });
    revalidatePath("/", "layout");
    return { ok: true, data: { html: r.html, removed: r.removed, updatedAt: r.updatedAt.toISOString() } };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the page." };
    console.error("event page", e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}
