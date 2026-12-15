/** Venues: what the calendar, the halls page and Settings > Venues show. */
import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { settings, venueBookings, venueHalls } from "@/db/schema";
import { hallLinks } from "@/db/venue-links";
import { venueDaysBetween } from "@/db/venue-writer";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { todayInIndia } from "@/lib/tickets";
import { fromPrice, isDate, monthGrid, priceForDate, weekOf, type DayStatus } from "@/lib/venues/rules";
import { venueTemplates } from "@/lib/venues/emails";

export type CalendarView = "month" | "week";

const hallOut = (h: typeof venueHalls.$inferSelect) => ({
  id: h.id,
  slug: h.slug,
  name: h.name,
  capacity: h.capacity,
  hallType: h.hallType,
  pricingMode: h.pricingMode,
  dayPricePaise: h.dayPricePaise,
  setupDayPricePaise: h.setupDayPricePaise,
  hourlyTiers: h.hourlyTiers,
  showOnWebsite: h.showOnWebsite,
  isActive: h.isActive,
  rateNote: h.rateNote,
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

/**
 * The Venues calendar. One hall: a month (whole weeks) or a week. All halls: a week, one row per hall.
 * Only active halls are shown.
 */
export async function getVenueCalendar(opts: { hall?: string | null; view?: string | null; date?: string | null }) {
  await connection();
  const me = await need(["venues.view"]);
  const today = todayInIndia();
  const date = isDate(opts.date) ? opts.date : today;
  const all = (await db.select().from(venueHalls).orderBy(asc(venueHalls.sortOrder), asc(venueHalls.name))).filter((h) => h.isActive);
  const one = opts.hall && opts.hall !== "all" ? all.find((h) => h.slug === opts.hall) : undefined;
  const view: CalendarView = one && opts.view !== "week" ? "month" : "week";
  const grid = view === "month" ? monthGrid(date) : null;
  const days = grid ? grid.days : weekOf(date);
  const halls = one ? [one] : all;
  // Halls sharing the floor (Hall A, Hall B, Hall A + B): their taken dates show on each other.
  const links = await hallLinks(db);
  const shownIds = [...new Set(halls.flatMap((h) => [h.id, ...(links.get(h.id) ?? [])]))];
  const nameOf = new Map(all.map((h) => [h.id, h.name]));
  const rows = halls.length ? await venueDaysBetween(db, days[0], days[days.length - 1], shownIds) : [];
  const byKey = new Map(rows.map((r) => [`${r.hallId}|${r.date}`, r]));
  const bookingIds = [...new Set(rows.map((r) => r.bookingId).filter((x): x is string => !!x))];
  const bookings = bookingIds.length ? await db.select({ id: venueBookings.id, bookingNo: venueBookings.bookingNo, companyName: venueBookings.companyName, status: venueBookings.status }).from(venueBookings).where(inArray(venueBookings.id, bookingIds)) : [];
  const bookingById = new Map(bookings.map((b) => [b.id, b]));
  const cells: Record<string, CalendarCell> = {};
  for (const h of halls) {
    for (const d of days) {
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
  return {
    canEdit: can(me, "venues.availability"),
    canBook: can(me, "venues.bookings"),
    today,
    date,
    view,
    hall: one ? hallOut(one) : null,
    halls: halls.map(hallOut),
    allHalls: all.map((h) => ({ slug: h.slug, name: h.name })),
    days,
    month: grid ? { first: grid.first, last: grid.last } : null,
    cells,
  };
}
export type VenueCalendar = Awaited<ReturnType<typeof getVenueCalendar>>;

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
