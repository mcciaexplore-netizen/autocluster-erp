/**
 * Sends a venue booking email to the visitor (and a copy of "confirmed" to the venue team), from the
 * templates in Settings > Venues. Logged on the booking; "not sent" lines say why. Never throws.
 */
import { eq } from "drizzle-orm";
import type { DB, Tx } from "@/db/client";
import { settings, venueBookings, venueHalls } from "@/db/schema";
import { sendLogged } from "@/lib/email";
import { formatDate } from "@/lib/format";
import { BOOKING_STATUS, type BookingStatus } from "./booking-rules";
import { fillVenueEmail, venueTemplates, type VenueEmailKind } from "./emails";

export interface NotifyExtra {
  /** Send even if the template is switched off (e.g. "Send payment link"). */
  force?: boolean;
  reason?: string;
  paidNowPaise?: number;
  /** Makes the email "once per this" (e.g. a payment id). */
  once?: string;
}

const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const when = (d: Date | null) => (d ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(d) : "");

/** The visitor's "manage booking" page on the website, when the website's address is known. */
export function manageLink(code: string) {
  const base = process.env.WEBSITE_URL?.trim().replace(/\/$/, "");
  return base ? `${base}/hall-booking/manage/${code}` : "";
}

/** Kinds sent at most once per booking (the others use NotifyExtra.once or may repeat). */
const ONCE: VenueEmailKind[] = ["received", "declined", "confirmed", "expired", "released", "cancelled", "event_reminder"];

export async function notifyBooking(db: DB | Tx, bookingId: string, kind: VenueEmailKind, extra: NotifyExtra = {}) {
  try {
    const [row] = await db.select({ b: venueBookings, hall: venueHalls.name }).from(venueBookings).innerJoin(venueHalls, eq(venueHalls.id, venueBookings.hallId)).where(eq(venueBookings.id, bookingId));
    const [s] = await db.select({ orgName: settings.orgName, venueEmails: settings.venueEmails, team: settings.venueTeamEmail }).from(settings).where(eq(settings.id, 1));
    if (!row || !s) return;
    const t = venueTemplates(s.venueEmails)[kind];
    if (!t.on && !extra.force) return;
    const b = row.b;
    const due = Math.max(b.totalPaise - b.amountPaidPaise, 0);
    const hold = b.status === "PENCIL" ? b.pencilExpiresAt : b.status === "APPROVED" || b.status === "ADVANCE_PAID" ? b.payByAt : null;
    const refund = b.refundDuePaise ?? 0;
    const values: Record<string, string> = {
      contact_name: b.contactName,
      company: b.companyName,
      booking_no: b.bookingNo,
      hall: row.hall,
      dates: b.eventStart === b.eventEnd ? formatDate(b.eventStart) : `${formatDate(b.eventStart)} to ${formatDate(b.eventEnd)}`,
      event: b.eventName,
      status: BOOKING_STATUS[b.status as BookingStatus]?.label ?? b.status,
      total: rupees(b.totalPaise),
      paid: rupees(b.amountPaidPaise),
      paid_now: rupees(extra.paidNowPaise ?? 0),
      amount_due: rupees(due),
      hold_until: when(hold),
      pay_by: when(b.payByAt ?? b.pencilExpiresAt),
      hold_line: hold ? `Held until ${when(hold)}. Please pay before then, or the dates are released.` : "",
      refund_line: refund > 0 ? `\n\nRefund: ${rupees(refund)}. It reaches you in 5 to 7 working days.` : "",
      reason: extra.reason ?? b.declinedReason ?? b.cancelReason ?? "",
      manage_link: manageLink(b.code),
      org_name: s.orgName,
    };
    const mail = fillVenueEmail(t, values);
    const once = ONCE.includes(kind) ? `venue-${kind}:${b.id}` : extra.once ? `venue-${kind}:${b.id}:${extra.once}` : null;
    await sendLogged(db as DB, { kind: `venue-${kind}`, bookingId: b.id, to: b.email, ...mail, dedupeKey: once });
    if (kind === "confirmed" && s.team) {
      for (const to of s.team.split(/[,;\s]+/).filter(Boolean)) {
        await sendLogged(db as DB, { kind: "venue-team", bookingId: b.id, to, subject: `Hall booking confirmed: ${b.bookingNo}, ${row.hall}, ${values.dates}`, text: `${b.companyName} (${b.contactName}, ${b.phone}, ${b.email})\n${row.hall}, ${values.dates}: ${b.eventName}\nTotal ${values.total}, paid ${values.paid}.`, dedupeKey: `venue-team:${b.id}:${to}` });
      }
    }
  } catch (e) {
    console.error("venue email", e instanceof Error ? e.message : e);
  }
}
