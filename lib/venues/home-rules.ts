/**
 * The Venues home page's plain rules (no database): the calendar's windows, the two record tabs and the payment
 * status of a booking. Dates are India dates ("YYYY-MM-DD").
 */
import type { BookingStatus } from "./booking-rules";
import { addDaysTo, shiftMonth, weekOf } from "./rules";

// ---- The calendar's windows --------------------------------------------------------------------------

export const TIMELINE_VIEWS = ["day", "week", "2w", "month"] as const;
export type TimelineView = (typeof TIMELINE_VIEWS)[number];
export const TIMELINE_VIEW_LABEL: Record<TimelineView, string> = { day: "Day", week: "Week", "2w": "2 weeks", month: "Month" };
export const isTimelineView = (v: string | null | undefined): v is TimelineView => !!v && (TIMELINE_VIEWS as readonly string[]).includes(v);

/** The dates a view shows: a day, a Monday-to-Sunday week, two such weeks, or a calendar month. */
export function windowDays(view: TimelineView, date: string): string[] {
  if (view === "day") return [date];
  if (view === "week") return weekOf(date);
  if (view === "2w") {
    const w = weekOf(date);
    return [...w, ...w.map((d) => addDaysTo(d, 7))];
  }
  const first = `${date.slice(0, 8)}01`;
  const last = addDaysTo(shiftMonth(first, 1), -1);
  const days: string[] = [];
  for (let d = first; d <= last; d = addDaysTo(d, 1)) days.push(d);
  return days;
}

/** The date to open after stepping the calendar earlier (-1) or later (1). */
export function stepDate(view: TimelineView, date: string, dir: 1 | -1): string {
  if (view === "month") return shiftMonth(`${date.slice(0, 8)}01`, dir);
  return addDaysTo(date, dir * (view === "day" ? 1 : view === "week" ? 7 : 14));
}

// ---- The two record tabs -------------------------------------------------------------------------------

/** Hall bookings: every booking. Registration: the bookings that are registered, i.e. the hall is booked (no approval is needed) or the event is done. */
export const RECORD_TABS = ["bookings", "registration"] as const;
export type RecordTab = (typeof RECORD_TABS)[number];
export const RECORD_TAB_LABEL: Record<RecordTab, string> = { bookings: "Hall bookings", registration: "Registration" };
export const RECORD_TAB_HELP: Record<RecordTab, string> = {
  bookings: "Every booking, with its payment status. Bookings need no approval.",
  registration: "Registered bookings: the hall is booked (an advance or the full payment may be in), or the event is over.",
};
export const REGISTERED_STATUSES: BookingStatus[] = ["ADVANCE_PAID", "CONFIRMED", "COMPLETED"];
export const isRecordTab = (v: string | null | undefined): v is RecordTab => !!v && (RECORD_TABS as readonly string[]).includes(v);

// ---- Payment status -------------------------------------------------------------------------------------

export const PAY_FILTERS = ["unpaid", "part", "paid", "refund"] as const;
export type PayFilter = (typeof PAY_FILTERS)[number];
export const PAY_STATUS: Record<PayFilter, { label: string; help: string; cls: string }> = {
  unpaid: { label: "Unpaid", help: "No money received yet", cls: "bg-rose-50 text-rose-900 border-rose-200 dark:bg-rose-950 dark:text-rose-100 dark:border-rose-800" },
  part: { label: "Part paid", help: "An advance is in; the balance is still due", cls: "bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:border-amber-800" },
  paid: { label: "Paid in full", help: "Everything due has been received", cls: "bg-emerald-100 text-emerald-900 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-100 dark:border-emerald-800" },
  refund: { label: "Refund due", help: "Money is to be paid back to the customer", cls: "bg-violet-100 text-violet-900 border-violet-200 dark:bg-violet-950 dark:text-violet-100 dark:border-violet-800" },
};
export const isPayFilter = (v: string | null | undefined): v is PayFilter => !!v && (PAY_FILTERS as readonly string[]).includes(v);

/** A booking's payment status. A refund still to pay back comes first, whatever else is true. */
export function paymentStatusOf(b: { totalPaise: number; paidPaise: number; refundOpen: boolean }): PayFilter {
  if (b.refundOpen) return "refund";
  if (b.paidPaise <= 0) return "unpaid";
  return b.paidPaise >= b.totalPaise ? "paid" : "part";
}
