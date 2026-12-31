"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { UserFacingError } from "@/db/quote-writer";
import { approveBooking, cancelBooking, cancelPreview, checkRange, completeBooking, createStaffBooking, declineBooking, extendHold, getBooking, sendBookingEmail, type Actor } from "@/db/venue-booking-writer";
import { markRefundPaid, OFFLINE_METHODS, recordOfflinePayment, refundSecurityDeposit, sendPendingOnlineRefunds, type OfflineMethod } from "@/db/venue-payment-writer";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import { eq } from "drizzle-orm";
import { settings, venueHalls } from "@/db/schema";
import { bookingDetail, type BookingDetail, type BookingFormHall } from "@/lib/venue-bookings-data";
import type { StaffBookingInput } from "@/lib/venues/booking-rules";
import { isDate } from "@/lib/venues/rules";
import { slotLabel } from "@/lib/venues/slots";

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };

const fail = (e: unknown): { ok: false; message: string } => {
  if (e instanceof UserFacingError) return { ok: false, message: e.message };
  throw e;
};
const actor = (me: CurrentUser): Actor => ({ name: me.name, userId: me.id });
const uuid = z.string().uuid();
const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const refresh = () => {
  revalidatePath("/venues", "layout");
  revalidatePath("/");
};

/** Logs one change on a booking in the Activity log. */
async function log(action: string, bookingId: string, summary: string) {
  await logActivity({ area: "Venues", action, summary, entityType: "venue_booking", entityId: bookingId });
}

/** The booking side panel's data (venues.view). */
export async function loadBookingDetail(id: string): Promise<Result<{ data: BookingDetail }>> {
  const g = await allow("venues.view");
  if (!g.ok) return g;
  const parsed = uuid.safeParse(id);
  const d = parsed.success ? await bookingDetail(db, parsed.data, g.me) : null;
  return d ? { ok: true, data: d } : { ok: false, message: "This booking could not be found." };
}

/** The staff booking form's halls (venues.bookings). */
export async function loadBookingFormHalls(): Promise<Result<{ halls: BookingFormHall[]; canOpenMeals: boolean }>> {
  const g = await allow("venues.bookings");
  if (!g.ok) return g;
  const rows = (await db.select().from(venueHalls).where(eq(venueHalls.isActive, true))).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  return { ok: true, canOpenMeals: can(g.me, "meals.open"), halls: rows.map((h) => ({ id: h.id, slug: h.slug, name: h.name, hallType: h.hallType, pricingMode: h.pricingMode, hourlyTiers: h.hourlyTiers, openFrom: h.openFrom, openTo: h.openTo, layouts: h.layouts, capacity: h.capacity, dayPricePaise: h.dayPricePaise, exhibitionDayPricePaise: h.pricingMode === "day" ? h.exhibitionDayPricePaise : null })) };
}

/** The staff form's live check: clashing dates or times, and the price (venues.bookings). */
export async function checkRangeAction(hallId: string, eventStart: string, eventEnd: string, tierHours: number | null, startTime: string | null = null, endTime: string | null = null, rateKind: "STANDARD" | "EXHIBITION" = "STANDARD"): Promise<Result<{ check: Awaited<ReturnType<typeof checkRange>> }>> {
  const g = await allow("venues.bookings");
  if (!g.ok) return g;
  if (!isDate(eventStart) || !isDate(eventEnd)) return { ok: false, message: "Choose the dates." };
  const [hall] = await db.select().from(venueHalls).where(eq(venueHalls.id, uuid.parse(hallId)));
  if (!hall) return { ok: false, message: "That hall could not be found." };
  return { ok: true, check: await checkRange(db, hall, { eventStart, eventEnd, tierHours, startTime, endTime, rateKind: rateKind === "EXHIBITION" ? "EXHIBITION" : "STANDARD" }, new Date()) };
}

/** A phone or walk-in booking: a request held until an Admin approves it (venues.bookings). */
export async function createStaffBookingAction(input: StaffBookingInput): Promise<Result<{ id: string; bookingNo: string }>> {
  const g = await allow("venues.bookings");
  if (!g.ok) return g;
  try {
    const b = await createStaffBooking(db, input, actor(g.me), new Date());
    await log("created", b.id, `Requested ${b.bookingNo} (waiting for approval) for ${b.companyName}: ${b.eventName}, ${formatDate(b.eventStart)}${b.eventEnd !== b.eventStart ? ` to ${formatDate(b.eventEnd)}` : ""}${b.startTime && b.endTime ? `, ${slotLabel(b.startTime, b.endTime)}` : ""}${b.mealIncluded ? "; meal included" : ""}; held until ${formatDate(b.pencilExpiresAt!)}`);
    refresh();
    return { ok: true, id: b.id, bookingNo: b.bookingNo };
  } catch (e) {
    return fail(e);
  }
}

/** Approval mode: approve a request (venues.bookings.approve). */
export async function approveBookingAction(id: string, narration?: string): Promise<Result> {
  const g = await allow("venues.bookings.approve");
  if (!g.ok) return g;
  try {
    const b = await approveBooking(db, uuid.parse(id), actor(g.me), new Date(), typeof narration === "string" ? narration.slice(0, 5000) : "");
    await log("approved", b.id, `Approved ${b.bookingNo} (${b.companyName}); ${b.payByAt ? `to be paid by ${formatDate(b.payByAt)}` : "no charge"}`);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Approval mode: decline a request, with the reason the visitor sees (venues.bookings.approve). */
export async function declineBookingAction(id: string, reason: string): Promise<Result> {
  const g = await allow("venues.bookings.approve");
  if (!g.ok) return g;
  try {
    const b = await declineBooking(db, uuid.parse(id), reason, actor(g.me), new Date());
    await log("declined", b.id, `Declined ${b.bookingNo} (${b.companyName}): ${b.declinedReason}`);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** More time on a pencil or an approved booking (venues.bookings). */
export async function extendVenueHoldAction(id: string, until: string): Promise<Result> {
  const g = await allow("venues.bookings");
  if (!g.ok) return g;
  if (!isDate(until)) return { ok: false, message: "Pick the date the hold lasts until." };
  try {
    const b = await extendHold(db, uuid.parse(id), until, actor(g.me), new Date());
    await log("changed", b.id, `Extended the hold on ${b.bookingNo} until ${formatDate(until)}`);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** What cancelling now would refund (for the cancel dialog). */
export async function cancelVenuePreviewAction(id: string): Promise<Result<{ preview: Awaited<ReturnType<typeof cancelPreview>> }>> {
  const g = await allow("venues.bookings");
  if (!g.ok) return g;
  try {
    return { ok: true, preview: await cancelPreview(db, uuid.parse(id), new Date()) };
  } catch (e) {
    return fail(e);
  }
}

/** Cancels a booking and plans its refund (venues.bookings). A changed refund needs a reason (the cancel reason). */
export async function cancelVenueBookingAction(id: string, input: { reason: string; refundPaise: number | null }): Promise<Result> {
  const g = await allow("venues.bookings");
  if (!g.ok) return g;
  try {
    const now = new Date();
    const b = await cancelBooking(db, uuid.parse(id), input, actor(g.me), now);
    await log("cancelled", b.id, `Cancelled ${b.bookingNo} (${b.companyName}): ${b.cancelReason}. Refund ${rupees(b.refundDuePaise ?? 0)}`);
    await sendPendingOnlineRefunds(db, now);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** After the event (venues.bookings). */
export async function completeBookingAction(id: string): Promise<Result> {
  const g = await allow("venues.bookings");
  if (!g.ok) return g;
  try {
    const b = await completeBooking(db, uuid.parse(id), actor(g.me), new Date());
    await log("completed", b.id, `Marked ${b.bookingNo} (${b.companyName}) completed`);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Emails the visitor the link to pay what's due (venues.bookings). Sent whatever the template's switch. */
export async function sendPaymentLinkAction(id: string): Promise<Result<{ message: string }>> {
  const g = await allow("venues.bookings");
  if (!g.ok) return g;
  const b = await getBooking(db, uuid.parse(id));
  if (!b) return { ok: false, message: "This booking could not be found." };
  if (!["PENCIL", "APPROVED", "ADVANCE_PAID", "CONFIRMED"].includes(b.status) || b.totalPaise <= b.amountPaidPaise) return { ok: false, message: "Nothing is due on this booking." };
  // Online payments off (Settings > Website): the approval email carries the bank details instead of a link.
  const [s] = await db.select({ online: settings.venueOnlinePayments }).from(settings).where(eq(settings.id, 1));
  const kind = b.status === "APPROVED" ? (s.online ? "approved" : "approved_offline") : b.status === "PENCIL" ? "expiring" : "balance_due";
  const what = s.online ? "payment link" : "payment details";
  await sendBookingEmail(db, b.id, kind, { force: true, once: `link-${Date.now()}` });
  await log("emailed", b.id, `Sent the ${what} for ${b.bookingNo} to ${b.email}`);
  refresh();
  return { ok: true, message: `The ${what} went to ${b.email}. See "Emails" below for whether it went out.` };
}

const paymentSchema = z.object({
  amountPaise: z.number().int().positive("Enter the amount received.").max(1_000_000_000, "That amount is too large (the most is Rs 1,00,00,000). Please check it."),
  method: z.enum(Object.keys(OFFLINE_METHODS) as [OfflineMethod, ...OfflineMethod[]]),
  reference: z.string().max(120),
  paidOn: z.string().refine(isDate, "Pick the date it was paid."),
  note: z.string().max(500),
});

/** Accounts records money received offline (venues.payments.record). */
export async function recordVenuePaymentAction(id: string, input: z.input<typeof paymentSchema>): Promise<Result<{ status: string }>> {
  const g = await allow("venues.payments.record");
  if (!g.ok) return g;
  const parsed = paymentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Some details need a second look." };
  if (parsed.data.paidOn > todayInIndia()) return { ok: false, message: "The payment date can't be in the future." };
  try {
    const r = await recordOfflinePayment(db, uuid.parse(id), parsed.data, actor(g.me), new Date());
    const b = await getBooking(db, id);
    await log("payment", id, `Recorded ${rupees(parsed.data.amountPaise)} by ${OFFLINE_METHODS[parsed.data.method].toLowerCase()} on ${b?.bookingNo ?? "a booking"}${parsed.data.reference ? ` (${parsed.data.reference.trim()})` : ""}`);
    refresh();
    return { ok: true, status: r.status };
  } catch (e) {
    return fail(e);
  }
}

/** Accounts marks a refund as paid back (venues.payments.record). */
export async function markRefundPaidAction(refundId: string, reference: string): Promise<Result> {
  const g = await allow("venues.payments.record");
  if (!g.ok) return g;
  try {
    const r = await markRefundPaid(db, uuid.parse(refundId), reference, actor(g.me), new Date());
    const b = await getBooking(db, r.bookingId);
    await log("refund", r.bookingId, `Refund of ${rupees(r.amountPaise)} on ${b?.bookingNo ?? "a booking"} paid back (${reference.trim()})`);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Returns the security deposit after the event (venues.payments.record). */
export async function refundSecurityAction(id: string): Promise<Result<{ amountPaise: number }>> {
  const g = await allow("venues.payments.record");
  if (!g.ok) return g;
  try {
    const now = new Date();
    const amount = await refundSecurityDeposit(db, uuid.parse(id), actor(g.me), now, todayInIndia(now));
    const b = await getBooking(db, id);
    await log("refund", id, `Security deposit of ${rupees(amount)} on ${b?.bookingNo ?? "a booking"} to be returned`);
    refresh();
    return { ok: true, amountPaise: amount };
  } catch (e) {
    return fail(e);
  }
}
