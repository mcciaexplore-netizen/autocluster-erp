/**
 * Venue bookings: making them (website or staff), approval, holds, cancelling and completing.
 * Payments and refunds are in venue-payment-writer.ts. Works on any database handle.
 *
 * Dates: a booking claims one venue_days row per blocked date (unique per hall), under a per-hall
 * lock, so two bookings can never take the same date. A claim only succeeds on a free date (no row,
 * or a row that is OPEN with just a price); staff blocks and holds and other bookings stop it.
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { appUsers, customers, settings, venueBookingEvents, venueBookings, venueCounters, venueDays, venueHalls, venuePayments, venueRefunds } from "./schema";
import { UserFacingError } from "./quote-writer";
import { linkedTakenDays, lockHallGroup } from "./venue-links";
import { formatQuoteNo, financialYear } from "@/lib/pricing";
import { normalizeMobile } from "@/lib/crm/contact";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import { refundPct } from "@/lib/venues/rules";
import { approvalPayBy, BOOKING_STATUS, blockedRange, datesBetween, daysBefore, depositLimits, hourlyTimes, isActive, QuoteError, quoteBooking, requestHoldUntil, staffBookingSchema, venueFlow, type BookingStatus, type StaffBookingInput, type WebsiteBookingInput } from "@/lib/venues/booking-rules";
import { notifyBooking, type NotifyExtra } from "@/lib/venues/notify";
import type { VenueEmailKind } from "@/lib/venues/emails";

export interface Actor {
  name: string;
  userId: string | null;
}
export const WEBSITE: Actor = { name: "Website", userId: null };
export const SYSTEM: Actor = { name: "System", userId: null };

export type Booking = typeof venueBookings.$inferSelect;
type Hall = typeof venueHalls.$inferSelect;

/** Dates that can't be booked, in plain words (with an exhibition hall's set-up and dismantling days). */
export class DatesTakenError extends UserFacingError {
  constructor(public dates: { date: string; role: "set-up" | "event" | "dismantling" }[]) {
    super(`These dates aren't free any more: ${dates.map((d) => `${formatDate(d.date)}${d.role === "event" ? "" : ` (${d.role} day)`}`).join(", ")}. Please choose other dates.`);
  }
}

// ---- Small helpers --------------------------------------------------------------------------------

const newCode = () => randomBytes(8).toString("base64url").replace(/[-_]/g, "x").slice(0, 10).toUpperCase();

export async function addEvent(tx: DB | Tx, bookingId: string, type: string, message: string, by: string, data?: Record<string, unknown>) {
  await tx.insert(venueBookingEvents).values({ bookingId, type, message, by, data: data ?? null });
}

async function nextBookingNo(tx: Tx, now: Date) {
  const fy = financialYear(new Date(`${todayInIndia(now)}T12:00:00`));
  const [row] = await tx
    .insert(venueCounters)
    .values({ fy, lastSeq: 1 })
    .onConflictDoUpdate({ target: venueCounters.fy, set: { lastSeq: sql`${venueCounters.lastSeq} + 1` } })
    .returning({ seq: venueCounters.lastSeq });
  const [s] = await tx.select({ prefix: settings.venueBookingPrefix }).from(settings).where(eq(settings.id, 1));
  return { fy, seq: row.seq, bookingNo: formatQuoteNo(s?.prefix || "VB", fy, row.seq) };
}

/** The ERP customer with this GSTIN, else this mobile number. */
async function matchCustomer(tx: Tx, gstin: string | null | undefined, phone: string): Promise<string | null> {
  if (gstin) {
    const [c] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.gstin, gstin.toUpperCase()), isNull(customers.deletedAt))).limit(1);
    if (c) return c.id;
  }
  const mobile = normalizeMobile(phone);
  if (mobile) {
    const rows = await tx.select({ id: customers.id, p: customers.pocPhone }).from(customers).where(isNull(customers.deletedAt));
    const c = rows.find((r) => normalizeMobile(r.p) === mobile);
    if (c) return c.id;
  }
  return null;
}

const roleOf = (date: string, eventStart: string, eventEnd: string) => (date < eventStart ? "set-up" : date > eventEnd ? "dismantling" : "event") as "set-up" | "event" | "dismantling";

/**
 * Claims free dates for a booking. Throws DatesTakenError naming every date that isn't free, here or on
 * a hall sharing the floor (call it holding the group's lock: draftBooking takes it).
 */
async function claimDays(tx: Tx, hallId: string, dates: string[], status: string, bookingId: string, by: string, ev: { start: string; end: string }) {
  const taken: string[] = [];
  if (dates.length) {
    const sorted = [...dates].sort();
    const linked = await linkedTakenDays(tx, hallId, sorted[0], sorted[sorted.length - 1]);
    for (const date of dates) if (linked.has(date)) taken.push(date);
    if (taken.length) throw new DatesTakenError(taken.map((d) => ({ date: d, role: roleOf(d, ev.start, ev.end) })));
  }
  for (const date of dates) {
    const rows = await tx
      .insert(venueDays)
      .values({ hallId, date, status, bookingId, updatedBy: by })
      .onConflictDoUpdate({ target: [venueDays.hallId, venueDays.date], set: { status, bookingId, reason: null, updatedBy: by, updatedAt: new Date() }, setWhere: eq(venueDays.status, "OPEN") })
      .returning({ id: venueDays.id });
    if (!rows.length) taken.push(date);
  }
  if (taken.length) throw new DatesTakenError(taken.map((d) => ({ date: d, role: roleOf(d, ev.start, ev.end) })));
}

/** Gives a booking's dates back: free again (a date price set by staff stays). */
export async function freeDays(tx: DB | Tx, bookingId: string) {
  await tx.update(venueDays).set({ status: "OPEN", bookingId: null, reason: null, updatedAt: new Date() }).where(eq(venueDays.bookingId, bookingId));
  await tx.delete(venueDays).where(and(eq(venueDays.status, "OPEN"), isNull(venueDays.bookingId), isNull(venueDays.pricePaise), isNull(venueDays.tierPrices)));
}

/** Sets the calendar status of every date a booking holds. */
export async function markDays(tx: DB | Tx, bookingId: string, status: string) {
  await tx.update(venueDays).set({ status, updatedAt: new Date() }).where(eq(venueDays.bookingId, bookingId));
}

/** Date prices of a hall between two dates (for the quote). */
async function overridesFor(tx: DB | Tx, hallId: string, from: string, to: string) {
  const rows = await tx.select().from(venueDays).where(and(eq(venueDays.hallId, hallId), sql`${venueDays.date} between ${from} and ${to}`));
  return new Map(rows.map((r) => [r.date, { pricePaise: r.pricePaise, tierPrices: r.tierPrices }]));
}

async function venueRules(tx: DB | Tx) {
  const [s] = await tx.select().from(settings).where(eq(settings.id, 1));
  return s;
}

export async function getBooking(tx: DB | Tx, id: string) {
  const [b] = await tx.select().from(venueBookings).where(eq(venueBookings.id, id));
  return b;
}

async function lockBooking(tx: Tx, id: string) {
  const [b] = await tx.select().from(venueBookings).where(eq(venueBookings.id, id)).for("update");
  if (!b) throw new UserFacingError("That booking could not be found. Please reload the page.");
  return b;
}

// ---- Making a booking --------------------------------------------------------------------------------

export interface PaymentToOpen {
  paymentId: string;
  amountPaise: number;
  purpose: "DEPOSIT" | "FULL";
}

/**
 * A booking from the website. At-booking mode (the website's flow): pay later (pencil, held for the
 * pencil hold time), pay part now or pay in full (dates held for the paying window while the visitor
 * pays; full payment may take over another visitor's pencil when it succeeds). After-approval mode:
 * every booking is a request; its dates show as tentative until an Admin decides. Online payments
 * off (Settings > Website): every booking is a request too, held for the request hold days (it
 * lapses unless approved by then); it's paid offline after approval.
 */
export async function createWebsiteBooking(db: DB, input: WebsiteBookingInput, now: Date): Promise<{ booking: Booking; payment: PaymentToOpen | null }> {
  const rules = await venueRules(db);
  const [hall] = await db.select().from(venueHalls).where(and(eq(venueHalls.slug, input.hallSlug), eq(venueHalls.isActive, true), eq(venueHalls.showOnWebsite, true)));
  if (!hall) throw new UserFacingError("That hall isn't available for booking.");
  const flow = venueFlow(rules);
  const approval = flow !== "AT_BOOKING";
  const choice = approval ? "REQUEST" : input.paymentChoice === "later" ? "LATER" : input.paymentChoice === "part" ? "PART" : "FULL";
  if ((choice === "LATER" || choice === "PART") && !hall.pencilAllowed) throw new UserFacingError(`Holding dates (pencil booking) isn't available for the ${hall.name}. Please pay in full.`);

  const r = await db.transaction(async (tx) => {
    const draft = await draftBooking(tx, hall, { eventStart: input.eventStartDate, eventEnd: input.eventEndDate, tierHours: input.tierHours ?? null, startTime: input.startTime ?? null }, now);
    const status: BookingStatus = choice === "LATER" ? "PENCIL" : choice === "REQUEST" ? "REQUESTED" : "PAYING";
    let depositPaise: number | null = null;
    if (choice === "PART") {
      const lim = depositLimits(draft.quote.totalPaise, rules.venueDepositMinPct);
      const asked = input.depositAmount ? Math.round(input.depositAmount * 100) : lim.min;
      depositPaise = Math.min(Math.max(asked, lim.min), lim.max);
    }
    const [b] = await tx
      .insert(venueBookings)
      .values({
        ...draft.values,
        source: "WEBSITE",
        paymentChoice: choice,
        status,
        eventName: input.event.name,
        eventDescription: input.event.description || null,
        expoType: input.expoType || null,
        layout: input.layout || null,
        guests: input.guests ?? null,
        needs: input.needs || null,
        dailySchedule: input.dailySchedule ?? null,
        customerId: await matchCustomer(tx, input.company.gstin, input.contact.phone),
        companyName: input.company.name,
        gstin: input.company.gstin || null,
        companyAddress: input.company.address || null,
        companyState: input.company.state || null,
        pincode: input.company.pincode || null,
        contactName: input.contact.name,
        email: input.contact.email.toLowerCase(),
        phone: input.contact.phone,
        pencilExpiresAt:
          status === "PENCIL" ? new Date(now.getTime() + rules.venuePencilHoldHours * 3600_000) : status === "REQUESTED" && flow === "OFFLINE" ? requestHoldUntil(now, rules.venueRequestHoldDays, draft.values.blockedStart) : null,
        holdExpiresAt: status === "PAYING" ? new Date(now.getTime() + rules.venueCheckoutHoldMinutes * 60_000) : null,
        createdBy: "Website",
      })
      .returning();
    // Full payment: dates another visitor has pencilled are left alone now and taken over only if this payment succeeds.
    let claim = draft.dates;
    if (choice === "FULL") {
      const pencilled = await tx
        .select({ date: venueDays.date })
        .from(venueDays)
        .innerJoin(venueBookings, eq(venueBookings.id, venueDays.bookingId))
        .where(and(eq(venueDays.hallId, hall.id), inArray(venueDays.date, draft.dates), eq(venueDays.status, "PENCILLED"), eq(venueBookings.status, "PENCIL")));
      const skip = new Set(pencilled.map((p) => p.date));
      claim = draft.dates.filter((d) => !skip.has(d));
    }
    await claimDays(tx, hall.id, claim, BOOKING_STATUS[status].day!, b.id, "Website", { start: b.eventStart, end: b.eventEnd });
    let payment: PaymentToOpen | null = null;
    if (status === "PAYING") {
      const amountPaise = choice === "PART" ? depositPaise! : b.totalPaise;
      const [p] = await tx.insert(venuePayments).values({ bookingId: b.id, purpose: choice === "PART" ? "DEPOSIT" : "FULL", method: "ONLINE", status: "CREATED", amountPaise }).returning({ id: venuePayments.id });
      payment = { paymentId: p.id, amountPaise, purpose: choice === "PART" ? "DEPOSIT" : "FULL" };
    }
    const what = { LATER: "pay later (pencil)", PART: "deposit now", FULL: "pay in full", REQUEST: b.pencilExpiresAt ? `request (waiting for approval; dates held until ${formatDate(b.pencilExpiresAt)})` : "request (waiting for approval)" }[choice];
    await addEvent(tx, b.id, "CREATED", `Created via website: ${hall.name}, ${datesText(b)}; ${what}`, "Website");
    return { booking: b, payment };
  });
  if (r.booking.status === "PENCIL" || r.booking.status === "REQUESTED") await notifyBooking(db, r.booking.id, "received");
  return r;
}

/** A phone or walk-in booking: held as a pencil until the date staff pick (end of that day). */
export async function createStaffBooking(db: DB, input: StaffBookingInput, by: Actor, now: Date): Promise<Booking> {
  const parsed = staffBookingSchema.safeParse(input);
  if (!parsed.success) throw new UserFacingError(parsed.error.issues[0]?.message ?? "Some details need a second look.");
  const d = parsed.data;
  const [hall] = await db.select().from(venueHalls).where(eq(venueHalls.id, d.hallId));
  if (!hall || !hall.isActive) throw new UserFacingError("That hall isn't active.");
  const today = todayInIndia(now);
  if (d.holdUntil < today) throw new UserFacingError("The hold must last until today or later.");
  const b = await db.transaction(async (tx) => {
    const draft = await draftBooking(tx, hall, { eventStart: d.eventStart, eventEnd: d.eventEnd, tierHours: d.tierHours, startTime: d.startTime }, now);
    if (d.holdUntil > draft.values.blockedStart) throw new UserFacingError("The hold must end before the first booked day.");
    if (d.customerId) {
      const [c] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, d.customerId));
      if (!c) throw new UserFacingError("That customer could not be found.");
    }
    const [row] = await tx
      .insert(venueBookings)
      .values({
        ...draft.values,
        source: "STAFF",
        paymentChoice: "STAFF",
        status: "PENCIL",
        eventName: d.eventName,
        layout: d.layout || null,
        guests: d.guests,
        needs: d.needs || null,
        notes: d.notes || null,
        customerId: d.customerId ?? (await matchCustomer(tx, d.gstin, d.phone)),
        companyName: d.companyName,
        gstin: d.gstin || null,
        contactName: d.contactName,
        email: d.email.toLowerCase(),
        phone: d.phone,
        pencilExpiresAt: new Date(`${d.holdUntil}T23:59:59+05:30`),
        createdBy: by.name,
        createdByUserId: by.userId,
      })
      .returning();
    await claimDays(tx, hall.id, draft.dates, "PENCILLED", row.id, by.name, { start: row.eventStart, end: row.eventEnd });
    await addEvent(tx, row.id, "CREATED", `Booked by ${by.name} (phone or walk-in): ${hall.name}, ${datesText(row)}; held until ${formatDate(d.holdUntil)}`, by.name);
    return row;
  });
  await notifyBooking(db, b.id, "received");
  return b;
}

export interface RangeCheck {
  blockedStart: string;
  blockedEnd: string;
  /** Dates that can't be booked now; "pencilled" ones can still be taken by paying in full. */
  conflicts: { date: string; role: "set-up" | "event" | "dismantling"; status: string; pencilled: boolean }[];
  quote: ReturnType<typeof quoteBooking> | null;
  problem: string | null;
}

/** Before booking: are these dates free, and what would they cost? (No lock: a preview only.) */
export async function checkRange(db: DB | Tx, hall: Hall, d: { eventStart: string; eventEnd: string; tierHours: number | null }, now: Date): Promise<RangeCheck> {
  const { blockedStart, blockedEnd } = blockedRange(hall.hallType, d.eventStart, d.eventEnd);
  const base = { blockedStart, blockedEnd, conflicts: [], quote: null };
  if (d.eventEnd < d.eventStart) return { ...base, problem: "The end date must be on or after the start date." };
  if (blockedStart < todayInIndia(now)) return { ...base, problem: hall.hallType === "exhibition" ? "The set-up day (the day before the event) can't be in the past." : "The first day can't be in the past." };
  if (datesBetween(blockedStart, blockedEnd).length > 62) return { ...base, problem: "A booking can be at most 2 months long." };
  const rows = await db
    .select({ date: venueDays.date, status: venueDays.status, bookingStatus: venueBookings.status, pricePaise: venueDays.pricePaise, tierPrices: venueDays.tierPrices })
    .from(venueDays)
    .leftJoin(venueBookings, eq(venueBookings.id, venueDays.bookingId))
    .where(and(eq(venueDays.hallId, hall.id), sql`${venueDays.date} between ${blockedStart} and ${blockedEnd}`));
  const own = rows.filter((r) => r.status !== "OPEN");
  const ownDates = new Set(own.map((r) => r.date));
  // A date taken on a hall sharing the floor (e.g. Hall A + B for Hall A) can't be taken over, even by paying in full.
  const linked = [...(await linkedTakenDays(db, hall.id, blockedStart, blockedEnd)).values()].filter((l) => !ownDates.has(l.date));
  const conflicts = [
    ...own.map((r) => ({ date: r.date, role: roleOf(r.date, d.eventStart, d.eventEnd), status: r.status, pencilled: r.status === "PENCILLED" && r.bookingStatus === "PENCIL" })),
    ...linked.map((l) => ({ date: l.date, role: roleOf(l.date, d.eventStart, d.eventEnd), status: l.status === "BLOCKED" || l.status === "STAFF_HOLD" ? l.status : "BOOKED", pencilled: false })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  try {
    const quote = quoteBooking(hall, d.eventStart, d.eventEnd, hall.pricingMode === "hourly" ? d.tierHours : null, new Map(rows.map((r) => [r.date, { pricePaise: r.pricePaise, tierPrices: r.tierPrices }])));
    return { blockedStart, blockedEnd, conflicts, quote, problem: null };
  } catch (e) {
    if (e instanceof QuoteError) return { blockedStart, blockedEnd, conflicts, quote: null, problem: e.message };
    throw e;
  }
}

/** Checks the dates, works out the price and the number. Inside a transaction holding the hall's lock. */
async function draftBooking(tx: Tx, hall: Hall, d: { eventStart: string; eventEnd: string; tierHours: number | null; startTime: string | null }, now: Date) {
  if (d.eventEnd < d.eventStart) throw new UserFacingError("The end date must be on or after the start date.");
  const { blockedStart, blockedEnd } = blockedRange(hall.hallType, d.eventStart, d.eventEnd);
  if (blockedStart < todayInIndia(now)) throw new UserFacingError(hall.hallType === "exhibition" ? "The set-up day (the day before the event) can't be in the past." : "The first day can't be in the past.");
  if (datesBetween(blockedStart, blockedEnd).length > 62) throw new UserFacingError("A booking can be at most 2 months long.");
  await lockHallGroup(tx, hall.id);
  try {
    const times = hall.pricingMode === "hourly" ? hourlyTimes(hall.hourlyTiers, d.tierHours, d.startTime, hall.openFrom, hall.openTo) : null;
    const quote = quoteBooking(hall, d.eventStart, d.eventEnd, hall.pricingMode === "hourly" ? d.tierHours : null, await overridesFor(tx, hall.id, blockedStart, blockedEnd));
    const no = await nextBookingNo(tx, now);
    return {
      dates: datesBetween(blockedStart, blockedEnd),
      quote,
      values: {
        ...no,
        code: newCode(),
        hallId: hall.id,
        eventStart: d.eventStart,
        eventEnd: d.eventEnd,
        blockedStart,
        blockedEnd,
        tierHours: times ? d.tierHours : null,
        startTime: times?.startTime ?? null,
        endTime: times?.endTime ?? null,
        priceLines: quote.lines,
        subtotalPaise: quote.subtotalPaise,
        gstPct: String(quote.gstPct),
        gstPaise: quote.gstPaise,
        securityDepositPaise: quote.securityDepositPaise,
        totalPaise: quote.totalPaise,
      },
    };
  } catch (e) {
    if (e instanceof QuoteError) throw new UserFacingError(e.message);
    throw e;
  }
}

export const datesText = (b: { eventStart: string; eventEnd: string }) => (b.eventStart === b.eventEnd ? formatDate(b.eventStart) : `${formatDate(b.eventStart)} to ${formatDate(b.eventEnd)}`);

// ---- Decisions and changes ---------------------------------------------------------------------------

/** The split rule, the other way round: someone who recorded a payment on a booking can't decide on it. */
async function refuseIfRecordedPayment(tx: Tx, id: string, by: Actor, what: string) {
  if (!by.userId) return;
  const [p] = await tx.select({ id: venuePayments.id }).from(venuePayments).where(and(eq(venuePayments.bookingId, id), eq(venuePayments.recordedByUserId, by.userId))).limit(1);
  if (p) throw new UserFacingError(`You recorded a payment on this booking, so someone else has to ${what} it.`);
}

/**
 * Approve a request. The visitor gets the payment link (online payments on) or the bank details and
 * the amount (off), and has the set days to pay (not past the first day).
 */
export async function approveBooking(db: DB, id: string, by: Actor, now: Date) {
  const rules = await venueRules(db);
  const b = await db.transaction(async (tx) => {
    const b = await lockBooking(tx, id);
    if (b.status !== "REQUESTED") throw new UserFacingError(`Only requests can be approved; this booking is ${BOOKING_STATUS[b.status as BookingStatus].label.toLowerCase()}.`);
    await refuseIfRecordedPayment(tx, id, by, "approve");
    const payByAt = approvalPayBy(now, rules.venueApprovalPayDays, b.blockedStart);
    if (!payByAt) throw new UserFacingError("The first booked day has already passed, so this request can't be approved. Decline it instead.");
    const [row] = await tx.update(venueBookings).set({ status: "APPROVED", payByAt, pencilExpiresAt: null, decidedBy: by.name, decidedByUserId: by.userId, decidedAt: now, updatedAt: now }).where(eq(venueBookings.id, id)).returning();
    await addEvent(tx, id, "APPROVED", `Approved by ${by.name}; to be paid by ${formatDate(payByAt)}`, by.name);
    return row;
  });
  // The payment link (or, with online payments off, the bank details) is the point of approving: always sent.
  await notifyBooking(db, b.id, rules.venueOnlinePayments ? "approved" : "approved_offline", { force: true });
  return b;
}

/** Approval mode: decline a request (or an approved one not yet paid), with a reason the visitor sees. */
export async function declineBooking(db: DB, id: string, reason: string, by: Actor, now: Date) {
  const why = reason.trim();
  if (why.length < 3) throw new UserFacingError("Please give the reason the visitor will see.");
  const b = await db.transaction(async (tx) => {
    const b = await lockBooking(tx, id);
    if (b.status !== "REQUESTED" && !(b.status === "APPROVED" && b.amountPaidPaise === 0)) throw new UserFacingError("Only requests (or approved bookings with nothing paid) can be declined. Cancel it instead.");
    await refuseIfRecordedPayment(tx, id, by, "decline");
    const [row] = await tx.update(venueBookings).set({ status: "DECLINED", declinedReason: why, decidedBy: by.name, decidedByUserId: by.userId, decidedAt: now, updatedAt: now }).where(eq(venueBookings.id, id)).returning();
    await freeDays(tx, id);
    await addEvent(tx, id, "DECLINED", `Declined by ${by.name}: ${why}`, by.name);
    return row;
  });
  await notifyBooking(db, b.id, "declined", { reason: why });
  return b;
}

/** Gives a pencil, a request on hold, or an approved booking more time. */
export async function extendHold(db: DB, id: string, until: string, by: Actor, now: Date) {
  return db.transaction(async (tx) => {
    const b = await lockBooking(tx, id);
    if (b.status !== "PENCIL" && b.status !== "APPROVED" && !(b.status === "REQUESTED" && b.pencilExpiresAt)) throw new UserFacingError("Only a pencil, a request on hold or an approved booking has a hold to extend.");
    if (until < todayInIndia(now)) throw new UserFacingError("Pick today or a later date.");
    if (until >= b.blockedStart) throw new UserFacingError("The hold must end before the first booked day.");
    const at = new Date(`${until}T23:59:59+05:30`);
    const [row] = await tx
      .update(venueBookings)
      .set(b.status === "PENCIL" || b.status === "REQUESTED" ? { pencilExpiresAt: at, expiringSentAt: null, updatedAt: now } : { payByAt: at, updatedAt: now })
      .where(eq(venueBookings.id, id))
      .returning();
    await addEvent(tx, id, "HOLD", `Hold extended by ${by.name} until ${formatDate(until)}`, by.name);
    return row;
  });
}

/** What cancelling today would give back: the refund slab's % of what was paid (less the security deposit, returned in full). */
export async function cancelPreview(db: DB | Tx, id: string, now: Date) {
  const b = await getBooking(db, id);
  if (!b) throw new UserFacingError("That booking could not be found.");
  const rules = await venueRules(db);
  const days = daysBefore(b.blockedStart, todayInIndia(now));
  const pct = refundPct(rules.venueRefundSlabs, Math.max(days, 0));
  const security = Math.min(b.securityDepositPaise, b.amountPaidPaise);
  const hire = b.amountPaidPaise - security;
  return { daysBefore: days, pct, paidPaise: b.amountPaidPaise, refundPaise: Math.round((hire * pct) / 100) + security };
}

/** Cancels a booking: frees its dates and plans the refund (staff may change the amount, with a reason). */
export async function cancelBooking(db: DB, id: string, input: { reason: string; refundPaise: number | null }, by: Actor, now: Date) {
  const why = input.reason.trim();
  if (why.length < 3) throw new UserFacingError("Please give a reason for cancelling.");
  const preview = await cancelPreview(db, id, now);
  const refund = input.refundPaise ?? preview.refundPaise;
  if (refund < 0 || refund > preview.paidPaise) throw new UserFacingError(`The refund can be from ₹0 up to what was paid (${formatINRWhole(preview.paidPaise)}).`);
  const b = await db.transaction(async (tx) => {
    const b = await lockBooking(tx, id);
    if (!isActive(b.status) || b.status === "PAYING") throw new UserFacingError(b.status === "PAYING" ? "The visitor is paying right now. Try again in a few minutes." : "This booking is already closed.");
    const [row] = await tx.update(venueBookings).set({ status: "CANCELLED", cancelledAt: now, cancelReason: why, refundDuePaise: refund, updatedAt: now }).where(eq(venueBookings.id, id)).returning();
    await freeDays(tx, id);
    const changed = refund !== preview.refundPaise ? ` (policy: ${formatINRWhole(preview.refundPaise)}, ${preview.pct}%)` : "";
    await addEvent(tx, id, "CANCELLED", `Cancelled by ${by.name}: ${why}. Refund ${formatINRWhole(refund)}${changed}`, by.name, { refundPaise: refund, policyPaise: preview.refundPaise, pct: preview.pct });
    if (refund > 0) await planRefunds(tx, row, refund, "CANCELLED", by, why);
    return row;
  });
  await notifyBooking(db, b.id, "cancelled");
  return b;
}

/** After the event: mark it completed (the dates stay booked in the record). */
export async function completeBooking(db: DB, id: string, by: Actor, now: Date) {
  return db.transaction(async (tx) => {
    const b = await lockBooking(tx, id);
    if (b.status !== "CONFIRMED" && b.status !== "ADVANCE_PAID") throw new UserFacingError("Only confirmed bookings can be marked completed.");
    if (b.eventEnd > todayInIndia(now)) throw new UserFacingError("The event isn't over yet.");
    const [row] = await tx.update(venueBookings).set({ status: "COMPLETED", completedAt: now, updatedAt: now }).where(eq(venueBookings.id, id)).returning();
    const due = b.totalPaise - b.amountPaidPaise;
    await addEvent(tx, id, "COMPLETED", `Marked completed by ${by.name}${due > 0 ? `; ${formatINRWhole(due)} still to be paid` : ""}`, by.name);
    return row;
  });
}

/**
 * Plans refunds of an amount across the booking's paid payments, newest first: against an online
 * payment it's an online refund (sent to Razorpay by venue-payment-writer), otherwise it waits for
 * Accounts to pay it back and record it.
 */
export async function planRefunds(tx: DB | Tx, b: Booking, amountPaise: number, reason: string, by: Actor, note?: string) {
  const paid = await tx.select().from(venuePayments).where(and(eq(venuePayments.bookingId, b.id), eq(venuePayments.status, "PAID"))).orderBy(desc(venuePayments.paidAt));
  const done = await tx.select({ paymentId: venueRefunds.paymentId, amount: venueRefunds.amountPaise, status: venueRefunds.status }).from(venueRefunds).where(eq(venueRefunds.bookingId, b.id));
  let left = amountPaise;
  for (const p of paid) {
    if (left <= 0) break;
    const already = done.filter((r) => r.paymentId === p.id && r.status !== "FAILED").reduce((s, r) => s + r.amount, 0);
    const take = Math.min(left, p.amountPaise - already);
    if (take <= 0) continue;
    await tx.insert(venueRefunds).values({ bookingId: b.id, paymentId: p.id, amountPaise: take, reason, note: note ?? null, method: p.method === "ONLINE" ? "ONLINE" : "OFFLINE", status: "PENDING", createdBy: by.name, createdByUserId: by.userId });
    left -= take;
  }
  if (left > 0) await tx.insert(venueRefunds).values({ bookingId: b.id, amountPaise: left, reason, note: note ?? null, method: "OFFLINE", status: "PENDING", createdBy: by.name, createdByUserId: by.userId });
}

const formatINRWhole = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Sends one of the visitor emails for a booking from outside this file (e.g. "Send payment link"). */
export async function sendBookingEmail(db: DB, id: string, kind: VenueEmailKind, extra: NotifyExtra = {}) {
  return notifyBooking(db, id, kind, extra);
}

/** People's names for decided-by checks (Phase 6 split rule). */
export async function userName(db: DB | Tx, userId: string) {
  const [u] = await db.select({ name: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId));
  return u?.name ?? null;
}
