/** Venues: what the calendar, the halls page and Settings > Venues show. */
import "server-only";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { holidays, settings, venueBookings, venueHalls, venueRefunds } from "@/db/schema";
import { hallLinks } from "@/db/venue-links";
import { venueDaysBetween } from "@/db/venue-writer";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { todayInIndia } from "@/lib/tickets";
import { ACTIVE, type BookingStatus } from "@/lib/venues/booking-rules";
import { hallPhoto } from "@/lib/venues/hall-photos";
import { holidayKind, type HolidayKind } from "@/lib/venues/holidays";
import { isTimelineView, paymentStatusOf, type PayFilter, type TimelineView, windowDays } from "@/lib/venues/home-rules";
import { fromPrice, isDate, monthGrid, priceForDate, type DayStatus } from "@/lib/venues/rules";
import { venueTemplates } from "@/lib/venues/emails";

const hallOut = (h: typeof venueHalls.$inferSelect) => ({
  id: h.id,
  slug: h.slug,
  name: h.name,
  capacity: h.capacity,
  hallType: h.hallType,
  pricingMode: h.pricingMode,
  dayPricePaise: h.dayPricePaise,
  exhibitionDayPricePaise: h.exhibitionDayPricePaise,
  setupDayPricePaise: h.setupDayPricePaise,
  hourlyTiers: h.hourlyTiers,
  openFrom: h.openFrom,
  openTo: h.openTo,
  showOnWebsite: h.showOnWebsite,
  isActive: h.isActive,
  rateNote: h.rateNote,
  /** The photo to show: an upload, else the website's photo for this hall. */
  photo: hallPhoto(h.slug, h.imageUrl),
  /** A photo was uploaded here (so it can be removed); otherwise the website's photo, if any, is shown. */
  hasUpload: !!h.imageUrl,
});
export type CalendarHall = ReturnType<typeof hallOut>;

export interface CalendarCell {
  status: DayStatus;
  reason: string | null;
  /** Lowest price that day (paise), and whether that date has its own price. */
  fromPaise: number | null;
  overridden: boolean;
  dayPaise: number | null;
  tiers: { hours: number; pricePaise: number }[];
  priceNote: string | null;
  updatedBy: string | null;
  /** The booking holding this date, if any (on this hall, or on the hall named in `via`). */
  booking: { id: string; bookingNo: string; companyName: string; status: string } | null;
  /** Taken through a hall sharing the floor (e.g. "Exhibition Centre" for Hall A): changed from that hall. */
  via: string | null;
}

/** A booking on the calendar: one bar on its hall's row (and a lighter one on each hall sharing its floor). */
export interface TimelineBar {
  id: string;
  bookingNo: string;
  status: BookingStatus;
  /** The row's hall ("through" a linked hall: the booking's own hall's name). */
  via: string | null;
  companyName: string;
  eventName: string;
  eventStart: string;
  eventEnd: string;
  /** With an exhibition hall's set-up and dismantling days. */
  blockedStart: string;
  blockedEnd: string;
  startTime: string | null;
  endTime: string | null;
  schedule: { date: string; from: string; to: string }[] | null;
  totalPaise: number;
  paidPaise: number;
  payStatus: PayFilter;
}
export interface TimelineHoliday {
  date: string;
  name: string;
  kind: HolidayKind;
}

export interface TimelineOptions {
  hall?: string | null;
  view?: string | null;
  date?: string | null;
  /** Also load the whole month of `date` (in whole weeks) for the phone's month grid; what the view shows does not change. */
  grid?: boolean;
}

/**
 * The Venues calendar: one row per hall (or the hall chosen as the location), one column per date, like the machine
 * timeline in Planning. Only active halls are shown.
 */
export async function getVenueTimeline(opts: TimelineOptions) {
  await connection();
  const me = await need(["venues.view"]);
  const today = todayInIndia();
  const date = isDate(opts.date) ? opts.date : today;
  const view: TimelineView = isTimelineView(opts.view) ? opts.view : "week";
  const days = windowDays(view, date);
  // What is loaded: the dates the view shows, and with `grid` the month's whole weeks too.
  const gridDays = opts.grid ? monthGrid(date).days : [];
  const loaded = opts.grid ? [...new Set([...days, ...gridDays])].sort() : days;
  const first = loaded[0];
  const last = loaded[loaded.length - 1];
  const all = (await db.select().from(venueHalls).orderBy(asc(venueHalls.sortOrder), asc(venueHalls.name))).filter((h) => h.isActive);
  const one = opts.hall && opts.hall !== "all" ? all.find((h) => h.slug === opts.hall) : undefined;
  const halls = one ? [one] : all;
  // Halls sharing the floor (Hall A, Hall B, Hall A + B): their taken dates show on each other.
  const links = await hallLinks(db);
  const shownIds = [...new Set(halls.flatMap((h) => [h.id, ...(links.get(h.id) ?? [])]))];
  const nameOf = new Map(all.map((h) => [h.id, h.name]));
  const [rows, bookingRows, holidayRows] = await Promise.all([
    halls.length ? venueDaysBetween(db, first, last, shownIds) : Promise.resolve([]),
    halls.length
      ? db
          .select({ b: venueBookings })
          .from(venueBookings)
          .where(and(inArray(venueBookings.hallId, shownIds), inArray(venueBookings.status, [...ACTIVE, "COMPLETED"]), lte(venueBookings.blockedStart, last), gte(venueBookings.blockedEnd, first)))
          .orderBy(asc(venueBookings.blockedStart), asc(venueBookings.bookingNo))
      : Promise.resolve([]),
    db.select().from(holidays).where(and(gte(holidays.date, first), lte(holidays.date, last))).orderBy(asc(holidays.date)),
  ]);

  const refundOpen = new Set<string>();
  if (bookingRows.length) {
    const ids = bookingRows.map((r) => r.b.id);
    const open = await db
      .selectDistinct({ id: venueRefunds.bookingId })
      .from(venueRefunds)
      .where(and(inArray(venueRefunds.bookingId, ids), inArray(venueRefunds.status, ["PENDING", "SENDING", "FAILED"])));
    for (const r of open) refundOpen.add(r.id);
  }

  const byKey = new Map(rows.map((r) => [`${r.hallId}|${r.date}`, r]));
  const bookingIds = [...new Set(rows.map((r) => r.bookingId).filter((x): x is string => !!x))];
  const dayBookings = bookingIds.length ? await db.select({ id: venueBookings.id, bookingNo: venueBookings.bookingNo, companyName: venueBookings.companyName, status: venueBookings.status }).from(venueBookings).where(inArray(venueBookings.id, bookingIds)) : [];
  const bookingById = new Map(dayBookings.map((b) => [b.id, b]));
  const cells: Record<string, CalendarCell> = {};
  for (const h of halls) {
    for (const d of loaded) {
      const r = byKey.get(`${h.id}|${d}`);
      const p = priceForDate(h, r);
      const own = (r?.status ?? "OPEN") as DayStatus;
      const linked = own === "OPEN" ? (links.get(h.id) ?? []).map((id) => byKey.get(`${id}|${d}`)).find((x) => x && x.status !== "OPEN") : undefined;
      if (linked) {
        cells[`${h.id}|${d}`] = {
          status: linked.status as DayStatus,
          reason: `Through ${nameOf.get(linked.hallId) ?? "a linked hall"}`,
          fromPaise: fromPrice(h, r),
          overridden: p.overridden,
          dayPaise: p.dayPaise,
          tiers: p.tiers,
          priceNote: r?.priceNote ?? null,
          updatedBy: linked.updatedBy ?? null,
          booking: linked.bookingId ? (bookingById.get(linked.bookingId) ?? null) : null,
          via: nameOf.get(linked.hallId) ?? "a linked hall",
        };
        continue;
      }
      cells[`${h.id}|${d}`] = {
        status: own,
        reason: r?.reason ?? null,
        fromPaise: fromPrice(h, r),
        overridden: p.overridden,
        dayPaise: p.dayPaise,
        tiers: p.tiers,
        priceNote: r?.priceNote ?? null,
        updatedBy: r?.updatedBy ?? null,
        booking: r?.bookingId ? (bookingById.get(r.bookingId) ?? null) : null,
        via: null,
      };
    }
  }

  const bars: Record<string, TimelineBar[]> = {};
  for (const h of halls) {
    const mine = new Set([h.id, ...(links.get(h.id) ?? [])]);
    bars[h.id] = bookingRows
      .filter(({ b }) => mine.has(b.hallId))
      .map(({ b }) => ({
        id: b.id,
        bookingNo: b.bookingNo,
        status: b.status as BookingStatus,
        via: b.hallId === h.id ? null : (nameOf.get(b.hallId) ?? "a linked hall"),
        companyName: b.companyName,
        eventName: b.eventName,
        eventStart: b.eventStart,
        eventEnd: b.eventEnd,
        blockedStart: b.blockedStart,
        blockedEnd: b.blockedEnd,
        startTime: b.startTime,
        endTime: b.endTime,
        schedule: b.dailySchedule,
        totalPaise: b.totalPaise,
        paidPaise: b.amountPaidPaise,
        payStatus: paymentStatusOf({ totalPaise: b.totalPaise, paidPaise: b.amountPaidPaise, refundOpen: refundOpen.has(b.id) }),
      }));
  }

  return {
    canEdit: can(me, "venues.availability"),
    canBook: can(me, "venues.bookings"),
    today,
    /** Now, for what each hall is doing right now. */
    nowIso: new Date().toISOString(),
    date,
    view,
    days,
    hall: one ? hallOut(one) : null,
    halls: halls.map(hallOut),
    allHalls: all.map((h) => ({ slug: h.slug, name: h.name })),
    cells,
    bars,
    // The holidays of the dates the view shows (the month grid has its own list).
    holidays: holidayRows.filter((h) => h.date >= days[0] && h.date <= days[days.length - 1]).map((h): TimelineHoliday => ({ date: h.date, name: h.name, kind: holidayKind(h) })),
    /** The phone's month grid: the month, its whole weeks, and the holidays in them. Null unless asked for. */
    grid: opts.grid ? { month: `${date.slice(0, 8)}01`, days: gridDays, holidays: holidayRows.filter((h) => h.date >= gridDays[0] && h.date <= gridDays[gridDays.length - 1]).map((h): TimelineHoliday => ({ date: h.date, name: h.name, kind: holidayKind(h) })) } : null,
  };
}
export type VenueTimeline = Awaited<ReturnType<typeof getVenueTimeline>>;

/** Venues > Halls: every hall, active or not. */
export async function getVenueHalls() {
  await connection();
  const me = await need(["venues.view"]);
  const rows = await db.select().from(venueHalls).orderBy(asc(venueHalls.sortOrder), asc(venueHalls.name));
  return {
    canEdit: can(me, "venues.availability"),
    halls: rows.map((h) => ({ ...hallOut(h), area: h.area, description: h.description, layouts: h.layouts, amenities: h.amenities, openFrom: h.openFrom, openTo: h.openTo, gstPct: Number(h.gstPct), securityDepositPaise: h.securityDepositPaise, pencilAllowed: h.pencilAllowed, partOfHallId: h.partOfHallId, sortOrder: h.sortOrder })),
  };
}
export type VenueHalls = Awaited<ReturnType<typeof getVenueHalls>>;
export type VenueHallRow = VenueHalls["halls"][number];

/** "test mode" unless live Razorpay keys are set (keys live in env vars, never in Settings). */
export function onlinePaymentsMode(): "not set up" | "test mode" | "live" {
  const key = process.env.RAZORPAY_KEY_ID?.trim();
  if (!key || !process.env.RAZORPAY_KEY_SECRET?.trim()) return "not set up";
  return key.startsWith("rzp_live_") ? "live" : "test mode";
}

/** Settings > Venues. */
export async function getVenueSettings() {
  await connection();
  const me = await need(["venues.view"]);
  const [s] = await db.select().from(settings).where(eq(settings.id, 1));
  return {
    canEdit: can(me, "venues.settings"),
    payments: onlinePaymentsMode(),
    /** Settings > Website: online payments switched on for the website. */
    onlinePaymentsOn: s.venueOnlinePayments,
    emails: { team: s.venueTeamEmail ?? "", templates: venueTemplates(s.venueEmails) },
    rules: {
      venuePaymentMode: s.venuePaymentMode as "AT_BOOKING" | "AFTER_APPROVAL",
      venuePencilHoldHours: s.venuePencilHoldHours,
      venuePencilRemindHours: s.venuePencilRemindHours,
      venueCheckoutHoldMinutes: s.venueCheckoutHoldMinutes,
      venueDepositMinPct: s.venueDepositMinPct,
      venueBalanceDueDays: s.venueBalanceDueDays,
      venueApprovalPayDays: s.venueApprovalPayDays,
      venueSecurityRefundDays: s.venueSecurityRefundDays,
      venueEventReminderDays: s.venueEventReminderDays,
      venueRefundSlabs: s.venueRefundSlabs,
      venueTerms: s.venueTerms,
      venueBookingPrefix: s.venueBookingPrefix,
    },
  };
}
export type VenueSettings = Awaited<ReturnType<typeof getVenueSettings>>;

/**
 * Settings > Website, "Hall booking payments": the online payments switch, the request hold and the
 * bank details. Anyone who sees Settings > Website sees it; people who may change the booking rules
 * (venues.settings) can change it.
 */
export async function getVenuePaymentSettings() {
  await connection();
  const me = await need(["crm.routing.view"]);
  const [s] = await db.select().from(settings).where(eq(settings.id, 1));
  return {
    canEdit: can(me, "venues.settings"),
    razorpay: onlinePaymentsMode(),
    paymentMode: s.venuePaymentMode as "AT_BOOKING" | "AFTER_APPROVAL",
    approvalPayDays: s.venueApprovalPayDays,
    values: {
      venueOnlinePayments: s.venueOnlinePayments,
      venueRequestHoldDays: s.venueRequestHoldDays,
      venueBankAccountName: s.venueBankAccountName ?? "",
      venueBankName: s.venueBankName ?? "",
      venueBankBranch: s.venueBankBranch ?? "",
      venueBankAccountNo: s.venueBankAccountNo ?? "",
      venueBankIfsc: s.venueBankIfsc ?? "",
      venueUpiId: s.venueUpiId ?? "",
    },
  };
}
export type VenuePaymentSettings = Awaited<ReturnType<typeof getVenuePaymentSettings>>;
