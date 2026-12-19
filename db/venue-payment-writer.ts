/**
 * Venue payments and refunds.
 *
 * Online (Razorpay): the ERP opens the order; the website opens checkout; the webhook (or the
 * checkout's signed answer, whichever comes first) records the payment, once, as "Online payment
 * (Razorpay)". The amount must match the order. A full payment takes over another visitor's pencil
 * on the same dates (released and refunded), as the website; a payment that arrives after its
 * booking closed, or when the dates are gone, is refunded instead of double-booking.
 *
 * Offline: Accounts records bank transfer, UPI, cheque or cash with a reference.
 *
 * The approval / payment split: nobody records a payment on a booking they approved or declined.
 */
import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { settings, venueBookings, venueDays, venueHalls, venuePayments, venueRefunds } from "./schema";
import { UserFacingError } from "./quote-writer";
import { linkedTakenDays, lockHallGroup } from "./venue-links";
import { addEvent, freeDays, markDays, planRefunds, SYSTEM, type Actor, type Booking } from "./venue-booking-writer";
import { formatDate } from "@/lib/format";
import { balanceDueAt, canBeTakenOver, datesBetween, depositLimits, isActive } from "@/lib/venues/booking-rules";
import { notifyBooking } from "@/lib/venues/notify";
import { isSlotHall } from "@/lib/venues/slots";
import { gateway } from "@/lib/venues/razorpay";

export const ONLINE: Actor = { name: "Online payment (Razorpay)", userId: null };
const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

async function lockBooking(tx: Tx, id: string) {
  const [b] = await tx.select().from(venueBookings).where(eq(venueBookings.id, id)).for("update");
  if (!b) throw new UserFacingError("That booking could not be found. Please reload the page.");
  return b;
}

// ---- Opening an online payment ---------------------------------------------------------------------

export interface OpenOrder {
  orderId: string;
  amountPaise: number;
  keyId: string;
  simulated: boolean;
}

/** Opens the Razorpay order for a payment the booking just created (deposit or full). */
export async function openOrder(db: DB, paymentId: string, bookingNo: string): Promise<OpenOrder> {
  const gw = gateway();
  const [p] = await db.select().from(venuePayments).where(eq(venuePayments.id, paymentId));
  if (!p || p.status !== "CREATED") throw new UserFacingError("This payment can't be opened any more.");
  const order = await gw.createOrder({ amountPaise: p.amountPaise, receipt: bookingNo, notes: { bookingId: p.bookingId, paymentId: p.id, purpose: p.purpose.toLowerCase() } });
  await db.update(venuePayments).set({ razorpayOrderId: order.id }).where(eq(venuePayments.id, p.id));
  return { orderId: order.id, amountPaise: p.amountPaise, keyId: gw.keyId!, simulated: gw.mode === "simulated" };
}

/** What the visitor is told when online payments are switched off. */
export const OFFLINE_ONLY = "Online payment isn't available. Please pay by bank transfer, UPI or cheque using the details on your booking page, or call us.";

/**
 * The visitor pays what's left (a pencil's balance, an approved booking's advance or all of it, an
 * advance-paid booking's balance). Approved bookings may pay the smallest advance or more.
 */
export async function openBalanceOrder(db: DB, code: string, askedPaise: number | null): Promise<OpenOrder & { purpose: string }> {
  const [b] = await db.select().from(venueBookings).where(eq(venueBookings.code, code));
  if (!b) throw new UserFacingError("That booking could not be found.");
  const [s] = await db.select({ minPct: settings.venueDepositMinPct, online: settings.venueOnlinePayments }).from(settings).where(eq(settings.id, 1));
  // Online payments switched off (Settings > Website): no new online payment starts anywhere.
  if (!s.online) throw new UserFacingError(OFFLINE_ONLY);
  if (!["PENCIL", "APPROVED", "ADVANCE_PAID", "CONFIRMED"].includes(b.status)) throw new UserFacingError(b.status === "REQUESTED" ? "Your request is waiting for approval. We'll email you the payment link." : "Nothing is due on this booking.");
  const due = b.totalPaise - b.amountPaidPaise;
  if (due <= 0) throw new UserFacingError("Nothing is due on this booking.");
  let amount = due;
  let purpose = "BALANCE";
  if (b.status === "APPROVED" && askedPaise != null && askedPaise < due) {
    const lim = depositLimits(b.totalPaise, s.minPct);
    amount = Math.min(Math.max(askedPaise, lim.min), due);
    purpose = "DEPOSIT";
  }
  const [p] = await db.insert(venuePayments).values({ bookingId: b.id, purpose, method: "ONLINE", status: "CREATED", amountPaise: amount }).returning({ id: venuePayments.id });
  return { ...(await openOrder(db, p.id, b.bookingNo)), purpose };
}

// ---- Recording a payment ------------------------------------------------------------------------------

export type ConfirmResult = { result: "recorded" | "duplicate" | "refunded"; bookingId: string; status: string } | { result: "unknown-order" | "wrong-amount" };

/**
 * Records an online payment for an order, once. Safe to call from both the webhook and the
 * checkout's answer, in any order, any number of times.
 */
export async function confirmOnlinePayment(db: DB, o: { orderId: string; paymentId: string; amountPaise?: number | null; currency?: string | null }, now: Date): Promise<ConfirmResult> {
  const [found] = await db.select().from(venuePayments).where(eq(venuePayments.razorpayOrderId, o.orderId));
  if (!found) return { result: "unknown-order" };
  if ((o.amountPaise != null && o.amountPaise !== found.amountPaise) || (o.currency && o.currency !== "INR")) {
    await addEvent(db, found.bookingId, "PAYMENT", `An online payment of ${rupees(o.amountPaise ?? 0)} ${o.currency ?? ""} didn't match the order (${rupees(found.amountPaise)}): not recorded`, "System");
    return { result: "wrong-amount" };
  }
  const emails: { kind: "confirmed" | "payment_received" | "released"; id: string; paidNow?: number; once?: string }[] = [];
  const r = await db.transaction(async (tx): Promise<ConfirmResult> => {
    const [p] = await tx.select().from(venuePayments).where(eq(venuePayments.id, found.id)).for("update");
    const b = await lockBooking(tx, p.bookingId);
    if (p.status === "PAID") return { result: "duplicate", bookingId: b.id, status: b.status };
    await tx.update(venuePayments).set({ status: "PAID", razorpayPaymentId: o.paymentId, paidAt: now, recordedBy: ONLINE.name }).where(eq(venuePayments.id, p.id));
    const paid = { ...p, status: "PAID", razorpayPaymentId: o.paymentId };

    // Closed already (expired, released, cancelled...): give it back.
    if (!isActive(b.status)) return refundLate(tx, b, paid.amountPaise, `The booking was already ${b.status.toLowerCase()} when this payment arrived`, now);

    if (b.status === "PAYING" && p.purpose === "FULL") {
      const ok = await takeDates(tx, b, now, emails);
      if (!ok) {
        await tx.update(venueBookings).set({ status: "FAILED", holdExpiresAt: null, updatedAt: now }).where(eq(venueBookings.id, b.id));
        await freeDays(tx, b.id);
        return refundLate(tx, { ...b, status: "FAILED" }, paid.amountPaise, "The dates were no longer free when the payment completed", now);
      }
      await tx.update(venueBookings).set({ status: "CONFIRMED", amountPaidPaise: b.totalPaise, holdExpiresAt: null, updatedAt: now }).where(eq(venueBookings.id, b.id));
      await markDays(tx, b.id, "BOOKED");
      await addEvent(tx, b.id, "PAYMENT", `Paid in full online, ${rupees(paid.amountPaise)} (Razorpay ${o.paymentId}); booking confirmed`, ONLINE.name);
      emails.push({ kind: "confirmed", id: b.id });
      return { result: "recorded", bookingId: b.id, status: "CONFIRMED" };
    }
    const status = await applyPayment(tx, b, paid.amountPaise, now, ONLINE, `online (Razorpay ${o.paymentId})`, emails, p.id);
    return { result: "recorded", bookingId: b.id, status };
  });
  for (const e of emails) await notifyBooking(db, e.id, e.kind, { paidNowPaise: e.paidNow, once: e.once });
  if (r.result === "refunded") await sendPendingOnlineRefunds(db, now);
  if (emails.some((e) => e.kind === "released")) await sendPendingOnlineRefunds(db, now);
  return r;
}

/** A payment that can't count: recorded, then refunded in full straight away. */
async function refundLate(tx: Tx, b: Booking, amountPaise: number, why: string, now: Date): Promise<ConfirmResult> {
  await planRefunds(tx, b, amountPaise, "LATE_PAYMENT", SYSTEM, why);
  await addEvent(tx, b.id, "PAYMENT", `${why}: ${rupees(amountPaise)} received online and refunded in full`, ONLINE.name);
  void now;
  return { result: "refunded", bookingId: b.id, status: b.status };
}

class DatesGone extends Error {}

/**
 * A full payment's dates: its own held dates, free dates, and dates another visitor only pencilled
 * (that pencil, or a pay-later request still waiting for approval, is released and refunded). Anything else
 * (blocked, a staff hold, booked, a staff or approval-mode request, or someone paying right now) means the dates
 * are gone. All or nothing (a savepoint).
 */
async function takeDates(tx: Tx, b: Booking, now: Date, emails: { kind: string; id: string }[]): Promise<boolean> {
  await lockHallGroup(tx, b.hallId);
  // An hourly hall's booking holds its time slot from the moment it is made (no pencil of another visitor to take over).
  const [hall] = await tx.select({ pricingMode: venueHalls.pricingMode }).from(venueHalls).where(eq(venueHalls.id, b.hallId));
  if (hall && isSlotHall(hall)) return true;
  const released: string[] = [];
  try {
    await tx.transaction(async (sp) => {
      const dates = datesBetween(b.blockedStart, b.blockedEnd);
      // A hall sharing the floor (e.g. Hall A + B for Hall A) taken on any of these dates: they're gone.
      if ((await linkedTakenDays(sp, b.hallId, b.blockedStart, b.blockedEnd)).size) throw new DatesGone();
      const rows = await sp.select().from(venueDays).where(and(eq(venueDays.hallId, b.hallId), inArray(venueDays.date, dates))).for("update");
      const owners = [...new Set(rows.filter((r) => r.bookingId && r.bookingId !== b.id).map((r) => r.bookingId!))];
      const others = owners.length ? await sp.select().from(venueBookings).where(inArray(venueBookings.id, owners)).for("update") : [];
      const pencil = new Set(others.filter(canBeTakenOver).map((o) => o.id));
      for (const r of rows) {
        if (r.bookingId === b.id || r.status === "OPEN") continue;
        if (r.status === "PENCILLED" && r.bookingId && pencil.has(r.bookingId)) continue;
        throw new DatesGone();
      }
      for (const o of others.filter((x) => pencil.has(x.id))) {
        await sp.update(venueBookings).set({ status: "RELEASED", releasedByBookingId: b.id, pencilExpiresAt: null, refundDuePaise: o.amountPaidPaise, updatedAt: now }).where(eq(venueBookings.id, o.id));
        await freeDays(sp, o.id);
        if (o.amountPaidPaise > 0) await planRefunds(sp, o, o.amountPaidPaise, "RELEASED", SYSTEM);
        await addEvent(sp, o.id, "RELEASED", `Released: ${b.bookingNo} paid in full for these dates${o.amountPaidPaise > 0 ? `; ${rupees(o.amountPaidPaise)} refunded` : ""}`, "System");
        released.push(o.id);
      }
      for (const d of dates) {
        // Only a free date or one already ours: a block or booking made a moment ago stops it all.
        const got = await sp
          .insert(venueDays)
          .values({ hallId: b.hallId, date: d, status: "HELD", bookingId: b.id, updatedBy: ONLINE.name })
          .onConflictDoUpdate({ target: [venueDays.hallId, venueDays.date], set: { status: "HELD", bookingId: b.id, updatedAt: now }, setWhere: sql`${venueDays.status} = 'OPEN' or ${venueDays.bookingId} = ${b.id}` })
          .returning({ id: venueDays.id });
        if (!got.length) throw new DatesGone();
      }
    });
  } catch (e) {
    if (e instanceof DatesGone) return false;
    throw e;
  }
  for (const id of released) emails.push({ kind: "released", id });
  return true;
}

/**
 * Adds a payment to a booking that already holds its dates, and moves it on:
 * paid in full → Confirmed (dates booked); a deposit on a pencil → still a pencil, now held until
 * the balance due date; an approved booking's advance (at least the smallest deposit) → Advance paid
 * (dates booked, balance due by the balance due date).
 */
async function applyPayment(tx: Tx, b: Booking, amountPaise: number, now: Date, by: Actor, how: string, emails: { kind: string; id: string; paidNow?: number; once?: string }[], paymentId: string) {
  const [s] = await tx.select({ minPct: settings.venueDepositMinPct, dueDays: settings.venueBalanceDueDays }).from(settings).where(eq(settings.id, 1));
  const paid = b.amountPaidPaise + amountPaise;
  const dueAt = balanceDueAt(b.blockedStart, s.dueDays);
  let status = b.status;
  const set: Partial<typeof venueBookings.$inferInsert> = { amountPaidPaise: paid, updatedAt: now };
  if (paid >= b.totalPaise) {
    status = b.status === "COMPLETED" ? "COMPLETED" : "CONFIRMED";
    Object.assign(set, { status, holdExpiresAt: null, pencilExpiresAt: null, payByAt: null });
    await markDays(tx, b.id, "BOOKED");
  } else if (b.status === "PAYING") {
    // A deposit from the website: the pencil now holds the dates until the balance is due.
    status = "PENCIL";
    Object.assign(set, { status, holdExpiresAt: null, pencilExpiresAt: dueAt > now ? dueAt : new Date(now.getTime() + 86400_000), expiringSentAt: null });
    await markDays(tx, b.id, "PENCILLED");
  } else if (b.status === "PENCIL") {
    const at = dueAt > now ? dueAt : b.pencilExpiresAt;
    Object.assign(set, { pencilExpiresAt: at && b.pencilExpiresAt && at < b.pencilExpiresAt ? b.pencilExpiresAt : at, expiringSentAt: null });
  } else if (b.status === "APPROVED" && paid >= depositLimits(b.totalPaise, s.minPct).min) {
    status = "ADVANCE_PAID";
    Object.assign(set, { status, payByAt: dueAt > now ? dueAt : b.payByAt });
    await markDays(tx, b.id, "BOOKED");
  }
  await tx.update(venueBookings).set(set).where(eq(venueBookings.id, b.id));
  const left = b.totalPaise - paid;
  await addEvent(tx, b.id, "PAYMENT", `${rupees(amountPaise)} received ${how}${left > 0 ? `; ${rupees(left)} still due` : "; paid in full"}${status !== b.status ? ` (now ${status === "CONFIRMED" ? "confirmed" : status === "ADVANCE_PAID" ? "advance paid" : status.toLowerCase()})` : ""}`, by.name);
  emails.push(status === "CONFIRMED" && b.status !== "CONFIRMED" ? { kind: "confirmed", id: b.id } : { kind: "payment_received", id: b.id, paidNow: amountPaise, once: paymentId });
  return status;
}

export const OFFLINE_METHODS = { BANK: "Bank transfer", UPI: "UPI", CHEQUE: "Cheque", CASH: "Cash" } as const;
export type OfflineMethod = keyof typeof OFFLINE_METHODS;

/** Accounts records money received offline (venues.payments.record). Not on a booking they approved or declined. */
export async function recordOfflinePayment(db: DB, bookingId: string, input: { amountPaise: number; method: OfflineMethod; reference: string; paidOn: string; note: string }, by: Actor, now: Date) {
  if (!(input.method in OFFLINE_METHODS)) throw new UserFacingError("Choose how it was paid.");
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) throw new UserFacingError("Enter the amount received.");
  if (input.method !== "CASH" && input.reference.trim().length < 3) throw new UserFacingError("Enter the reference (UTR, UPI or cheque number).");
  const emails: { kind: string; id: string; paidNow?: number; once?: string }[] = [];
  const r = await db.transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (by.userId && b.decidedByUserId === by.userId) throw new UserFacingError("You approved or declined this booking, so someone else must record its payments (approval and payment are kept apart).");
    if (b.status === "REQUESTED") throw new UserFacingError("This request isn't approved yet. Approve it first.");
    if (b.status === "PAYING") throw new UserFacingError("The visitor is paying online right now. Try again in a few minutes.");
    if (!isActive(b.status) && b.status !== "COMPLETED") throw new UserFacingError("This booking is closed; it can't take payments.");
    const due = b.totalPaise - b.amountPaidPaise;
    if (input.amountPaise > due) throw new UserFacingError(`That's more than what's due (${rupees(due)}).`);
    const [p] = await tx
      .insert(venuePayments)
      .values({ bookingId: b.id, purpose: "PAYMENT", method: input.method, status: "PAID", amountPaise: input.amountPaise, reference: input.reference.trim() || null, note: input.note.trim() || null, paidAt: new Date(`${input.paidOn}T12:00:00+05:30`), recordedBy: by.name, recordedByUserId: by.userId })
      .returning();
    const status = await applyPayment(tx, b, input.amountPaise, now, by, `by ${OFFLINE_METHODS[input.method].toLowerCase()}${input.reference.trim() ? ` (${input.reference.trim()})` : ""}, recorded by ${by.name}, paid ${formatDate(input.paidOn)}`, emails, p.id);
    return { payment: p, status };
  });
  for (const e of emails) await notifyBooking(db, e.id, e.kind as "confirmed", { paidNowPaise: e.paidNow, once: e.once });
  return r;
}

// ---- Refunds -------------------------------------------------------------------------------------------

/** Sends planned online refunds to Razorpay. Returns how many went through. */
export async function sendPendingOnlineRefunds(db: DB, now: Date): Promise<number> {
  const pending = await db
    .select({ r: venueRefunds, paymentId: venuePayments.razorpayPaymentId })
    .from(venueRefunds)
    .innerJoin(venuePayments, eq(venuePayments.id, venueRefunds.paymentId))
    .where(and(eq(venueRefunds.status, "PENDING"), eq(venueRefunds.method, "ONLINE")));
  let n = 0;
  for (const { r, paymentId } of pending) {
    // Claim it first, so two jobs never refund twice.
    const [claimed] = await db.update(venueRefunds).set({ status: "SENDING" }).where(and(eq(venueRefunds.id, r.id), eq(venueRefunds.status, "PENDING"))).returning();
    if (!claimed || !paymentId) continue;
    try {
      const res = await gateway().refund({ paymentId, amountPaise: r.amountPaise, notes: { bookingId: r.bookingId, reason: r.reason } });
      await db.update(venueRefunds).set({ status: "DONE", razorpayRefundId: res.id, doneAt: now }).where(eq(venueRefunds.id, r.id));
      await addEvent(db, r.bookingId, "REFUND", `${rupees(r.amountPaise)} refunded online (Razorpay ${res.id})`, ONLINE.name);
      n++;
    } catch (e) {
      const msg = e instanceof Error ? e.message.slice(0, 200) : "Razorpay didn't answer";
      await db.update(venueRefunds).set({ status: "FAILED", note: msg }).where(eq(venueRefunds.id, r.id));
      await addEvent(db, r.bookingId, "REFUND", `Online refund of ${rupees(r.amountPaise)} failed: ${msg}. Accounts can pay it back offline.`, "System");
    }
  }
  return n;
}

/** Accounts marks a refund as paid back by hand (an offline refund, or a failed online one). */
export async function markRefundPaid(db: DB, refundId: string, reference: string, by: Actor, now: Date) {
  if (reference.trim().length < 3) throw new UserFacingError("Enter the reference of the refund (UTR, UPI or cheque number).");
  const [r] = await db
    .update(venueRefunds)
    .set({ status: "DONE", method: "OFFLINE", reference: reference.trim(), doneAt: now })
    .where(and(eq(venueRefunds.id, refundId), inArray(venueRefunds.status, ["PENDING", "FAILED"])))
    .returning();
  if (!r) throw new UserFacingError("That refund is already done, or could not be found.");
  await addEvent(db, r.bookingId, "REFUND", `${rupees(r.amountPaise)} paid back (${reference.trim()}), recorded by ${by.name}`, by.name);
  return r;
}

/** Returns the security deposit after the event. */
export async function refundSecurityDeposit(db: DB, bookingId: string, by: Actor, now: Date, today: string) {
  const r = await db.transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.securityDepositPaise <= 0) throw new UserFacingError("This booking has no security deposit.");
    if (b.securityRefundedAt) throw new UserFacingError("The security deposit was already returned.");
    if (b.eventEnd > today) throw new UserFacingError("The security deposit is returned after the event.");
    const amount = Math.min(b.securityDepositPaise, b.amountPaidPaise);
    if (amount <= 0) throw new UserFacingError("The security deposit wasn't paid.");
    await planRefunds(tx, b, amount, "SECURITY", by, "Security deposit");
    await tx.update(venueBookings).set({ securityRefundedAt: now, updatedAt: now }).where(eq(venueBookings.id, b.id));
    await addEvent(tx, b.id, "REFUND", `Security deposit of ${rupees(amount)} to be returned (by ${by.name})`, by.name);
    return amount;
  });
  await sendPendingOnlineRefunds(db, now);
  return r;
}

/** Razorpay said a payment failed: noted on the booking (the visitor can try again while the hold lasts). */
export async function notePaymentFailed(db: DB, orderId: string, reason: string) {
  const [p] = await db.select().from(venuePayments).where(eq(venuePayments.razorpayOrderId, orderId));
  if (!p) return false;
  await addEvent(db, p.bookingId, "PAYMENT", `An online payment attempt failed${reason ? `: ${reason}` : ""}`, ONLINE.name);
  return true;
}

/** For the demo's simulated checkout: a payment id. */
export const simulatedPaymentId = () => `pay_sim_${randomBytes(9).toString("hex")}`;
