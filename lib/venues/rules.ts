/**
 * Venues: the pure rules (no database). Halls, what a date's status means, its price, the
 * calendar's days, refund slabs, and the checks on the forms. Money is in paise; dates are India
 * dates ("YYYY-MM-DD").
 */
import { z } from "zod";
import type { VenueTier } from "@/db/schema";

export type DayStatus = "OPEN" | "BLOCKED" | "STAFF_HOLD" | "HELD" | "PENCILLED" | "BOOKED";

/** Staff can set these from the calendar; the others come from bookings. */
export const STAFF_STATUSES = ["OPEN", "BLOCKED", "STAFF_HOLD"] as const;
export type StaffStatus = (typeof STAFF_STATUSES)[number];

export const DAY_STATUS: Record<DayStatus, { label: string; help: string; cls: string }> = {
  OPEN: { label: "Free", help: "Free to book", cls: "bg-card text-foreground border-border" },
  BLOCKED: { label: "Blocked", help: "Not available (with a reason)", cls: "bg-zinc-200 text-zinc-800 border-zinc-300 dark:bg-zinc-700 dark:text-zinc-100 dark:border-zinc-600" },
  STAFF_HOLD: { label: "Staff hold", help: "Kept for our own use", cls: "bg-violet-100 text-violet-900 border-violet-200 dark:bg-violet-950 dark:text-violet-100 dark:border-violet-800" },
  HELD: { label: "Paying now", help: "A visitor is paying; held for a few minutes", cls: "bg-sky-100 text-sky-900 border-sky-200 dark:bg-sky-950 dark:text-sky-100 dark:border-sky-800" },
  PENCILLED: { label: "Pencil", help: "Held for a while, not confirmed yet", cls: "bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:border-amber-800" },
  BOOKED: { label: "Booked", help: "Confirmed booking", cls: "bg-emerald-100 text-emerald-900 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-100 dark:border-emerald-800" },
};

/** What the website's calendar shows for a date (staff holds are simply "blocked" to visitors). */
export function publicStatus(s: DayStatus): "available" | "blocked" | "held" | "pencilled" | "booked" {
  if (s === "OPEN") return "available";
  if (s === "BLOCKED" || s === "STAFF_HOLD") return "blocked";
  return s === "HELD" ? "held" : s === "PENCILLED" ? "pencilled" : "booked";
}

export interface HallPricing {
  hallType: string;
  pricingMode: string;
  dayPricePaise: number | null;
  setupDayPricePaise: number | null;
  hourlyTiers: VenueTier[];
}
export interface DayOverride {
  pricePaise: number | null;
  tierPrices: VenueTier[] | null;
}

/** A date's prices: the hall's usual ones, with that date's override where there is one. */
export function priceForDate(h: HallPricing, d: DayOverride | null | undefined) {
  if (h.pricingMode === "hourly") {
    const tiers = h.hourlyTiers.map((t) => ({ hours: t.hours, pricePaise: d?.tierPrices?.find((o) => o.hours === t.hours)?.pricePaise ?? t.pricePaise }));
    return { dayPaise: null, tiers, overridden: !!d?.tierPrices?.length };
  }
  return { dayPaise: d?.pricePaise ?? h.dayPricePaise, tiers: [] as VenueTier[], overridden: d?.pricePaise != null };
}

/** The lowest price on a date, for a calendar cell ("from ₹2,600"). */
export function fromPrice(h: HallPricing, d: DayOverride | null | undefined): number | null {
  const p = priceForDate(h, d);
  if (p.dayPaise != null) return p.dayPaise;
  return p.tiers.length ? Math.min(...p.tiers.map((t) => t.pricePaise)) : null;
}

// ---- Calendar days -------------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
};
const parts = (date: string) => date.split("-").map(Number) as [number, number, number];
/** ISO weekday, 1 = Monday ... 7 = Sunday. */
export const weekday = (date: string) => {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
};
export const addDaysTo = (date: string, n: number) => {
  const [y, m, d] = parts(date);
  return iso(y, m, d + n);
};
export const isDate = (s: string | undefined | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(...parts(s)) === s;

/** The Monday-to-Sunday week containing a date. */
export function weekOf(date: string): string[] {
  const monday = addDaysTo(date, 1 - weekday(date));
  return Array.from({ length: 7 }, (_, i) => addDaysTo(monday, i));
}

/** A month as whole weeks (Monday first), for the calendar grid; days outside the month are included so rows are full. */
export function monthGrid(date: string): { days: string[]; first: string; last: string } {
  const [y, m] = parts(date);
  const first = iso(y, m, 1);
  const last = iso(y, m + 1, 0);
  const start = addDaysTo(first, 1 - weekday(first));
  const end = addDaysTo(last, 7 - weekday(last));
  const days: string[] = [];
  for (let d = start; d <= end; d = addDaysTo(d, 1)) days.push(d);
  return { days, first, last };
}

export const shiftMonth = (date: string, n: number) => {
  const [y, m] = parts(date);
  return iso(y, m + n, 1);
};

// ---- Refund slabs ----------------------------------------------------------------------------------

export type RefundSlab = { minDays: number; pct: number };

/** The refund % for a cancellation this many days before the first booked day: the first slab (most days first) that fits. */
export function refundPct(slabs: RefundSlab[], daysBefore: number): number {
  const sorted = [...slabs].sort((a, b) => b.minDays - a.minDays);
  return sorted.find((s) => daysBefore >= s.minDays)?.pct ?? 0;
}

/** Slabs read in plain words, e.g. "30 days or more before: 90%". */
export function slabText(slabs: RefundSlab[]): string[] {
  const sorted = [...slabs].sort((a, b) => b.minDays - a.minDays);
  return sorted.map((s, i) => {
    const upper = i > 0 ? sorted[i - 1].minDays - 1 : null;
    const range = upper == null ? `${s.minDays} days or more before` : s.minDays === upper ? `${s.minDays} days before` : s.minDays === 0 ? `Under ${upper + 1} days before` : `${s.minDays} to ${upper} days before`;
    return `${range}: ${s.pct}% back`;
  });
}

// ---- Form checks ----------------------------------------------------------------------------------

const paise = z.number().int().min(0, "Amounts can't be below zero.").max(10_000_000_000, "That amount looks too large.");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 08:00.");

export const hallSchema = z
  .object({
    id: z.string().uuid().nullable(),
    slug: z
      .string()
      .trim()
      .min(2, "Please enter the web address name.")
      .max(60)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use small letters, numbers and dashes only, e.g. meeting-room-1."),
    name: z.string().trim().min(2, "Please enter the hall's name.").max(80),
    capacity: z.number().int().min(1, "Capacity is at least 1 person.").max(100000).nullable(),
    area: z.string().trim().max(60),
    description: z.string().trim().max(1000),
    layouts: z.array(z.string().trim().min(1).max(60)).max(20),
    amenities: z.array(z.string().trim().min(1).max(60)).max(30),
    hallType: z.enum(["standard", "exhibition"]),
    pricingMode: z.enum(["day", "hourly"]),
    dayPricePaise: paise.nullable(),
    /** The exhibition day rate (stage A7): empty = one rate only. */
    exhibitionDayPricePaise: paise.nullable().default(null),
    setupDayPricePaise: paise.nullable(),
    hourlyTiers: z.array(z.object({ hours: z.number().int().min(1, "Hours are at least 1.").max(24, "A tier is at most 24 hours."), pricePaise: paise })).max(8),
    openFrom: time,
    openTo: time,
    gstPct: z.number().min(0, "GST can't be below 0%.").max(28, "GST is at most 28%."),
    securityDepositPaise: paise,
    pencilAllowed: z.boolean(),
    /** The bigger hall this one is part of (shares its floor), or null. */
    partOfHallId: z.string().uuid().nullable().default(null),
    showOnWebsite: z.boolean(),
    isActive: z.boolean(),
    rateNote: z.string().trim().max(120),
  })
  .superRefine((h, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (h.hallType === "exhibition" && h.pricingMode !== "day") issue("pricingMode", "An exhibition hall is priced by the day.");
    if (h.pricingMode === "day" && h.dayPricePaise == null) issue("dayPricePaise", h.hallType === "exhibition" ? "Please enter the event-day rate." : "Please enter the day rate.");
    if (h.pricingMode === "hourly" && h.exhibitionDayPricePaise != null) issue("exhibitionDayPricePaise", "The exhibition rate is only for halls priced by the day.");
    if (h.hallType === "exhibition" && h.setupDayPricePaise == null) issue("setupDayPricePaise", "Please enter the set-up day rate.");
    if (h.pricingMode === "hourly") {
      if (!h.hourlyTiers.length) issue("hourlyTiers", "Add at least one duration and its price.");
      const hours = h.hourlyTiers.map((t) => t.hours);
      if (new Set(hours).size !== hours.length) issue("hourlyTiers", "Each duration can only be listed once.");
      if (h.openFrom >= h.openTo) issue("openTo", "The latest end must be after the earliest start.");
    }
  });
export type HallInput = z.input<typeof hallSchema>;

export const dayControlSchema = z
  .object({
    hallId: z.string().uuid(),
    dates: z.array(z.string().refine(isDate, "That isn't a valid date.")).min(1, "Pick at least one date.").max(62, "Pick up to 2 months at a time."),
    status: z.enum(STAFF_STATUSES),
    reason: z.string().trim().max(300),
    pricePaise: paise.nullable(),
    tierPrices: z.array(z.object({ hours: z.number().int().min(1).max(24), pricePaise: paise })).max(8).nullable(),
    priceNote: z.string().trim().max(120),
  })
  .superRefine((d, ctx) => {
    if (d.status !== "OPEN" && !d.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: d.status === "BLOCKED" ? "Please give a reason for blocking." : "Please say what the hold is for." });
  });
export type DayControlInput = z.input<typeof dayControlSchema>;

export const venueSettingsSchema = z
  .object({
    venuePaymentMode: z.enum(["AT_BOOKING", "AFTER_APPROVAL"]),
    venuePencilHoldHours: z.number().int().min(1, "A pencil hold is at least 1 hour.").max(24 * 60, "Please keep pencil holds within 60 days."),
    venuePencilRemindHours: z.number().int().min(0).max(24 * 30, "Please keep the reminder within 30 days."),
    venueCheckoutHoldMinutes: z.number().int().min(5, "Give visitors at least 5 minutes to pay.").max(120, "Please keep the paying window within 2 hours."),
    venueDepositMinPct: z.number().int().min(1, "The deposit is at least 1%.").max(100, "The deposit is at most 100%."),
    venueBalanceDueDays: z.number().int().min(0).max(365),
    venueApprovalPayDays: z.number().int().min(1, "Give at least 1 day to pay after approval.").max(60),
    venueSecurityRefundDays: z.number().int().min(0).max(365),
    venueEventReminderDays: z.number().int().min(0).max(60),
    venueRefundSlabs: z.array(z.object({ minDays: z.number().int().min(0).max(730), pct: z.number().int().min(0, "Refunds are 0% to 100%.").max(100, "Refunds are 0% to 100%.") })).min(1, "Add at least one refund row.").max(10),
    venueTerms: z.string().trim().max(10000),
    venueBookingPrefix: z
      .string()
      .trim()
      .min(1, "Please enter the booking number prefix.")
      .max(12)
      .regex(/^[A-Z0-9][A-Z0-9/-]*$/, "Use capital letters, numbers, dashes and slashes only (for example ACDRI/VB)."),
  })
  .superRefine((s, ctx) => {
    const days = s.venueRefundSlabs.map((r) => r.minDays);
    if (new Set(days).size !== days.length) ctx.addIssue({ code: "custom", path: ["venueRefundSlabs"], message: "Each refund row needs a different number of days." });
    if (!days.includes(0)) ctx.addIssue({ code: "custom", path: ["venueRefundSlabs"], message: "Add a row for 0 days, so every cancellation has a refund rule." });
    if (s.venuePencilRemindHours >= s.venuePencilHoldHours) ctx.addIssue({ code: "custom", path: ["venuePencilRemindHours"], message: "The reminder must come before the pencil hold ends." });
  });
export type VenueSettingsInput = z.input<typeof venueSettingsSchema>;

/** Rupees to show in a form box, from paise ("" when empty). */
export const rupeesText = (p: number | null | undefined) => (p == null ? "" : (p / 100).toFixed(p % 100 ? 2 : 0));

/** Settings > Website: online payments for hall bookings, the request hold, and the bank details visitors pay into. */
const optText = (max: number) => z.string().trim().max(max);
export const venuePaymentsSchema = z.object({
  venueOnlinePayments: z.boolean(),
  venueRequestHoldDays: z.number().int().min(1, "Hold requests for at least 1 day.").max(30, "Please keep the hold within 30 days."),
  venueBankAccountName: optText(120),
  venueBankName: optText(120),
  venueBankBranch: optText(120),
  venueBankAccountNo: optText(30).regex(/^[0-9 ]*$/, "The account number has only digits."),
  venueBankIfsc: optText(11)
    .toUpperCase()
    .regex(/^([A-Z]{4}0[A-Z0-9]{6})?$/, "The IFSC is 11 characters, like SBIN0001234."),
  venueUpiId: optText(80).regex(/^([A-Za-z0-9._-]{2,}@[A-Za-z0-9.-]{2,})?$/, "The UPI ID looks like name@bank."),
});
export type VenuePaymentsInput = z.input<typeof venuePaymentsSchema>;
