/**
 * Venue bookings: making them (website or staff), approval, holds, cancelling and completing.
 * Payments and refunds are in venue-payment-writer.ts. Works on any database handle.
 *
 * Dates: a booking claims one venue_days row per blocked date (unique per hall), under a per-hall
 * lock, so two bookings can never take the same date. A claim only succeeds on a free date (no row,
 * or a row that is OPEN with just a price); staff blocks and holds and other bookings stop it.
 * An hourly hall is booked by time slot instead: several bookings can share a date as long as their times
 * don't overlap (checked under the same lock against the other bookings' slots; staff blocks still take the
 * whole date), and its bookings leave no venue_days row.
 *
 * Approval (ACDRI's rule): a website booking paid now (in full, or a deposit) confirms itself once the payment
 * succeeds. Everything else is a request (REQUESTED) that an Admin approves or declines (venues.bookings.approve):
 * a website pay-later (pencil) booking, a staff (phone or walk-in) booking, and every website booking while
 * online payments are off or in after-approval mode. A request holds its dates (or its time slot in an hourly hall)
 * until it is decided or its hold ends. Approved, it is paid online or recorded by staff (Approved, then Advance
 * paid or Booked).
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { appUsers, customers, settings, venueBookingEvents, venueBookings, venueCounters, venueDays, venueHalls, venuePayments, venueRefunds } from "./schema";
import { sendNotices } from "./notice-writer";
import { UserFacingError } from "./quote-writer";
import { trnProgrammes } from "./schema-training";
import { linkedTakenDays, lockHallGroup } from "./venue-links";
import { bookedSlotsBetween, type BookedSlot } from "./venue-writer";
import { formatQuoteNo, financialYear } from "@/lib/pricing";
import { normalizeMobile } from "@/lib/crm/contact";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import { refundPct } from "@/lib/venues/rules";
import { isSlotHall, slotLabel, slotsOverlap, type Slot } from "@/lib/venues/slots";
import { approvalPayBy, BOOKING_STATUS, blockedRange, canBeTakenOver, datesBetween, daysBefore, depositLimits, hourlyTimes, isActive, QuoteError, quoteBooking, requestHoldUntil, staffBookingSchema, venueFlow, type BookingStatus, type RateKind, type StaffBookingInput, type WebsiteBookingInput } from "@/lib/venues/booking-rules";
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

/** A time on a date that is already booked, in plain words. */
export class SlotTakenError extends UserFacingError {
  constructor(public clashes: BookedSlot[]) {
    const shown = clashes.slice(0, 3).map((c) => `${formatDate(c.date)}, ${slotLabel(c.from, c.to)} (${c.bookingNo})`);
    super(`That time isn't free: ${shown.join("; ")}${clashes.length > 3 ? ` and ${clashes.length - 3} more` : ""} is already booked. Please choose another time.`);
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
 * pencil hold time, and waiting for an Admin's approval), pay part now or pay in full (dates held for the paying
 * window while the visitor pays; full payment may take over another visitor's unpaid pencil when it succeeds). After-approval mode:
 * every booking is a request; its dates show as tentative until an Admin decides. Online payments
 * off (Settings > Website): every booking is a request too, held for the request hold days (it
 * lapses unless approved by then); it's paid offline after approval.
 */
export async function createWebsiteBooking(db: DB, input: WebsiteBookingInput, now: Date): Promise<{ booking: Booking; payment: PaymentToOpen | null }> {
  const rules = await venueRules(db);
  const [hall] = await db.select().from(venueHalls).where(and(eq(venueHalls.slug, input.hallSlug), eq(venueHalls.isActive, true), eq(venueHalls.showOnWebsite, true)));
  if (!hall) throw new UserFacingError("That hall isn't available for booking.");
  const flow = venueFlow(rules);
  // Only paying now confirms by itself; anything paid after the booking waits for an Admin's approval.
  const approval = flow !== "AT_BOOKING";
  const choice = approval ? "REQUEST" : input.paymentChoice === "later" ? "LATER" : input.paymentChoice === "part" ? "PART" : "FULL";
  if ((choice === "LATER" || choice === "PART") && !hall.pencilAllowed) throw new UserFacingError(`Holding dates (pencil booking) isn't available for the ${hall.name}. Please pay in full.`);

  const r = await db.transaction(async (tx) => {
    const draft = await draftBooking(tx, hall, { eventStart: input.eventStartDate, eventEnd: input.eventEndDate, tierHours: input.tierHours ?? null, startTime: input.startTime ?? null, endTime: input.endTime ?? null }, now);
    // Pay later (pencil) is a request too: held for the pencil hold time while an Admin decides.
    const status: BookingStatus = choice === "LATER" || choice === "REQUEST" ? "REQUESTED" : "PAYING";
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
          choice === "LATER"
            ? requestHoldUntil(now, rules.venuePencilHoldHours / 24, draft.values.blockedStart)
            : choice === "REQUEST" && flow === "OFFLINE"
              ? requestHoldUntil(now, rules.venueRequestHoldDays, draft.values.blockedStart)
              : null,
        holdExpiresAt: status === "PAYING" ? new Date(now.getTime() + rules.venueCheckoutHoldMinutes * 60_000) : null,
        createdBy: "Website",
      })
      .returning();
    // Full payment: dates another visitor has pencilled are left alone now and taken over only if this payment succeeds.
    let claim = draft.slot ? [] : draft.dates;
    if (choice === "FULL" && !draft.slot) {
      const pencilled = await tx
        .select({ date: venueDays.date, status: venueBookings.status, paymentChoice: venueBookings.paymentChoice })
        .from(venueDays)
        .innerJoin(venueBookings, eq(venueBookings.id, venueDays.bookingId))
        .where(and(eq(venueDays.hallId, hall.id), inArray(venueDays.date, draft.dates), eq(venueDays.status, "PENCILLED"), inArray(venueBookings.status, ["PENCIL", "REQUESTED"])))
        .then((rows) => rows.filter(canBeTakenOver));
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
    const held = b.pencilExpiresAt ? `; dates held until ${formatDate(b.pencilExpiresAt)}` : "";
    const what = { LATER: `pay later (pencil): waiting for approval${held}`, PART: "deposit now", FULL: "pay in full", REQUEST: `request (waiting for approval${held})` }[choice];
    await addEvent(tx, b.id, "CREATED", `Created via website: ${hall.name}, ${datesText(b)}; ${what}`, "Website");
    return { booking: b, payment };
  });
  if (r.booking.status === "REQUESTED") await notifyBooking(db, r.booking.id, "received");
  return r;
}

/**
 * A phone or walk-in booking: a request waiting for an Admin's approval, its dates (or time slot) held for the
 * request hold days. Once approved, payments are recorded on it.
 */
export async function createStaffBooking(db: DB, input: StaffBookingInput, by: Actor, now: Date): Promise<Booking> {
  const parsed = staffBookingSchema.safeParse(input);
  if (!parsed.success) throw new UserFacingError(parsed.error.issues[0]?.message ?? "Some details need a second look.");
  const d = parsed.data;
  const [hall] = await db.select().from(venueHalls).where(eq(venueHalls.id, d.hallId));
  if (!hall || !hall.isActive) throw new UserFacingError("That hall isn't active.");
  const rules = await venueRules(db);
  const b = await db.transaction(async (tx) => {
    const draft = await draftBooking(tx, hall, { eventStart: d.eventStart, eventEnd: d.eventEnd, tierHours: d.tierHours ?? null, startTime: d.startTime, endTime: d.endTime ?? null, rateKind: d.rateKind }, now);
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
        status: "REQUESTED",
        mealIncluded: d.mealIncluded ?? false,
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
        pencilExpiresAt: requestHoldUntil(now, rules.venueRequestHoldDays, draft.values.blockedStart),
        createdBy: by.name,
        createdByUserId: by.userId,
      })
      .returning();
    if (!draft.slot) await claimDays(tx, hall.id, draft.dates, BOOKING_STATUS.REQUESTED.day!, row.id, by.name, { start: row.eventStart, end: row.eventEnd });
    await addEvent(tx, row.id, "CREATED", `Requested by ${by.name} (phone or walk-in): ${hall.name}, ${datesText(row)}${row.startTime && row.endTime ? `, ${slotLabel(row.startTime, row.endTime)}` : ""}${d.mealIncluded ? "; meal included" : ""}; waiting for approval, held until ${formatDate(row.pencilExpiresAt!)}`, by.name);
    return row;
  });
  await notifyBooking(db, b.id, "received");
  return b;
}

export interface RangeCheck {
  blockedStart: string;
  blockedEnd: string;
  /** Dates that can't be booked now; "pencilled" ones can still be taken by paying in full. An hourly hall's time that is taken carries the slot (clash). */
  conflicts: { date: string; role: "set-up" | "event" | "dismantling"; status: string; pencilled: boolean; clash?: { from: string; to: string } }[];
  /** An hourly hall: the slots other bookings already have on these dates, so staff see what is taken and what is free. */
  booked: BookedSlot[];
  /** An hourly hall: the slot as it would be booked and the duration it is charged at. */
  times: { startTime: string; endTime: string; tierHours: number } | null;
  quote: ReturnType<typeof quoteBooking> | null;
  problem: string | null;
}

/** Before booking: are these dates (and, for an hourly hall, this time) free, and what would they cost? (No lock: a preview only.) */
export async function checkRange(db: DB | Tx, hall: Hall, d: { eventStart: string; eventEnd: string; tierHours: number | null; startTime?: string | null; endTime?: string | null; rateKind?: RateKind }, now: Date): Promise<RangeCheck> {
  const { blockedStart, blockedEnd } = blockedRange(hall.hallType, d.eventStart, d.eventEnd);
  const base = { blockedStart, blockedEnd, conflicts: [], booked: [], times: null, quote: null };
  if (d.eventEnd < d.eventStart) return { ...base, problem: "The end date must be on or after the start date." };
  if (blockedStart < todayInIndia(now)) return { ...base, problem: hall.hallType === "exhibition" ? "The set-up day (the day before the event) can't be in the past." : "The first day can't be in the past." };
  if (datesBetween(blockedStart, blockedEnd).length > 62) return { ...base, problem: "A booking can be at most 2 months long." };
  const rows = await db
    .select({ date: venueDays.date, status: venueDays.status, bookingStatus: venueBookings.status, paymentChoice: venueBookings.paymentChoice, pricePaise: venueDays.pricePaise, tierPrices: venueDays.tierPrices })
    .from(venueDays)
    .leftJoin(venueBookings, eq(venueBookings.id, venueDays.bookingId))
    .where(and(eq(venueDays.hallId, hall.id), sql`${venueDays.date} between ${blockedStart} and ${blockedEnd}`));
  const overrides = new Map(rows.map((r) => [r.date, { pricePaise: r.pricePaise, tierPrices: r.tierPrices }]));

  if (isSlotHall(hall)) {
    // By the hour: staff blocks take a whole date; other bookings only take their own time.
    const booked = await bookedSlotsBetween(db, [hall.id], blockedStart, blockedEnd);
    let times: RangeCheck["times"] = null;
    let problem: string | null = null;
    if (d.startTime) {
      try {
        times = hourlyTimes(hall.hourlyTiers, d.tierHours, d.startTime, hall.openFrom, hall.openTo, d.endTime);
      } catch (e) {
        if (!(e instanceof QuoteError)) throw e;
        problem = e.message;
      }
    }
    const conflicts: RangeCheck["conflicts"] = rows.filter((r) => r.status === "BLOCKED" || r.status === "STAFF_HOLD").map((r) => ({ date: r.date, role: "event", status: r.status, pencilled: false }));
    if (times) {
      const mine = { from: times.startTime, to: times.endTime };
      for (const b of booked) if (slotsOverlap(b, mine)) conflicts.push({ date: b.date, role: "event", status: "BOOKED", pencilled: false, clash: { from: b.from, to: b.to } });
    }
    conflicts.sort((a, b) => a.date.localeCompare(b.date) || (a.clash?.from ?? "").localeCompare(b.clash?.from ?? ""));
    if (problem) return { blockedStart, blockedEnd, conflicts, booked, times: null, quote: null, problem };
    try {
      const quote = quoteBooking(hall, d.eventStart, d.eventEnd, times ? times.tierHours : d.tierHours, overrides, d.rateKind ?? "STANDARD");
      return { blockedStart, blockedEnd, conflicts, booked, times, quote, problem: null };
    } catch (e) {
      if (e instanceof QuoteError) return { blockedStart, blockedEnd, conflicts, booked, times, quote: null, problem: e.message };
      throw e;
    }
  }

  const own = rows.filter((r) => r.status !== "OPEN");
  const ownDates = new Set(own.map((r) => r.date));
  // A date taken on a hall sharing the floor (e.g. Hall A + B for Hall A) can't be taken over, even by paying in full.
  const linked = [...(await linkedTakenDays(db, hall.id, blockedStart, blockedEnd)).values()].filter((l) => !ownDates.has(l.date));
  const conflicts = [
    ...own.map((r) => ({ date: r.date, role: roleOf(r.date, d.eventStart, d.eventEnd), status: r.status, pencilled: r.status === "PENCILLED" && !!r.bookingStatus && canBeTakenOver({ status: r.bookingStatus, paymentChoice: r.paymentChoice ?? "" }) })),
    ...linked.map((l) => ({ date: l.date, role: roleOf(l.date, d.eventStart, d.eventEnd), status: l.status === "BLOCKED" || l.status === "STAFF_HOLD" ? l.status : "BOOKED", pencilled: false })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  try {
    const quote = quoteBooking(hall, d.eventStart, d.eventEnd, null, overrides, d.rateKind ?? "STANDARD");
    return { blockedStart, blockedEnd, conflicts, booked: [], times: null, quote, problem: null };
  } catch (e) {
    if (e instanceof QuoteError) return { blockedStart, blockedEnd, conflicts, booked: [], times: null, quote: null, problem: e.message };
    throw e;
  }
}

/**
 * An hourly hall: the other bookings' slots that overlap this one on any of the dates, and the dates staff have blocked or
 * kept for their own use (those take the whole date). Call it holding the hall's lock.
 */
export async function slotConflicts(db: DB | Tx, hallId: string, dates: string[], slot: Slot): Promise<{ clashes: BookedSlot[]; blocked: string[] }> {
  if (!dates.length) return { clashes: [], blocked: [] };
  const sorted = [...dates].sort();
  const want = new Set(dates);
  const booked = await bookedSlotsBetween(db, [hallId], sorted[0], sorted[sorted.length - 1]);
  const clashes = booked.filter((b) => want.has(b.date) && slotsOverlap(b, slot));
  const rows = await db
    .select({ date: venueDays.date })
    .from(venueDays)
    .where(and(eq(venueDays.hallId, hallId), inArray(venueDays.status, ["BLOCKED", "STAFF_HOLD"]), sql`${venueDays.date} between ${sorted[0]} and ${sorted[sorted.length - 1]}`));
  return { clashes, blocked: rows.map((r) => r.date).filter((d) => want.has(d)).sort() };
}

/** Checks the dates, works out the price and the number. Inside a transaction holding the hall's lock. */
async function draftBooking(tx: Tx, hall: Hall, d: { eventStart: string; eventEnd: string; tierHours: number | null; startTime: string | null; endTime?: string | null; rateKind?: RateKind }, now: Date) {
  if (d.eventEnd < d.eventStart) throw new UserFacingError("The end date must be on or after the start date.");
  const { blockedStart, blockedEnd } = blockedRange(hall.hallType, d.eventStart, d.eventEnd);
  if (blockedStart < todayInIndia(now)) throw new UserFacingError(hall.hallType === "exhibition" ? "The set-up day (the day before the event) can't be in the past." : "The first day can't be in the past.");
  if (datesBetween(blockedStart, blockedEnd).length > 62) throw new UserFacingError("A booking can be at most 2 months long.");
  await lockHallGroup(tx, hall.id);
  try {
    const times = isSlotHall(hall) ? hourlyTimes(hall.hourlyTiers, d.tierHours, d.startTime, hall.openFrom, hall.openTo, d.endTime) : null;
    const dates = datesBetween(blockedStart, blockedEnd);
    if (times) {
      // An hourly hall: the dates must not be blocked by staff, and the time must be free on each of them.
      const taken = await slotConflicts(tx, hall.id, dates, { from: times.startTime, to: times.endTime });
      if (taken.blocked.length) throw new DatesTakenError(taken.blocked.map((date) => ({ date, role: roleOf(date, d.eventStart, d.eventEnd) })));
      if (taken.clashes.length) throw new SlotTakenError(taken.clashes);
    }
    const rateKind = d.rateKind ?? "STANDARD";
    const quote = quoteBooking(hall, d.eventStart, d.eventEnd, times ? times.tierHours : null, await overridesFor(tx, hall.id, blockedStart, blockedEnd), rateKind);
    const no = await nextBookingNo(tx, now);
    return {
      dates,
      /** An hourly hall's booking holds its time slot, not the dates (no venue_days rows). */
      slot: !!times,
      quote,
      values: {
        ...no,
        code: newCode(),
        hallId: hall.id,
        eventStart: d.eventStart,
        eventEnd: d.eventEnd,
        blockedStart,
        blockedEnd,
        rateKind,
        tierHours: times ? times.tierHours : null,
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

/**
 * A hall held by one of the institute's own departments for a programme: a request without a price that an Admin confirms or declines like any other.
 * It has no hold to run out and nobody is emailed; the person who asked is told in the bell. Runs inside the caller's transaction.
 * It is never charged, so it never takes the hall's exhibition rate (`rateKind` is always STANDARD here, whatever the hall has), and confirming it needs no note.
 */
export async function createInternalHold(tx: Tx, d: { hallId: string; eventStart: string; eventEnd: string; startTime: string | null; endTime: string | null; eventName: string; guests: number; department: string; contact: string; email: string; notes: string }, by: Actor, now: Date) {
  const [found] = await tx.select().from(venueHalls).where(eq(venueHalls.id, d.hallId));
  if (!found || !found.isActive) throw new UserFacingError("That hall isn't active.");
  // A hall that has no price yet can still be held: nothing is charged.
  const hall = { ...found, dayPricePaise: found.dayPricePaise ?? 0, setupDayPricePaise: found.setupDayPricePaise ?? 0 };
  const draft = await draftBooking(tx, hall, { eventStart: d.eventStart, eventEnd: d.eventEnd, tierHours: null, startTime: d.startTime, endTime: d.endTime }, now);
  const [row] = await tx
    .insert(venueBookings)
    .values({ ...draft.values, priceLines: [], subtotalPaise: 0, gstPaise: 0, securityDepositPaise: 0, totalPaise: 0, rateKind: "STANDARD", internal: true, source: "STAFF", paymentChoice: "STAFF", status: "REQUESTED", eventName: d.eventName, guests: d.guests, companyName: d.department, contactName: d.contact, email: d.email, phone: "", notes: d.notes, createdBy: by.name, createdByUserId: by.userId })
    .returning();
  if (!draft.slot) await claimDays(tx, hall.id, draft.dates, BOOKING_STATUS.REQUESTED.day!, row.id, by.name, { start: row.eventStart, end: row.eventEnd });
  await addEvent(tx, row.id, "CREATED", `Asked for by ${by.name} (${d.department}), without charge: ${hall.name}, ${datesText(row)}${row.startTime && row.endTime ? `, ${slotLabel(row.startTime, row.endTime)}` : ""}; waiting for approval`, by.name);
  return { ...row, hall: hall.name };
}

/** Tells the person who asked for an internal hold what became of it. */
async function tellHolder(tx: Tx, b: Booking, what: string, by: Actor) {
  if (!b.internal || !b.createdByUserId || b.createdByUserId === by.userId) return;
  const [p] = await tx.select({ id: trnProgrammes.id }).from(trnProgrammes).where(eq(trnProgrammes.venueBookingId, b.id));
  await sendNotices(tx, "training", [{ userId: b.createdByUserId, title: `Hall ${what}: ${b.eventName}`, body: `${b.bookingNo}, ${datesText(b)}. ${b.declinedReason ?? b.cancelReason ?? ""}`.trim(), link: p ? `/training/${p.id}` : undefined, key: `hall-${b.status}:${b.id}` }]);
}

// ---- Decisions and changes ---------------------------------------------------------------------------

/** The split rule, the other way round: someone who recorded a payment on a booking can't decide on it. */
async function refuseIfRecordedPayment(tx: Tx, id: string, by: Actor, what: string) {
  if (!by.userId) return;
  const [p] = await tx.select({ id: venuePayments.id }).from(venuePayments).where(and(eq(venuePayments.bookingId, id), eq(venuePayments.recordedByUserId, by.userId))).limit(1);
  if (p) throw new UserFacingError(`You recorded a payment on this booking, so someone else has to ${what} it.`);
}

/** The longest note that may go with an approval (stage A7). */
export const APPROVAL_NOTE_MAX = 1000;

/**
 * Approve a request. The visitor gets the payment link (online payments on) or the bank details and
 * the amount (off), and has the set days to pay (not past the first day).
 *
 * The approver may write a note: it is OPTIONAL. If one is typed it is kept in the booking's History with their name and is NOT put in any email to the customer
 * (the emails are made from the booking, never from its History). Declining (a reason the visitor sees) and cancelling (a reason) still need their reason.
 *
 * A hall held without charge for one of the institute's own departments (a Skill Development programme, `internal`) is confirmed the same way: nobody is
 * emailed and nothing is to be paid, and it is never charged.
 */
export async function approveBooking(db: DB, id: string, by: Actor, now: Date, narration: string = "") {
  const note = (narration ?? "").trim().replace(/\s+/g, " ");
  if (note.length > APPROVAL_NOTE_MAX) throw new UserFacingError(`Please keep the note under ${APPROVAL_NOTE_MAX} letters.`);
  const noted = note ? `. Note: ${note}` : "";
  const rules = await venueRules(db);
  const b = await db.transaction(async (tx) => {
    const b = await lockBooking(tx, id);
    if (b.status !== "REQUESTED") throw new UserFacingError(`Only requests can be approved; this booking is ${BOOKING_STATUS[b.status as BookingStatus].label.toLowerCase()}.`);
    await refuseIfRecordedPayment(tx, id, by, "approve");
    if (b.internal) {
      // A free hold: nothing to pay and nobody emailed.
      if (b.blockedStart < todayInIndia(now)) throw new UserFacingError("The first booked day has already passed, so this request can't be approved. Decline it instead.");
      const [row] = await tx.update(venueBookings).set({ status: "CONFIRMED", pencilExpiresAt: null, decidedBy: by.name, decidedByUserId: by.userId, decidedAt: now, updatedAt: now }).where(eq(venueBookings.id, id)).returning();
      await markDays(tx, id, BOOKING_STATUS.CONFIRMED.day!);
      await addEvent(tx, id, "APPROVED", `Confirmed by ${by.name}; no charge${noted}`, by.name);
      await tellHolder(tx, row, "confirmed", by);
      return row;
    }
    const payByAt = approvalPayBy(now, rules.venueApprovalPayDays, b.blockedStart);
    if (!payByAt) throw new UserFacingError("The first booked day has already passed, so this request can't be approved. Decline it instead.");
    const [row] = await tx.update(venueBookings).set({ status: "APPROVED", payByAt, pencilExpiresAt: null, decidedBy: by.name, decidedByUserId: by.userId, decidedAt: now, updatedAt: now }).where(eq(venueBookings.id, id)).returning();
    await addEvent(tx, id, "APPROVED", `Approved by ${by.name}; to be paid by ${formatDate(payByAt)}${noted}`, by.name);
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
    await tellHolder(tx, row, "declined", by);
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
    await tellHolder(tx, row, "cancelled", by);
    return row;
  });
  await notifyBooking(db, b.id, "cancelled");
  return b;
}

/** After the event: mark it completed (the dates stay booked in the record). */
export async function completeBooking(db: DB, id: string, by: Actor, now: Date) {
  return db.transaction(async (tx) => {
    const b = await lockBooking(tx, id);
    if (b.status !== "CONFIRMED" && b.status !== "ADVANCE_PAID") throw new UserFacingError("Only a booked hall can be marked completed.");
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
