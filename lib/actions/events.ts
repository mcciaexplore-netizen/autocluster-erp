"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { createEvent, deleteEvent, setEventStatus, setEventWebsite, updateEvent } from "@/db/event-writer";
import { UserFacingError } from "@/db/quote-writer";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import { parsePosterInput } from "@/lib/events/poster";
import { eventFormSchema, type EventFormValues } from "@/lib/validation/events";

type Result<T> = { ok: true; data: T } | { ok: false; message: string };
const id = z.string().uuid();

/** Checks the person may change events, runs the change, and refreshes the pages that show events. */
async function run<T>(fn: (me: { id: string }) => Promise<T>): Promise<Result<T>> {
  const g = await allow("events.edit");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.me);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the details." };
    console.error("events", e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

/**
 * Registers a new event (eventId null) or changes one. A registered event is on the website's Events page straight away.
 * `poster`: "" leaves the poster as it is, "remove" takes the uploaded picture away, or a new picture (a data address).
 */
export async function saveEventAction(eventId: string | null, values: EventFormValues, poster: string = "") {
  return run(async (me) => {
    const v = eventFormSchema.parse(values);
    const p = parsePosterInput(poster);
    if (!p.ok) throw new UserFacingError(p.message);
    if (eventId) {
      const e = await updateEvent(db, id.parse(eventId), v, p.change);
      await logActivity({ area: "Events", action: "changed", summary: `Changed event ${e.title}`, entityType: "event", entityId: e.id });
      return { id: e.id, title: e.title };
    }
    const e = await createEvent(db, v, me.id, p.change);
    await logActivity({ area: "Events", action: "created", summary: `Registered event ${e.title}${v.showOnWebsite ? " (shown on the website)" : " (not shown on the website)"}`, entityType: "event", entityId: e.id });
    return { id: e.id, title: e.title };
  });
}

/** Shows an event on the website's Events page, or hides it from there. */
export async function setEventWebsiteAction(eventId: string, show: boolean) {
  return run(async () => {
    const e = await setEventWebsite(db, id.parse(eventId), z.boolean().parse(show));
    await logActivity({ area: "Events", action: show ? "shown" : "hidden", summary: `${show ? "Showed" : "Hid"} event ${e.title} ${show ? "on" : "from"} the website`, entityType: "event", entityId: e.id });
    return { id: e.id, title: e.title };
  });
}

/** Cancels an event (the website marks it Cancelled) or puts it back. */
export async function setEventCancelledAction(eventId: string, cancelled: boolean) {
  return run(async () => {
    const e = await setEventStatus(db, id.parse(eventId), z.boolean().parse(cancelled) ? "CANCELLED" : "SCHEDULED");
    await logActivity({ area: "Events", action: cancelled ? "cancelled" : "reinstated", summary: `${cancelled ? "Cancelled" : "Reinstated"} event ${e.title}`, entityType: "event", entityId: e.id });
    return { id: e.id, title: e.title };
  });
}

/** Deletes an event for good (it disappears from the website too). To keep a record, cancel it instead. */
export async function deleteEventAction(eventId: string) {
  return run(async () => {
    const e = await deleteEvent(db, id.parse(eventId));
    await logActivity({ area: "Events", action: "deleted", summary: `Deleted event ${e.title}`, entityType: "event", entityId: e.id });
    return { id: e.id, title: e.title };
  });
}
