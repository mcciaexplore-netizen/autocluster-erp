/**
 * Venue bookings: statuses, prices and the plain rules (no database). Money in paise; dates are
 * India dates. Mirrors the website's booking code (pencil, deposit, full payment, takeover) and adds
 * the prompt's approval mode, staff bookings, cancellation and completion.
 */
import { z } from "zod";
import type { VenuePriceLine, VenueTier } from "@/db/schema";
import { addDaysTo, isDate, priceForDate, type DayOverride, type DayStatus, type HallPricing } from "./rules";
import { fromMin, tierFor, toMin } from "./slots";

export const BOOKING_STATUSES = ["PAYING", "PENCIL", "REQUESTED", "APPROVED", "ADVANCE_PAID", "CONFIRMED", "COMPLETED", "DECLINED", "CANCELLED", "EXPIRED", "RELEASED", "FAILED"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const BOOKING_STATUS: Record<BookingStatus, { label: string; help: string; cls: string; day: DayStatus | null }> = {
  PAYING: { label: "Paying now", help: "The visitor is paying online; dates held for a few minutes", cls: "bg-sky-100 text-sky-900 border-sky-200 dark:bg-sky-950 dark:text-sky-100 dark:border-sky-800", day: "HELD" },
  PENCIL: { label: "Pencil", help: "Held for a while, not confirmed yet", cls: "bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:border-amber-800", day: "PENCILLED" },
  REQUESTED: { label: "Requested", help: "Waiting for approval", cls: "bg-orange-100 text-orange-900 border-orange-200 dark:bg-orange-950 dark:text-orange-100 dark:border-orange-800", day: "PENCILLED" },
  APPROVED: { label: "Approved, awaiting payment", help: "Approved; the payment link has gone out", cls: "bg-yellow-100 text-yellow-900 border-yellow-200 dark:bg-yellow-950 dark:text-yellow-100 dark:border-yellow-800", day: "PENCILLED" },
  ADVANCE_PAID: { label: "Advance paid", help: "Dates booked; balance still due", cls: "bg-teal-100 text-teal-900 border-teal-200 dark:bg-teal-950 dark:text-teal-100 dark:border-teal-800", day: "BOOKED" },
  CONFIRMED: { label: "Booked", help: "The hall is booked; payments are recorded on the booking", cls: "bg-emerald-100 text-emerald-900 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-100 dark:border-emerald-800", day: "BOOKED" },
  COMPLETED: { label: "Completed", help: "The event is over", cls: "bg-zinc-100 text-zinc-800 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-100 dark:border-zinc-700", day: "BOOKED" },
  DECLINED: { label: "Declined", help: "Request turned down, with a reason", cls: "bg-rose-50 text-rose-900 border-rose-200 dark:bg-rose-950 dark:text-rose-100 dark:border-rose-800", day: null },
  CANCELLED: { label: "Cancelled", help: "Cancelled; refund as per policy", cls: "bg-rose-50 text-rose-900 border-rose-200 dark:bg-rose-950 dark:text-rose-100 dark:border-rose-800", day: null },
  EXPIRED: { label: "Expired", help: "The hold lapsed unpaid", cls: "bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700", day: null },
  RELEASED: { label: "Released", help: "Taken over by someone else's full payment; refunded", cls: "bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700", day: null },
  FAILED: { label: "Payment failed", help: "Payment didn't go through, or the dates were gone by then", cls: "bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700", day: null },
};

/** Bookings that still hold their dates. */
/** The board's extra filters, opened from the home page's Venues cards. */
export const BOOKING_SHOWS = { "ending-today": "Holds and payment windows ending today", "to-collect": "Money still to collect" } as const;

export const ACTIVE: BookingStatus[] = ["PAYING", "PENCIL", "REQUESTED", "APPROVED", "ADVANCE_PAID", "CONFIRMED"];
export const isActive = (s: string) => (ACTIVE as string[]).includes(s);
/**
 * An unpaid hold that another visitor can take over by paying in full online: a pencil, or a pay-later (pencil)
 * request still waiting for approval. A staff request, or anything approved or paid, can't be taken over.
 */
export const canBeTakenOver = (b: { status: string; paymentChoice: string }) => b.status === "PENCIL" || (b.status === "REQUESTED" && b.paymentChoice === "LATER");
/** Bookings a visitor still owes money on. */
export const AWAITING_PAYMENT: BookingStatus[] = ["PENCIL", "APPROVED", "ADVANCE_PAID", "CONFIRMED"];

/** The board's columns, in order. Closed bookings share the last one. */
export const BOARD_COLUMNS: { key: string; title: string; statuses: BookingStatus[] }[] = [
  { key: "requested", title: "Requested", statuses: ["REQUESTED"] },
  { key: "pencil", title: "Pencil", statuses: ["PENCIL", "PAYING"] },
  { key: "approved", title: "Approved, awaiting payment", statuses: ["APPROVED"] },
  { key: "advance", title: "Advance paid", statuses: ["ADVANCE_PAID"] },
  { key: "confirmed", title: "Booked", statuses: ["CONFIRMED"] },
  { key: "completed", title: "Completed", statuses: ["COMPLETED"] },
  { key: "closed", title: "Closed", statuses: ["DECLINED", "CANCELLED", "EXPIRED", "RELEASED", "FAILED"] },
];

// ---- Dates and prices -------------------------------------------------------------------------------

/** Which of a hall's two day rates a booking is charged (stage A7). A hall with no exhibition rate has the standard one only. */
export const RATE_KINDS = ["STANDARD", "EXHIBITION"] as const;
export type RateKind = (typeof RATE_KINDS)[number];
export const RATE_KIND_LABEL: Record<RateKind, string> = { STANDARD: "Standard rate", EXHIBITION: "Exhibition rate" };
export const isRateKind = (v: unknown): v is RateKind => typeof v === "string" && (RATE_KINDS as readonly string[]).includes(v);

export interface QuoteHall extends HallPricing {
  /** The exhibition day rate (paise); empty = the hall has one rate only. */
  exhibitionDayPricePaise?: number | null;
  name: string;
  gstPct: string | number;
  securityDepositPaise: number;
}

/** An exhibition hall also blocks one set-up day before and after the event. */
export function blockedRange(hallType: string, eventStart: string, eventEnd: string) {
  return hallType === "exhibition" ? { blockedStart: addDaysTo(eventStart, -1), blockedEnd: addDaysTo(eventEnd, 1) } : { blockedStart: eventStart, blockedEnd: eventEnd };
}

export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDaysTo(d, 1)) out.push(d);
  return out;
}

const longDate = (d: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

export class QuoteError extends Error {}

/**
 * A booking's price: each event day at that date's price (the event-day rate for an exhibition hall,
 * the day rate, or the chosen duration for an hourly hall), plus an exhibition hall's two set-up
 * days, GST (rounded to the rupee, as the website), and the hall's security deposit (no GST).
 *
 * `rateKind` EXHIBITION (stage A7) charges every event day at the hall's exhibition day rate instead. That rate is one flat rate: a date's own price set on the
 * calendar belongs to the standard rate and does not change it. The set-up and dismantling days of an exhibition-type hall are charged as before. A hall with
 * no exhibition rate refuses it, so nobody is charged a rate the hall does not have. STANDARD (the default) is exactly the price as it was before A7.
 */
export function quoteBooking(hall: QuoteHall, eventStart: string, eventEnd: string, tierHours: number | null, overrides: Map<string, DayOverride>, rateKind: RateKind = "STANDARD") {
  const lines: VenuePriceLine[] = [];
  const event = datesBetween(eventStart, eventEnd);
  const exhibitionRate = rateKind === "EXHIBITION";
  if (exhibitionRate && hall.pricingMode === "hourly") throw new QuoteError("The exhibition rate is only for halls priced by the day.");
  if (exhibitionRate && hall.exhibitionDayPricePaise == null) throw new QuoteError(`The ${hall.name} has no exhibition rate. Please choose the standard rate.`);
  for (const d of event) {
    if (exhibitionRate) {
      lines.push({ date: d, label: `${hall.hallType === "exhibition" ? "Event day" : "Day"} (exhibition rate), ${longDate(d)}`, paise: hall.exhibitionDayPricePaise as number });
      continue;
    }
    const p = priceForDate(hall, overrides.get(d));
    if (hall.pricingMode === "hourly") {
      const tier = p.tiers.find((t) => t.hours === tierHours);
      if (!tier) throw new QuoteError("Choose how many hours you need.");
      lines.push({ date: d, label: `${tier.hours} hours, ${longDate(d)}`, paise: tier.pricePaise });
    } else {
      if (p.dayPaise == null) throw new QuoteError("This hall has no price yet. Please call us to book it.");
      lines.push({ date: d, label: `${hall.hallType === "exhibition" ? "Event day" : "Day"}, ${longDate(d)}`, paise: p.dayPaise });
    }
  }
  if (hall.hallType === "exhibition") {
    if (hall.setupDayPricePaise == null) throw new QuoteError("This hall has no set-up day price yet. Please call us to book it.");
    const { blockedStart, blockedEnd } = blockedRange(hall.hallType, eventStart, eventEnd);
    lines.unshift({ date: blockedStart, label: `Set-up day, ${longDate(blockedStart)}`, paise: hall.setupDayPricePaise });
    lines.push({ date: blockedEnd, label: `Dismantling day, ${longDate(blockedEnd)}`, paise: hall.setupDayPricePaise });
  }
  const subtotalPaise = lines.reduce((s, l) => s + l.paise, 0);
  const gstPct = Number(hall.gstPct);
  // GST rounded to the rupee, as the website does.
  const gstPaise = Math.round((subtotalPaise * gstPct) / 100 / 100) * 100;
  const securityDepositPaise = hall.securityDepositPaise;
  return { lines, subtotalPaise, gstPct, gstPaise, securityDepositPaise, totalPaise: subtotalPaise + gstPaise + securityDepositPaise };
}

/** The smallest deposit (rounded up to the rupee) and the largest (the total less ₹1), as the website. */
export function depositLimits(totalPaise: number, minPct: number) {
  const min = Math.ceil((totalPaise * minPct) / 100 / 100) * 100;
  return { min: Math.min(min, totalPaise - 100), max: totalPaise - 100 };
}

/** When a pencil with a deposit must be paid in full: the balance-due days before its first blocked day (India midnight). */
export function balanceDueAt(blockedStart: string, balanceDueDays: number): Date {
  return new Date(`${addDaysTo(blockedStart, -balanceDueDays)}T00:00:00+05:30`);
}

/** Days from today to the first blocked day (for the refund slabs). */
export function daysBefore(blockedStart: string, today: string): number {
  return Math.round((Date.parse(`${blockedStart}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

// ---- What the website and staff send -------------------------------------------------------------------

const phone = z
  .string()
  .trim()
  .regex(/^(\+?91[\s-]?)?[0-9][0-9\s-]{7,14}$/, "Enter a phone number we can reach you on.");
const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "Enter a valid 15-character GSTIN.");

/** POST /hall-bookings (the website's pencilBookingSchema, plus layout, guests and needs). */
export const websiteBookingSchema = z.object({
  hallSlug: z.string().trim().min(1, "Choose a hall.").max(60),
  eventStartDate: z.string().trim().refine(isDate, "Choose a start date."),
  eventEndDate: z.string().trim().refine(isDate, "Choose an end date."),
  paymentChoice: z.enum(["later", "part", "full"]),
  /** Rupees, only for "part": kept between the smallest deposit and the total less ₹1. */
  depositAmount: z.number().positive().optional(),
  tierHours: z.number().int().positive().optional(),
  startTime: z
    .string()
    .trim()
    .regex(/^\d{2}:\d{2}$/, "Choose a start time.")
    .optional(),
  /** Hourly halls: the end of the slot. Without it the slot is the chosen duration from the start time. */
  endTime: z
    .string()
    .trim()
    .regex(/^\d{2}:\d{2}$/, "Choose an end time.")
    .optional(),
  company: z.object({
    name: z.string().trim().min(2, "Enter the company or organiser name.").max(200),
    gstin: gstin.optional().or(z.literal("")),
    address: z.string().trim().max(300).optional().or(z.literal("")),
    state: z.string().trim().max(100).optional().or(z.literal("")),
    pincode: z.string().trim().max(10).optional().or(z.literal("")),
  }),
  contact: z.object({
    name: z.string().trim().min(2, "Enter your name.").max(120),
    email: z.string().trim().email("Enter an email address we can reply to.").max(200),
    phone,
  }),
  expoType: z.string().trim().max(100).optional().or(z.literal("")),
  event: z.object({
    name: z.string().trim().min(2, "Enter the event name or nature of the exhibition.").max(200),
    description: z.string().trim().max(1000).optional().or(z.literal("")),
  }),
  layout: z.string().trim().max(60).optional().or(z.literal("")),
  guests: z.number().int().min(1).max(100000).optional(),
  needs: z.string().trim().max(1000).optional().or(z.literal("")),
  /** Planned hours per event day. The website's form names them startTime/endTime; both spellings are taken. */
  dailySchedule: z
    .array(
      z.preprocess(
        (v) => (v && typeof v === "object" ? { date: (v as Record<string, unknown>).date, from: (v as Record<string, unknown>).from ?? (v as Record<string, unknown>).startTime, to: (v as Record<string, unknown>).to ?? (v as Record<string, unknown>).endTime } : v),
        z.object({ date: z.string().refine(isDate), from: z.string().regex(/^\d{2}:\d{2}$/), to: z.string().regex(/^\d{2}:\d{2}$/) }),
      ),
    )
    .max(60)
    .optional(),
}).superRefine((v, ctx) => {
  // Only the event's own days (an older website build sent every date a day early, in Indian time).
  const outside = (v.dailySchedule ?? []).find((d) => d.date < v.eventStartDate || d.date > v.eventEndDate);
  if (outside) ctx.addIssue({ code: "custom", path: ["dailySchedule"], message: "The daily schedule must list only the event's own days. Please reload the page and try again." });
});
export type WebsiteBookingInput = z.infer<typeof websiteBookingSchema>;

/** A phone or walk-in booking made by staff: a request held for the request hold days until an Admin approves it. */
export const staffBookingSchema = z.object({
  hallId: z.string().uuid(),
  eventStart: z.string().refine(isDate, "Choose the event's from date."),
  eventEnd: z.string().refine(isDate, "Choose the event's to date."),
  /** Stage A7: which day rate to charge, for a hall that has an exhibition rate. Left out = the standard rate. */
  rateKind: z.enum(RATE_KINDS).optional(),
  /** Hourly halls: the duration to charge, when the slot is given by a start time and a length rather than an end time. */
  tierHours: z.number().int().positive().nullable().optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "Choose a start time.").nullable(),
  /** Hourly halls: the slot's end time. */
  endTime: z.string().regex(/^\d{2}:\d{2}$/, "Choose an end time.").nullable().optional(),
  /** Is a meal part of the booking? Staff are then taken to Meal management to arrange it. */
  mealIncluded: z.boolean().optional(),
  customerId: z.string().uuid().nullable(),
  companyName: z.string().trim().min(2, "Enter the company or organiser name.").max(200),
  gstin: gstin.or(z.literal("")),
  contactName: z.string().trim().min(2, "Enter the contact person's name.").max(120),
  email: z.string().trim().email("Enter an email address.").max(200),
  phone,
  eventName: z.string().trim().min(2, "Enter the event name.").max(200),
  layout: z.string().trim().max(60),
  guests: z.number().int().min(1).max(100000).nullable(),
  needs: z.string().trim().max(1000),
  notes: z.string().trim().max(1000),
});
export type StaffBookingInput = z.input<typeof staffBookingSchema>;

/**
 * Hourly halls: a booking is a time slot on each of its days. Either the start time and a chosen duration (the end is
 * worked out), or a start and an end time (the slot is charged at the shortest duration price that covers it: a 1 hour
 * slot at the 2 hour price when 2 hours is the shortest). The slot must be inside the hall's opening hours.
 */
export function hourlyTimes(tiers: VenueTier[], tierHours: number | null | undefined, startTime: string | null | undefined, openFrom: string, openTo: string, endTimeAsked?: string | null) {
  if (!startTime) throw new QuoteError("Choose a start time.");
  const startMin = toMin(startTime);
  if (endTimeAsked) {
    const endMin = toMin(endTimeAsked);
    if (endMin <= startMin) throw new QuoteError("The end time must be after the start time.");
    if (startTime < openFrom || endTimeAsked > openTo) throw new QuoteError(`Book between ${openFrom} and ${openTo}, the hall's opening hours.`);
    const tier = tierFor(tiers, endMin - startMin);
    if (!tier) throw new QuoteError(`The longest slot is ${Math.max(0, ...tiers.map((t) => t.hours))} hours. Book a shorter time, or two bookings.`);
    return { startTime, endTime: endTimeAsked, tierHours: tier.hours };
  }
  const tier = tiers.find((t) => t.hours === tierHours);
  if (!tier) throw new QuoteError("Choose how many hours you need.");
  const endMin = startMin + tier.hours * 60;
  const endTime = fromMin(endMin);
  if (startTime < openFrom || endMin > 24 * 60 || endTime > openTo) throw new QuoteError(`Start between ${openFrom} and ${openTo}, so the booking ends by ${openTo}.`);
  return { startTime, endTime, tierHours: tier.hours };
}

// ---- Online payments on or off (Settings > Website) -----------------------------------------------------

/**
 * How a website booking works now. Online payments off (the default until Razorpay is ready):
 * every booking is a request holding its dates for a few days; staff approve it and record the
 * payment received by bank transfer, UPI or cheque. On: as set in Settings > Venues.
 */
/**
 * Online payments for hall bookings may be switched on only once a payment gateway exists: ACDRI's Razorpay keys on the server (live or
 * test), or the demo's simulated one. Without keys the answer is "off" and the switch stays off.
 */
export const mayTurnOnOnlinePayments = (gatewayMode: "live" | "test" | "simulated" | "off"): boolean => gatewayMode !== "off";

export type VenueFlow = "AT_BOOKING" | "AFTER_APPROVAL" | "OFFLINE";
export function venueFlow(s: { venueOnlinePayments: boolean; venuePaymentMode: string }): VenueFlow {
  if (!s.venueOnlinePayments) return "OFFLINE";
  return s.venuePaymentMode === "AFTER_APPROVAL" ? "AFTER_APPROVAL" : "AT_BOOKING";
}

/** When a request made with online payments off lapses unless approved: the hold days, but before its first day. */
export function requestHoldUntil(now: Date, holdDays: number, blockedStart: string): Date {
  const firstDay = Date.parse(`${blockedStart}T00:00:00+05:30`);
  const want = now.getTime() + holdDays * 86400_000;
  // A request for today or tomorrow still gets at least 6 hours, so staff can see it.
  return new Date(Math.max(Math.min(want, firstDay), Math.min(want, now.getTime() + 6 * 3600_000)));
}

/**
 * An approved booking's pay-by time: the pay days after approval, but not after its first day starts.
 * If that leaves less than an hour (the event is today or in a few minutes), the end of the first day.
 * Null when the first day is already over (too late to approve).
 */
export function approvalPayBy(now: Date, payDays: number, blockedStart: string): Date | null {
  const firstDay = Date.parse(`${blockedStart}T00:00:00+05:30`);
  const endOfFirstDay = Date.parse(`${blockedStart}T23:59:59+05:30`);
  const at = Math.min(now.getTime() + payDays * 86400_000, firstDay);
  if (at >= now.getTime() + 3600_000) return new Date(at);
  return endOfFirstDay > now.getTime() ? new Date(endOfFirstDay) : null;
}

export interface BankDetails {
  accountName: string | null;
  bankName: string | null;
  branch: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  upiId: string | null;
}

/** The bank details visitors pay into (Settings > Website), or null when none are filled in. */
export function bankDetailsOf(s: { venueBankAccountName: string | null; venueBankName: string | null; venueBankBranch: string | null; venueBankAccountNo: string | null; venueBankIfsc: string | null; venueUpiId: string | null }): BankDetails | null {
  const t = (v: string | null) => v?.trim() || null;
  const d: BankDetails = { accountName: t(s.venueBankAccountName), bankName: t(s.venueBankName), branch: t(s.venueBankBranch), accountNumber: t(s.venueBankAccountNo), ifsc: t(s.venueBankIfsc), upiId: t(s.venueUpiId) };
  return Object.values(d).some(Boolean) ? d : null;
}

/** The bank details as lines for an email. */
export function bankDetailsText(d: BankDetails | null): string {
  if (!d) return "Please call us for the bank details.";
  const rows: [string, string | null][] = [
    ["Account name", d.accountName],
    ["Bank", d.bankName],
    ["Branch", d.branch],
    ["Account number", d.accountNumber],
    ["IFSC", d.ifsc],
    ["UPI ID", d.upiId],
  ];
  return rows
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}
