/**
 * The website's side of hall bookings (/api/public/v1/hall-bookings...). Money in paise; the
 * website shows rupees. A visitor reaches their booking only by its code (in the emails).
 */
import { and, asc, eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { settings, venueBookings, venueHalls, venuePayments, venueRefunds } from "@/db/schema";
import { UserFacingError } from "@/db/quote-writer";
import { addEvent, checkRange, createWebsiteBooking, freeDays } from "@/db/venue-booking-writer";
import { confirmOnlinePayment, openBalanceOrder, openOrder, simulatedPaymentId, type ConfirmResult } from "@/db/venue-payment-writer";
import { AWAITING_PAYMENT, bankDetailsOf, BOOKING_STATUS, depositLimits, venueFlow, type BookingStatus, type WebsiteBookingInput } from "./booking-rules";
import { gateway, simulatedSignature } from "./razorpay";
import { slabText } from "./rules";
import { bookingPdf, hasConfirmation } from "./booking-pdf";

const CODE = /^[A-Z0-9]{6,20}$/;

/**
 * The rules the website shows next to the form (and uses to pick the right flow). With online
 * payments off (Settings > Website) the website shows "Request booking": paymentMode is
 * "after-approval", onlinePayments "off", and offlinePayment true (newer field; older websites
 * ignore it and the ERP makes every booking a request anyway).
 */
export async function publicBookingRules(db: DB) {
  const [s] = await db.select().from(settings).where(eq(settings.id, 1));
  const gw = gateway();
  const flow = venueFlow(s);
  return {
    paymentMode: flow === "AT_BOOKING" ? "at-booking" : "after-approval",
    /** Online payments are switched off: requests only, paid by bank transfer, UPI or cheque after approval. */
    offlinePayment: flow === "OFFLINE",
    /** How long a request holds its dates while online payments are off. */
    requestHoldDays: s.venueRequestHoldDays,
    pencilHoldHours: s.venuePencilHoldHours,
    checkoutHoldMinutes: s.venueCheckoutHoldMinutes,
    depositMinPct: s.venueDepositMinPct,
    balanceDueDays: s.venueBalanceDueDays,
    approvalPayDays: s.venueApprovalPayDays,
    refundSlabs: s.venueRefundSlabs,
    refundText: slabText(s.venueRefundSlabs),
    terms: s.venueTerms,
    onlinePayments: gw.mode === "off" || flow === "OFFLINE" ? "off" : gw.mode,
    razorpayKeyId: flow === "OFFLINE" ? null : gw.keyId,
  };
}

/** Before booking: free or not (per date), and the price. */
export async function publicRangeCheck(db: DB, slug: string, start: string | null, end: string | null, tierHours: number | null, now: Date, times: { startTime?: string | null; endTime?: string | null } = {}) {
  const [hall] = await db.select().from(venueHalls).where(and(eq(venueHalls.slug, slug), eq(venueHalls.isActive, true), eq(venueHalls.showOnWebsite, true)));
  if (!hall) return { ok: false as const, status: 404, error: "That hall isn't available for booking." };
  if (!start || !end || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return { ok: false as const, status: 400, error: "Give the dates as start=YYYY-MM-DD and end=YYYY-MM-DD." };
  const r = await checkRange(db, hall, { eventStart: start, eventEnd: end, tierHours, startTime: times.startTime ?? null, endTime: times.endTime ?? null }, now);
  // Pencilled dates can only be taken by paying in full online: with online payments off they're simply taken.
  const [s] = await db.select({ online: settings.venueOnlinePayments }).from(settings).where(eq(settings.id, 1));
  if (!s.online) r.conflicts = r.conflicts.map((c) => ({ ...c, pencilled: false }));
  const blocking = r.conflicts.filter((c) => !c.pencilled);
  return {
    ok: true as const,
    hall: hall.slug,
    blockedStart: r.blockedStart,
    blockedEnd: r.blockedEnd,
    /** available: book any way; pencilled: only by paying in full (someone holds it unpaid); unavailable: pick other dates. */
    state: blocking.length ? "unavailable" : r.conflicts.length ? "pencilled" : "available",
    pencilAllowed: hall.pencilAllowed,
    dates: r.conflicts.map((c) => ({ date: c.date, role: c.role, state: c.pencilled ? "pencilled" : "unavailable", ...(c.clash ? { from: c.clash.from, to: c.clash.to } : {}) })),
    problem: r.problem,
    quote: r.quote ? { lines: r.quote.lines, subtotalPaise: r.quote.subtotalPaise, gstPct: r.quote.gstPct, gstPaise: r.quote.gstPaise, securityDepositPaise: r.quote.securityDepositPaise, totalPaise: r.quote.totalPaise } : null,
  };
}

/** POST /hall-bookings: makes the booking and, to pay now, opens the Razorpay order. */
export async function publicCreateBooking(db: DB, input: WebsiteBookingInput, now: Date) {
  const { booking: b, payment } = await createWebsiteBooking(db, input, now);
  let order = null;
  if (payment) {
    try {
      order = await openOrder(db, payment.paymentId, b.bookingNo);
    } catch (e) {
      // No order, no payment: give the dates back straight away.
      await db.transaction(async (tx) => {
        await tx.update(venueBookings).set({ status: "FAILED", holdExpiresAt: null, updatedAt: now }).where(eq(venueBookings.id, b.id));
        await tx.update(venuePayments).set({ status: "FAILED", note: "The online payment couldn't be started" }).where(eq(venuePayments.id, payment.paymentId));
        await freeDays(tx, b.id);
        await addEvent(tx, b.id, "PAYMENT", `The online payment couldn't be started (${e instanceof Error ? e.message.slice(0, 160) : "no answer"}); the dates are free again`, "System");
      });
      throw new UserFacingError(gateway().mode === "off" ? "Online payment isn't available right now. Choose Pay later, or call us to book." : "We couldn't start the online payment. Please try again in a few minutes, or call us.");
    }
  }
  const [fresh] = await db.select().from(venueBookings).where(eq(venueBookings.id, b.id));
  return {
    bookingNo: fresh.bookingNo,
    code: fresh.code,
    status: fresh.status,
    statusLabel: BOOKING_STATUS[fresh.status as BookingStatus].label,
    blockedStart: fresh.blockedStart,
    blockedEnd: fresh.blockedEnd,
    subtotalPaise: fresh.subtotalPaise,
    gstPaise: fresh.gstPaise,
    securityDepositPaise: fresh.securityDepositPaise,
    totalPaise: fresh.totalPaise,
    pencilExpiresAt: fresh.pencilExpiresAt?.toISOString() ?? null,
    payBy: fresh.holdExpiresAt?.toISOString() ?? null,
    payment: order ? { orderId: order.orderId, amountPaise: order.amountPaise, keyId: order.keyId, simulated: order.simulated, purpose: payment!.purpose.toLowerCase() } : null,
  };
}

async function byCode(db: DB, code: string) {
  if (!CODE.test(code)) return null;
  const [row] = await db.select({ b: venueBookings, hall: venueHalls }).from(venueBookings).innerJoin(venueHalls, eq(venueHalls.id, venueBookings.hallId)).where(eq(venueBookings.code, code));
  return row ?? null;
}

/** GET /hall-bookings/{code}: what the visitor's "manage booking" page shows. No staff notes. */
export async function publicBooking(db: DB, code: string) {
  const row = await byCode(db, code);
  if (!row) return null;
  const { b, hall } = row;
  const [s] = await db.select().from(settings).where(eq(settings.id, 1));
  const offline = !s.venueOnlinePayments;
  const payments = await db.select().from(venuePayments).where(and(eq(venuePayments.bookingId, b.id), eq(venuePayments.status, "PAID"))).orderBy(asc(venuePayments.paidAt));
  const refunds = await db.select().from(venueRefunds).where(eq(venueRefunds.bookingId, b.id)).orderBy(asc(venueRefunds.createdAt));
  const status = b.status as BookingStatus;
  const due = Math.max(b.totalPaise - b.amountPaidPaise, 0);
  const owes = (AWAITING_PAYMENT as string[]).includes(status) && due > 0;
  const canPay = owes && !offline && gateway().mode !== "off";
  /** Online payments off: an approved (or part-paid) booking's own page shows where to pay instead of a pay button. */
  const payOffline = owes && offline;
  return {
    bookingNo: b.bookingNo,
    code: b.code,
    status,
    statusLabel: BOOKING_STATUS[status].label,
    statusHelp:
      offline && status === "APPROVED"
        ? "Approved. Please pay by bank transfer, UPI or cheque to confirm it; the bank details are below and in your approval email."
        : status === "REQUESTED"
          ? b.pencilExpiresAt
            ? "Waiting for approval. We hold your dates while we check your request."
            : "Waiting for approval."
          : status === "CONFIRMED"
            ? due > 0
              ? "Your booking is confirmed. The balance is still to be paid."
              : "Your booking is confirmed and paid in full."
            : BOOKING_STATUS[status].help,
    hall: { slug: hall.slug, name: hall.name },
    eventStart: b.eventStart,
    eventEnd: b.eventEnd,
    blockedStart: b.blockedStart,
    blockedEnd: b.blockedEnd,
    startTime: b.startTime,
    endTime: b.endTime,
    tierHours: b.tierHours,
    eventName: b.eventName,
    companyName: b.companyName,
    contactName: b.contactName,
    /** For the website's booking PDF (newer fields: the code is the visitor's own key, so these are their own details). */
    expoType: b.expoType,
    guests: b.guests,
    gstin: b.gstin,
    companyAddress: b.companyAddress,
    companyState: b.companyState,
    pincode: b.pincode,
    email: b.email,
    phone: b.phone,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
    priceLines: b.priceLines,
    subtotalPaise: b.subtotalPaise,
    gstPct: Number(b.gstPct),
    gstPaise: b.gstPaise,
    securityDepositPaise: b.securityDepositPaise,
    totalPaise: b.totalPaise,
    paidPaise: b.amountPaidPaise,
    duePaise: due,
    holdUntil: (status === "PENCIL" || status === "REQUESTED" ? b.pencilExpiresAt : status === "PAYING" ? b.holdExpiresAt : status === "APPROVED" || status === "ADVANCE_PAID" ? b.payByAt : null)?.toISOString() ?? null,
    declinedReason: status === "DECLINED" ? b.declinedReason : null,
    cancelledAt: b.cancelledAt?.toISOString() ?? null,
    refundDuePaise: b.refundDuePaise,
    payments: payments.map((p) => ({ paidAt: (p.paidAt ?? p.createdAt).toISOString(), amountPaise: p.amountPaise, how: p.method === "ONLINE" ? "Online" : "Recorded by our team", reference: p.razorpayPaymentId ?? null })),
    refunds: refunds.map((r) => ({ amountPaise: r.amountPaise, status: r.status === "DONE" ? "done" : r.status === "FAILED" ? "in progress" : "in progress", doneAt: r.doneAt?.toISOString() ?? null })),
    canPay,
    /** Pay by bank transfer, UPI or cheque (online payments are off). Newer field: older websites show statusHelp. */
    payOffline,
    /** Where to pay, only on an approved or part-paid booking's own page while online payments are off. Null otherwise, or when none are set. */
    bankDetails: payOffline ? bankDetailsOf(s) : null,
    /** What to quote with the payment. */
    paymentReference: payOffline ? b.bookingNo : null,
    /** The visitor can download the booking confirmation (once it's paid: an advance or in full). */
    hasConfirmation: hasConfirmation(status),
    /** Approved bookings may pay the smallest advance (or more) instead of everything. */
    minPaymentPaise: status === "APPROVED" ? Math.min(depositLimits(b.totalPaise, s.venueDepositMinPct).min, due) : due,
  };
}

/** GET /hall-bookings/{code}/confirmation: the booking confirmation PDF, the same one staff download. */
export async function publicConfirmationPdf(db: DB, code: string) {
  const row = await byCode(db, code);
  if (!row) return { ok: false as const, status: 404, message: "We couldn't find a booking with that code." };
  return bookingPdf(db, row.b.id, "confirmation");
}

/** POST /hall-bookings/{code}/payment-order: pays what's due (or, once approved, an advance). */
export async function publicPaymentOrder(db: DB, code: string, amountPaise: number | null) {
  const row = await byCode(db, code);
  if (!row) return null;
  const o = await openBalanceOrder(db, code, amountPaise);
  return { orderId: o.orderId, amountPaise: o.amountPaise, keyId: o.keyId, simulated: o.simulated, purpose: o.purpose.toLowerCase() };
}

export type VerifyAnswer = { ok: true; status: string; statusLabel: string; result: ConfirmResult["result"] } | { ok: false; status: number; error: string };

const answer = async (db: DB, code: string, r: ConfirmResult): Promise<VerifyAnswer> => {
  if (r.result === "unknown-order") return { ok: false, status: 404, error: "We couldn't find this payment. If money left your account, call us and we'll sort it out." };
  if (r.result === "wrong-amount") return { ok: false, status: 409, error: "This payment didn't match the amount due. Please call us." };
  const [b] = await db.select({ status: venueBookings.status }).from(venueBookings).where(eq(venueBookings.code, code));
  const status = (b?.status ?? ("status" in r ? r.status : "FAILED")) as BookingStatus;
  if (r.result === "refunded") return { ok: false, status: 409, error: "These dates were no longer available when the payment completed. Your payment is being refunded in full." };
  return { ok: true, status, statusLabel: BOOKING_STATUS[status].label, result: r.result };
};

/** The order must belong to this booking. */
async function orderOfBooking(db: DB, code: string, orderId: string) {
  const row = await byCode(db, code);
  if (!row) return null;
  const [p] = await db.select().from(venuePayments).where(and(eq(venuePayments.razorpayOrderId, orderId), eq(venuePayments.bookingId, row.b.id)));
  return p ?? null;
}

/** POST /hall-bookings/{code}/verify: Razorpay Checkout's signed answer. The webhook may have got there first. */
export async function publicVerify(db: DB, code: string, v: { orderId: string; paymentId: string; signature: string }, now: Date): Promise<VerifyAnswer> {
  const p = await orderOfBooking(db, code, v.orderId);
  if (!p) return { ok: false, status: 404, error: "We couldn't find this payment for your booking." };
  if (!gateway().checkoutSignatureOk(v.orderId, v.paymentId, v.signature)) return { ok: false, status: 400, error: "We couldn't confirm this payment. If money left your account, call us and we'll sort it out." };
  return answer(db, code, await confirmOnlinePayment(db, { orderId: v.orderId, paymentId: v.paymentId, amountPaise: p.amountPaise }, now));
}

/** POST /hall-bookings/{code}/simulate-payment: the demo's "test payment" (simulated Razorpay only). */
export async function publicSimulatePayment(db: DB, code: string, orderId: string, now: Date): Promise<VerifyAnswer> {
  if (gateway().mode !== "simulated") return { ok: false, status: 404, error: "Test payments are only available on a demo copy." };
  const p = await orderOfBooking(db, code, orderId);
  if (!p) return { ok: false, status: 404, error: "We couldn't find this payment for your booking." };
  const paymentId = simulatedPaymentId();
  // Goes through the same check as a real checkout answer.
  return publicVerify(db, code, { orderId, paymentId, signature: simulatedSignature(orderId, paymentId) }, now);
}
