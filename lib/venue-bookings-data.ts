/** Venue bookings: the board, the list, a booking's detail and the staff booking form. */
import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import type { DB } from "@/db/client";
import { emailLog, holidays, settings, venueBookingEvents, venueBookings, venueHalls, venuePayments, venueRefunds } from "@/db/schema";
import { cancelPreview } from "@/db/venue-booking-writer";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { need } from "@/lib/auth/guard";
import { todayInIndia } from "@/lib/tickets";
import { ACTIVE, BOOKING_SHOWS, BOOKING_STATUSES, depositLimits, RATE_KIND_LABEL, type BookingStatus, type RateKind } from "@/lib/venues/booking-rules";
import { HOLIDAY_KIND, holidayKind } from "@/lib/venues/holidays";
import { isPayFilter, isRecordTab, paymentStatusOf, REGISTERED_STATUSES, type PayFilter } from "@/lib/venues/home-rules";
import { manageLink } from "@/lib/venues/notify";
import { gateway, GATEWAY_LABEL } from "@/lib/venues/razorpay";
import { addDaysTo, isDate } from "@/lib/venues/rules";

export interface BookingFilters {
  hall?: string | null;
  status?: string | null;
  q?: string | null;
  from?: string | null;
  to?: string | null;
  /** From the home cards: holds or payment windows ending today, or bookings with money still to collect. */
  show?: string | null;
  /** Payment status (lib/venues/home-rules.ts): unpaid, part, paid or refund. */
  pay?: string | null;
  /** Booking date (the day the booking was made) from and to. */
  bkFrom?: string | null;
  bkTo?: string | null;
  /** "registration": only registered bookings (advance or full payment in, or completed). Anything else: every booking. */
  tab?: string | null;
  /** "booked": newest booking first. Default: by event date. */
  order?: string | null;
}

type Show = keyof typeof BOOKING_SHOWS;

/** End of today, India time. */
const endOfToday = (today: string) => new Date(`${addDaysTo(today, 1)}T00:00:00+05:30`);

function showWhere(show: Show, today: string): SQL {
  if (show === "ending-today") {
    const end = endOfToday(today);
    return or(
      and(inArray(venueBookings.status, ["PENCIL", "REQUESTED"]), lte(venueBookings.pencilExpiresAt, end)),
      and(eq(venueBookings.status, "PAYING"), lte(venueBookings.holdExpiresAt, end)),
      and(inArray(venueBookings.status, ["APPROVED", "ADVANCE_PAID"]), lte(venueBookings.payByAt, end)),
    )!;
  }
  return and(inArray(venueBookings.status, ["PENCIL", "APPROVED", "ADVANCE_PAID", "CONFIRMED"]), sql`${venueBookings.amountPaidPaise} < ${venueBookings.totalPaise}`)!;
}

/** The home page's Venues cards (each opens the board with the matching filter). */
export async function getVenueHomeStats() {
  await connection();
  await need(["venues.view"]);
  const today = todayInIndia();
  const weekEnd = addDaysTo(today, 6);
  const count = (w: SQL) => db.select({ n: sql<number>`count(*)::int` }).from(venueBookings).where(w).then((r) => r[0].n);
  const [endingToday, awaitingApproval, toCollect, thisWeek] = await Promise.all([
    count(showWhere("ending-today", today)),
    count(eq(venueBookings.status, "REQUESTED")),
    count(showWhere("to-collect", today)),
    count(and(inArray(venueBookings.status, ACTIVE), lte(venueBookings.eventStart, weekEnd), gte(venueBookings.eventEnd, today))!),
  ]);
  return { today, weekEnd, endingToday, awaitingApproval, toCollect, thisWeek };
}

/** When a booking's hold or payment window ends, if it has one. */
const holdOf = (b: { status: string; pencilExpiresAt: Date | null; payByAt: Date | null; holdExpiresAt: Date | null }) =>
  b.status === "PENCIL" || b.status === "REQUESTED" ? b.pencilExpiresAt : b.status === "PAYING" ? b.holdExpiresAt : b.status === "APPROVED" || b.status === "ADVANCE_PAID" ? b.payByAt : null;

/** Start of a day, India time. */
const startOfDay = (d: string) => new Date(`${d}T00:00:00+05:30`);

type HallRef = { id: string; slug: string };

/**
 * The conditions a set of filters puts on bookings, shared by the Bookings board, the Venues home page's records
 * and its calendar. `narrowed` is false when nothing was chosen (the lists then show open bookings and recent ones).
 */
export function bookingConditions(f: BookingFilters, halls: HallRef[], today: string) {
  const where: SQL[] = [];
  const hall = f.hall ? halls.find((h) => h.slug === f.hall) : null;
  if (hall) where.push(eq(venueBookings.hallId, hall.id));
  const status = f.status && (BOOKING_STATUSES as readonly string[]).includes(f.status) ? (f.status as BookingStatus) : f.status === "open" ? "open" : null;
  if (status === "open") where.push(inArray(venueBookings.status, ACTIVE));
  else if (status) where.push(eq(venueBookings.status, status));
  const tab = isRecordTab(f.tab) && f.tab === "registration" ? "registration" : "";
  if (tab) where.push(inArray(venueBookings.status, REGISTERED_STATUSES));
  const from = isDate(f.from) ? f.from : null;
  const to = isDate(f.to) ? f.to : null;
  if (from) where.push(gte(venueBookings.eventEnd, from));
  if (to) where.push(lte(venueBookings.eventStart, to));
  const bkFrom = isDate(f.bkFrom) ? f.bkFrom : null;
  const bkTo = isDate(f.bkTo) ? f.bkTo : null;
  if (bkFrom) where.push(gte(venueBookings.createdAt, startOfDay(bkFrom)));
  if (bkTo) where.push(lt(venueBookings.createdAt, startOfDay(addDaysTo(bkTo, 1))));
  const pay: PayFilter | null = isPayFilter(f.pay) ? f.pay : null;
  // Each filter lists exactly the rows whose payment badge says so (paymentStatusOf): an open refund takes a booking out of the other three.
  if (pay === "unpaid") where.push(sql`${venueBookings.amountPaidPaise} <= 0 and not ${refundOpenSql}`);
  else if (pay === "part") where.push(sql`${venueBookings.amountPaidPaise} > 0 and ${venueBookings.amountPaidPaise} < ${venueBookings.totalPaise} and not ${refundOpenSql}`);
  else if (pay === "paid") where.push(sql`${venueBookings.amountPaidPaise} > 0 and ${venueBookings.amountPaidPaise} >= ${venueBookings.totalPaise} and not ${refundOpenSql}`);
  else if (pay === "refund") where.push(refundOpenSql);
  const q = f.q?.trim().slice(0, 80);
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    where.push(or(ilike(venueBookings.bookingNo, like), ilike(venueBookings.companyName, like), ilike(venueBookings.contactName, like), ilike(venueBookings.email, like), ilike(venueBookings.phone, like), ilike(venueBookings.eventName, like))!);
  }
  const show = f.show && f.show in BOOKING_SHOWS ? (f.show as Show) : null;
  if (show) where.push(showWhere(show, today));
  const narrowed = !!(status || tab || from || to || bkFrom || bkTo || pay || q || show);
  return { where, narrowed, filters: { hall: hall?.slug ?? "", status: status ?? "", q: q ?? "", from: from ?? "", to: to ?? "", show: show ?? "", pay: pay ?? "", bkFrom: bkFrom ?? "", bkTo: bkTo ?? "", tab } };
}

/** A refund is still to be paid back for the booking (to hand, being sent, or failed). */
const refundOpenSql = sql`exists (select 1 from venue_refunds r where r.booking_id = ${venueBookings.id} and r.status in ('PENDING', 'SENDING', 'FAILED'))`;

/**
 * Bookings for the board and the list. Without a status or date filter: every open booking, plus
 * bookings closed or completed in the last 60 days (older ones are found by searching or by dates).
 */
export async function getVenueBookings(f: BookingFilters) {
  await connection();
  const me = await need(["venues.view"]);
  const today = todayInIndia();
  const halls = await db.select({ id: venueHalls.id, slug: venueHalls.slug, name: venueHalls.name, isActive: venueHalls.isActive }).from(venueHalls).orderBy(asc(venueHalls.sortOrder), asc(venueHalls.name));
  const { where, narrowed, filters } = bookingConditions(f, halls, today);
  if (!narrowed) {
    const since = new Date(Date.now() - 60 * 86400_000);
    where.push(or(inArray(venueBookings.status, ACTIVE), gte(venueBookings.updatedAt, since), gte(venueBookings.eventEnd, addDaysTo(today, -60)))!);
  }
  const rows = await db
    .select({ b: venueBookings, hallName: venueHalls.name, hallSlug: venueHalls.slug, refundOpen: sql<boolean>`${refundOpenSql}` })
    .from(venueBookings)
    .innerJoin(venueHalls, eq(venueHalls.id, venueBookings.hallId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(...(f.order === "booked" ? [desc(venueBookings.createdAt), desc(venueBookings.bookingNo)] : [asc(venueBookings.eventStart), asc(venueBookings.bookingNo)]))
    .limit(500);
  return {
    today,
    canBook: can(me, "venues.bookings"),
    halls: halls.map((h) => ({ slug: h.slug, name: h.name, isActive: h.isActive })),
    filters,
    bookings: rows.map(({ b, hallName, hallSlug, refundOpen }) => ({
      id: b.id,
      bookingNo: b.bookingNo,
      status: b.status as BookingStatus,
      hallName,
      hallSlug,
      eventStart: b.eventStart,
      eventEnd: b.eventEnd,
      eventName: b.eventName,
      companyName: b.companyName,
      contactName: b.contactName,
      phone: b.phone,
      email: b.email,
      source: b.source,
      totalPaise: b.totalPaise,
      paidPaise: b.amountPaidPaise,
      payStatus: paymentStatusOf({ totalPaise: b.totalPaise, paidPaise: b.amountPaidPaise, refundOpen }),
      holdUntil: holdOf(b)?.toISOString() ?? null,
      createdAt: b.createdAt.toISOString(),
    })),
  };
}
export type VenueBookings = Awaited<ReturnType<typeof getVenueBookings>>;
export type BookingRow = VenueBookings["bookings"][number];

/** Everything the booking panel shows, with what this person may do on it. */
export async function bookingDetail(dbx: DB, id: string, me: CurrentUser) {
  const [row] = await dbx.select({ b: venueBookings, hall: venueHalls }).from(venueBookings).innerJoin(venueHalls, eq(venueHalls.id, venueBookings.hallId)).where(eq(venueBookings.id, id));
  if (!row) return null;
  const { b, hall } = row;
  const [payments, refunds, events, emails, [s]] = await Promise.all([
    dbx.select().from(venuePayments).where(eq(venuePayments.bookingId, id)).orderBy(asc(venuePayments.createdAt)),
    dbx.select().from(venueRefunds).where(eq(venueRefunds.bookingId, id)).orderBy(asc(venueRefunds.createdAt)),
    dbx.select().from(venueBookingEvents).where(eq(venueBookingEvents.bookingId, id)).orderBy(desc(venueBookingEvents.id)).limit(200),
    dbx.select({ id: emailLog.id, kind: emailLog.kind, to: emailLog.toAddress, subject: emailLog.subject, status: emailLog.status, detail: emailLog.detail, at: emailLog.createdAt }).from(emailLog).where(eq(emailLog.bookingId, id)).orderBy(desc(emailLog.id)).limit(100),
    dbx.select({ minPct: settings.venueDepositMinPct, mode: settings.venuePaymentMode, online: settings.venueOnlinePayments }).from(settings).where(eq(settings.id, 1)),
  ]);
  const status = b.status as BookingStatus;
  const now = new Date();
  const today = todayInIndia(now);
  const recordedByMe = payments.some((p) => p.recordedByUserId && p.recordedByUserId === me.id);
  const decidedByMe = !!b.decidedByUserId && b.decidedByUserId === me.id;
  const open = (ACTIVE as string[]).includes(status);
  const due = Math.max(b.totalPaise - b.amountPaidPaise, 0);
  const mayBook = can(me, "venues.bookings");
  const mayDecide = can(me, "venues.bookings.approve");
  const mayRecord = can(me, "venues.payments.record");
  const preview = open && status !== "PAYING" ? await cancelPreview(dbx, id, now) : null;
  // Stage A7: the holidays that fall on the days the booking holds, so whoever approves it is warned (a warning only: nothing is blocked).
  const holidayRows = status === "REQUESTED" ? await dbx.select({ date: holidays.date, name: holidays.name, kind: holidays.kind }).from(holidays).where(and(gte(holidays.date, b.blockedStart), lte(holidays.date, b.blockedEnd))).orderBy(asc(holidays.date)) : [];
  const gw = gateway();
  return {
    booking: {
      id: b.id,
      bookingNo: b.bookingNo,
      code: b.code,
      status,
      source: b.source,
      paymentChoice: b.paymentChoice,
      hall: { id: hall.id, name: hall.name, slug: hall.slug, hallType: hall.hallType, pricingMode: hall.pricingMode },
      eventStart: b.eventStart,
      eventEnd: b.eventEnd,
      blockedStart: b.blockedStart,
      blockedEnd: b.blockedEnd,
      rateKind: b.rateKind as RateKind,
      /** A hall held without charge for one of the institute's own departments: confirmed with one press, no note, nothing to pay. */
      internal: b.internal,
      /** Only an exhibition rate is named; the standard rate is simply the hall's rate. */
      rateLabel: b.rateKind === "EXHIBITION" ? RATE_KIND_LABEL.EXHIBITION : null,
      holidays: holidayRows.map((h) => ({ date: h.date, name: h.name, kind: HOLIDAY_KIND[holidayKind(h)].label })),
      tierHours: b.tierHours,
      startTime: b.startTime,
      endTime: b.endTime,
      mealIncluded: b.mealIncluded,
      eventName: b.eventName,
      eventDescription: b.eventDescription,
      expoType: b.expoType,
      layout: b.layout,
      guests: b.guests,
      needs: b.needs,
      dailySchedule: b.dailySchedule,
      customerId: b.customerId,
      companyName: b.companyName,
      gstin: b.gstin,
      companyAddress: [b.companyAddress, b.companyState, b.pincode].filter(Boolean).join(", ") || null,
      contactName: b.contactName,
      email: b.email,
      phone: b.phone,
      priceLines: b.priceLines,
      subtotalPaise: b.subtotalPaise,
      gstPct: Number(b.gstPct),
      gstPaise: b.gstPaise,
      securityDepositPaise: b.securityDepositPaise,
      totalPaise: b.totalPaise,
      paidPaise: b.amountPaidPaise,
      duePaise: due,
      refundDuePaise: b.refundDuePaise,
      holdUntil: holdOf(b)?.toISOString() ?? null,
      payByAt: b.payByAt?.toISOString() ?? null,
      decidedBy: b.decidedBy,
      decidedAt: b.decidedAt?.toISOString() ?? null,
      declinedReason: b.declinedReason,
      cancelReason: b.cancelReason,
      cancelledAt: b.cancelledAt?.toISOString() ?? null,
      completedAt: b.completedAt?.toISOString() ?? null,
      securityRefundedAt: b.securityRefundedAt?.toISOString() ?? null,
      notes: b.notes,
      createdBy: b.createdBy,
      createdAt: b.createdAt.toISOString(),
      manageLink: manageLink(b.code),
    },
    payments: payments.map((p) => ({ id: p.id, purpose: p.purpose, method: p.method, status: p.status, amountPaise: p.amountPaise, orderId: p.razorpayOrderId, paymentId: p.razorpayPaymentId, reference: p.reference, note: p.note, paidAt: p.paidAt?.toISOString() ?? null, recordedBy: p.recordedBy, createdAt: p.createdAt.toISOString() })),
    refunds: refunds.map((r) => ({ id: r.id, amountPaise: r.amountPaise, reason: r.reason, note: r.note, method: r.method, status: r.status, refundId: r.razorpayRefundId, reference: r.reference, createdBy: r.createdBy, createdAt: r.createdAt.toISOString(), doneAt: r.doneAt?.toISOString() ?? null })),
    events: events.map((e) => ({ id: e.id, type: e.type, message: e.message, by: e.by, at: e.createdAt.toISOString() })),
    emails: emails.map((e) => ({ ...e, at: e.at.toISOString() })),
    cancel: preview,
    deposit: depositLimits(b.totalPaise, s.minPct),
    gateway: GATEWAY_LABEL[gw.mode],
    approvalMode: s.mode === "AFTER_APPROVAL" || !s.online,
    /** Settings > Website: off means visitors pay by bank transfer, UPI or cheque and staff record it. */
    onlinePayments: s.online,
    can: {
      approve: mayDecide && (status === "REQUESTED" || (status === "APPROVED" && b.amountPaidPaise === 0)) && !recordedByMe,
      decideBlocked: mayDecide && status === "REQUESTED" && recordedByMe,
      extend: mayBook && (status === "PENCIL" || status === "APPROVED" || (status === "REQUESTED" && !!b.pencilExpiresAt)) && today < b.blockedStart,
      cancel: mayBook && open && status !== "PAYING",
      complete: mayBook && (status === "CONFIRMED" || status === "ADVANCE_PAID") && b.eventEnd <= today,
      paymentLink: mayBook && ["PENCIL", "APPROVED", "ADVANCE_PAID", "CONFIRMED"].includes(status) && due > 0,
      record: mayRecord && !decidedByMe && due > 0 && (open || status === "COMPLETED") && status !== "REQUESTED" && status !== "PAYING",
      recordBlocked: mayRecord && decidedByMe && due > 0,
      refunds: mayRecord,
      security: mayRecord && b.securityDepositPaise > 0 && !b.securityRefundedAt && b.eventEnd <= today && (status === "COMPLETED" || status === "CONFIRMED") && b.amountPaidPaise > 0,
      documents: status === "CONFIRMED" || status === "ADVANCE_PAID" || status === "COMPLETED",
      /** The meal app (Meals in the menu) can be opened from a booking that includes a meal. */
      meals: can(me, "meals.open"),
    },
  };
}
export type BookingDetail = NonNullable<Awaited<ReturnType<typeof bookingDetail>>>;

export type BookingFormHall = { id: string; slug: string; name: string; hallType: string; pricingMode: string; hourlyTiers: { hours: number; pricePaise: number }[]; openFrom: string; openTo: string; layouts: string[]; capacity: number | null; dayPricePaise: number | null; /** Stage A7: the hall has a second (exhibition) day rate. */ exhibitionDayPricePaise: number | null };

/** For the calendar: the booking on each held date, so a click opens it. */
export async function bookingsOnDays(hallIds: string[], from: string, to: string) {
  if (!hallIds.length) return [];
  return db
    .select({ id: venueBookings.id, bookingNo: venueBookings.bookingNo, status: venueBookings.status, companyName: venueBookings.companyName, eventName: venueBookings.eventName })
    .from(venueBookings)
    .where(and(inArray(venueBookings.hallId, hallIds), inArray(venueBookings.status, [...ACTIVE, "COMPLETED"]), lte(venueBookings.blockedStart, to), gte(venueBookings.blockedEnd, from)));
}
