"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { UserFacingError } from "@/db/quote-writer";
import { deleteHoliday } from "@/db/machine-writer";
import { addVenueHoliday, setHolidayKind } from "@/db/venue-holiday-writer";
import { saveHall, setVenueDays } from "@/db/venue-writer";
import { logActivity } from "@/lib/activity";
import { can } from "@/lib/auth/can";
import { allow, denyMessage } from "@/lib/auth/guard";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import { HOLIDAY_KIND, HOLIDAY_KINDS, type HolidayInput, type HolidayKind } from "@/lib/venues/holidays";
import { mayTurnOnOnlinePayments } from "@/lib/venues/booking-rules";
import { gateway } from "@/lib/venues/razorpay";
import { slabText, venuePaymentsSchema, venueSettingsSchema, type DayControlInput, type HallInput, type VenuePaymentsInput, type VenueSettingsInput } from "@/lib/venues/rules";
import { z } from "zod";
import { VENUE_EMAIL_DEFAULTS, VENUE_EMAIL_KINDS, type VenueEmailKind, type VenueEmailTemplate } from "@/lib/venues/emails";

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };

const fail = (e: unknown): { ok: false; message: string } => {
  if (e instanceof UserFacingError) return { ok: false, message: e.message };
  throw e;
};

/** Adds or changes a hall (venues.availability). */
export async function saveHallAction(input: HallInput): Promise<Result<{ id: string }>> {
  const g = await allow("venues.availability");
  if (!g.ok) return g;
  try {
    const r = await saveHall(db, input);
    await logActivity({ area: "Venues", action: r.created ? "created" : "changed", summary: r.summary, entityType: "venue_hall", entityId: r.id });
    revalidatePath("/venues", "layout");
    return { ok: true, id: r.id };
  } catch (e) {
    return fail(e);
  }
}

/** A short list of dates for the log and messages: "12 Jan 2027", or "12 Jan 2027 to 15 Jan 2027 (4 dates)". */
const datesText = (ds: string[]) => (ds.length === 1 ? formatDate(ds[0]) : `${formatDate(ds[0])} to ${formatDate(ds[ds.length - 1])} (${ds.length} dates)`);

/** Blocks, holds, frees or re-prices dates of a hall (venues.availability). Dates a booking holds are left alone. */
export async function setVenueDaysAction(input: DayControlInput): Promise<Result<{ changed: number; skipped: string[]; message: string }>> {
  const g = await allow("venues.availability");
  if (!g.ok) return g;
  try {
    const r = await setVenueDays(db, input, g.me.name, todayInIndia());
    if (r.changed.length) {
      const what = input.status === "BLOCKED" ? "Blocked" : input.status === "STAFF_HOLD" ? "Put a staff hold on" : "Opened";
      const price = input.pricePaise != null || input.tierPrices?.length ? " with a date price" : "";
      const reason = input.status !== "OPEN" && input.reason ? ` (${input.reason.trim()})` : "";
      await logActivity({ area: "Venues", action: input.status === "BLOCKED" ? "blocked" : input.status === "STAFF_HOLD" ? "held" : "changed", summary: `${what} ${r.hallName}: ${datesText(r.changed)}${price}${reason}`, entityType: "venue_hall", entityId: input.hallId });
    }
    revalidatePath("/venues");
    const skipped = r.skipped.length ? ` ${r.skipped.length === 1 ? "One date has" : `${r.skipped.length} dates have`} a booking and ${r.skipped.length === 1 ? "was" : "were"} left as ${r.skipped.length === 1 ? "it was" : "they were"}: ${r.skipped.map(formatDate).join(", ")}.` : "";
    const message = r.changed.length ? `Saved ${r.changed.length === 1 ? "1 date" : `${r.changed.length} dates`}.${skipped}` : skipped ? `Nothing changed.${skipped}` : "Nothing needed changing.";
    return { ok: true, changed: r.changed.length, skipped: r.skipped, message };
  } catch (e) {
    return fail(e);
  }
}

/** Saves the booking rules (venues.settings). */
export async function saveVenueSettingsAction(input: VenueSettingsInput): Promise<Result> {
  const g = await allow("venues.settings");
  if (!g.ok) return g;
  const parsed = venueSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Some details need a second look." };
  const v = { ...parsed.data, venueRefundSlabs: [...parsed.data.venueRefundSlabs].sort((a, b) => b.minDays - a.minDays) };
  await db.update(settings).set(v).where(eq(settings.id, 1));
  await logActivity({
    area: "Settings",
    action: "changed",
    summary: `Changed venue booking rules: payment ${v.venuePaymentMode === "AT_BOOKING" ? "at booking" : "after approval"}, pencil hold ${v.venuePencilHoldHours} h, deposit at least ${v.venueDepositMinPct}%, balance ${v.venueBalanceDueDays} days before; refunds ${slabText(v.venueRefundSlabs).join("; ")}`,
    entityType: "settings",
    entityId: null,
  });
  revalidatePath("/settings/venues");
  return { ok: true };
}

/** Settings > Website: switches online payments for hall bookings on or off, the request hold and the bank details (venues.settings). */
export async function saveVenuePaymentsAction(input: VenuePaymentsInput): Promise<Result> {
  const g = await allow("venues.settings");
  if (!g.ok) return g;
  const parsed = venuePaymentsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Some details need a second look." };
  const v = parsed.data;
  const [before] = await db.select({ online: settings.venueOnlinePayments }).from(settings).where(eq(settings.id, 1));
  // Switching ON waits for ACDRI's Razorpay keys (saving other changes while it is already on, or leaving it off, is always fine).
  if (v.venueOnlinePayments && !before?.online && !mayTurnOnOnlinePayments(gateway().mode)) {
    return { ok: false, message: "Online payments can't be switched on yet: ACDRI's Razorpay keys are not set up on the server. Until then, bookings stay requests paid by bank transfer, UPI or cheque." };
  }
  await db
    .update(settings)
    .set({
      venueOnlinePayments: v.venueOnlinePayments,
      venueRequestHoldDays: v.venueRequestHoldDays,
      venueBankAccountName: v.venueBankAccountName || null,
      venueBankName: v.venueBankName || null,
      venueBankBranch: v.venueBankBranch || null,
      venueBankAccountNo: v.venueBankAccountNo.replace(/\s+/g, "") || null,
      venueBankIfsc: v.venueBankIfsc || null,
      venueUpiId: v.venueUpiId || null,
    })
    .where(eq(settings.id, 1));
  const switched = before && before.online !== v.venueOnlinePayments ? `Switched online payments for hall bookings ${v.venueOnlinePayments ? "on" : "off"}. ` : "";
  await logActivity({
    area: "Settings",
    action: "changed",
    summary: `${switched}Hall booking payments: online payments ${v.venueOnlinePayments ? "on" : "off"}, requests held ${v.venueRequestHoldDays} day${v.venueRequestHoldDays === 1 ? "" : "s"}, bank details ${v.venueBankAccountNo || v.venueUpiId ? "set" : "not set"}`,
    entityType: "settings",
    entityId: null,
  });
  revalidatePath("/settings/website");
  revalidatePath("/settings/venues");
  return { ok: true };
}

const emailsSchema = z.object({
  team: z.string().trim().max(500).refine((v) => !v || v.split(/[,;\s]+/).filter(Boolean).every((a) => z.string().email().safeParse(a).success), "Enter email addresses separated by commas."),
  templates: z.record(z.string(), z.object({ on: z.boolean(), subject: z.string().trim().max(200), body: z.string().trim().max(5000) })),
});

/** Saves the venue emails: the team inbox and each visitor email's switch, subject and text (venues.settings). */
export async function saveVenueEmailsAction(input: { team: string; templates: Record<string, VenueEmailTemplate> }): Promise<Result> {
  const g = await allow("venues.settings");
  if (!g.ok) return g;
  const parsed = emailsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Some details need a second look." };
  const saved: Record<string, VenueEmailTemplate> = {};
  for (const k of VENUE_EMAIL_KINDS) {
    const t = parsed.data.templates[k];
    if (!t) continue;
    if (!t.subject || !t.body) return { ok: false, message: `"${VENUE_EMAIL_DEFAULTS[k].label}" needs a subject and a text (or use "Back to the original").` };
    // Only what differs from the original is kept, so later improvements to the originals still arrive.
    const d = VENUE_EMAIL_DEFAULTS[k as VenueEmailKind];
    if (t.on !== d.on || t.subject !== d.subject || t.body !== d.body) saved[k] = t;
  }
  const team = parsed.data.team.split(/[,;\s]+/).filter(Boolean).join(", ");
  await db.update(settings).set({ venueTeamEmail: team || null, venueEmails: saved }).where(eq(settings.id, 1));
  const on = VENUE_EMAIL_KINDS.filter((k) => parsed.data.templates[k]?.on ?? VENUE_EMAIL_DEFAULTS[k].on).map((k) => VENUE_EMAIL_DEFAULTS[k].label.toLowerCase());
  await logActivity({ area: "Settings", action: "changed", summary: `Changed venue emails: on for ${on.join(", ") || "none"}; team inbox ${team || "not set"}`, entityType: "settings", entityId: null });
  revalidatePath("/settings/venues");
  return { ok: true };
}

// ---- Holidays (Venues > Holidays). The list is the ERP's one holiday list: machines that need an operator skip these days too. ----

/**
 * Changing a holiday changes every department's machine schedules (Planning), so it needs what Planning's own holiday
 * buttons need too: planning.machines for all departments. venues.availability alone (e.g. the Enquiries and
 * bookings role) may see the list but not change it.
 */
async function allowHolidayChange(): Promise<Result> {
  const g = await allow("venues.availability");
  if (!g.ok) return g;
  if (!can(g.me, "planning.machines", { dept: null })) return { ok: false, message: denyMessage("planning.machines", null) };
  return { ok: true };
}

/** Adds a holiday with its type (venues.availability and planning.machines for all departments). */
export async function addVenueHolidayAction(input: HolidayInput): Promise<Result<{ id: number }>> {
  const g = await allowHolidayChange();
  if (!g.ok) return g;
  try {
    const h = await addVenueHoliday(db, input);
    await logActivity({ area: "Venues", action: "holiday", summary: `Added ${HOLIDAY_KIND[h.kind as HolidayKind].label.toLowerCase()} ${h.name} on ${formatDate(h.date)}`, entityType: "holiday", entityId: String(h.id) });
    revalidatePath("/venues", "layout");
    return { ok: true, id: h.id };
  } catch (e) {
    return fail(e);
  }
}

/** Changes a holiday's type (venues.availability and planning.machines for all departments). */
export async function setVenueHolidayKindAction(id: number, kind: HolidayKind): Promise<Result> {
  const g = await allowHolidayChange();
  if (!g.ok) return g;
  if (!Number.isInteger(id) || id < 1 || !(HOLIDAY_KINDS as readonly string[]).includes(kind)) return { ok: false, message: "That holiday could not be found. Please reload the page." };
  try {
    const h = await setHolidayKind(db, id, kind);
    await logActivity({ area: "Venues", action: "holiday", summary: `Made ${h.name} (${formatDate(h.date)}) an ${HOLIDAY_KIND[kind].label.toLowerCase()}`, entityType: "holiday", entityId: String(id) });
    revalidatePath("/venues", "layout");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Removes a holiday (venues.availability and planning.machines for all departments). */
export async function deleteVenueHolidayAction(id: number): Promise<Result> {
  const g = await allowHolidayChange();
  if (!g.ok) return g;
  if (!Number.isInteger(id) || id < 1) return { ok: false, message: "That holiday could not be found. Please reload the page." };
  await deleteHoliday(db, id);
  await logActivity({ area: "Venues", action: "holiday", summary: "Removed a holiday", entityType: "holiday", entityId: String(id) });
  revalidatePath("/venues", "layout");
  return { ok: true };
}
