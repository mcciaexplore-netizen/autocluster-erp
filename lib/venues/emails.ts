/**
 * Venue booking emails to the visitor: editable in Settings > Venues. On by default (decision of
 * 2 Dec 2026): booking received (a booking paid later, a staff booking or a request: waiting for approval),
 * payment received, booking confirmed, hold expiring, hold expired,
 * cancelled / refunded (and released, a refund too). The others are available but off.
 * "Send payment link" on a booking always sends the payment-link email, whatever its switch.
 * With online payments off (Settings > Website), approving sends "approved_offline" instead: the
 * bank details and the amount to pay rather than a payment link.
 */
export const VENUE_EMAIL_KINDS = ["received", "approved", "approved_offline", "declined", "payment_received", "confirmed", "expiring", "expired", "released", "cancelled", "balance_due", "event_reminder", "request_expired"] as const;
export type VenueEmailKind = (typeof VENUE_EMAIL_KINDS)[number];

export type VenueEmailTemplate = { on: boolean; subject: string; body: string };

const SIGN = "\n\nRegards,\n{org_name}";

export const VENUE_EMAIL_DEFAULTS: Record<VenueEmailKind, VenueEmailTemplate & { label: string; when: string }> = {
  received: {
    label: "Booking received",
    when: "A booking or request comes in",
    on: true,
    subject: "We received your booking {booking_no}",
    body: "Dear {contact_name},\n\nThank you. We received your booking of {hall} for {dates} ({event}).\n\nStatus: {status}\nTotal: {total}\nAmount due: {amount_due}\n{hold_line}\n\nSee your booking: {manage_link}" + SIGN,
  },
  approved: {
    label: "Approved, with payment link",
    when: "A request is approved (approval mode)",
    on: false,
    subject: "Your booking {booking_no} is approved: please pay by {pay_by}",
    body: "Dear {contact_name},\n\nYour booking of {hall} for {dates} is approved.\n\nPlease pay {amount_due} by {pay_by} to confirm it:\n{manage_link}" + SIGN,
  },
  approved_offline: {
    label: "Approved, with bank details",
    when: "A request is approved while online payments are off",
    on: true,
    subject: "Your booking {booking_no} is approved: please pay by {pay_by}",
    body:
      "Dear {contact_name},\n\nYour booking of {hall} for {dates} ({event}) is approved.\n\nPlease pay {amount_due} by {pay_by} by bank transfer, UPI or cheque, to:\n\n{bank_details}\n\nPlease quote {booking_no} with your payment. We confirm the booking once the payment reaches us; the dates are released if it isn't paid by then.\n\nSee your booking: {manage_link}" +
      SIGN,
  },
  declined: {
    label: "Declined",
    when: "A request is declined",
    on: false,
    subject: "About your booking request {booking_no}",
    body: "Dear {contact_name},\n\nWe're sorry, we can't accept your booking of {hall} for {dates}.\n\nReason: {reason}" + SIGN,
  },
  payment_received: {
    label: "Payment received",
    when: "A part payment arrives (online or recorded)",
    on: true,
    subject: "Payment received for {booking_no}",
    body: "Dear {contact_name},\n\nWe received {paid_now} for your booking of {hall} for {dates}.\n\nPaid so far: {paid}\nBalance: {amount_due}\n{hold_line}\n\nSee your booking: {manage_link}" + SIGN,
  },
  confirmed: {
    label: "Booking confirmed",
    when: "The booking is paid in full",
    on: true,
    subject: "Booking confirmed: {booking_no}",
    body: "Dear {contact_name},\n\nYour booking of {hall} for {when} ({event}) is confirmed.\n\nTotal: {total}\nPaid so far: {paid}\nBalance: {amount_due}\n\n{pay_line}\n\nSee your booking and download the confirmation: {manage_link}" + SIGN,
  },
  expiring: {
    label: "Hold expiring soon",
    when: "Before a pencil hold ends (Settings: remind before it ends)",
    on: true,
    subject: "Your hold on {hall} ends {hold_until}",
    body: "Dear {contact_name},\n\nYour booking {booking_no} of {hall} for {dates} is held until {hold_until}. Please pay {amount_due} before then, or the dates are released.\n\n{manage_link}" + SIGN,
  },
  expired: {
    label: "Hold expired",
    when: "A hold lapses unpaid",
    on: true,
    subject: "Your booking {booking_no} has expired",
    body: "Dear {contact_name},\n\nYour hold on {hall} for {dates} has ended unpaid and the dates are released.{refund_line}" + SIGN,
  },
  released: {
    label: "Pencil released",
    when: "Someone else pays in full for pencilled dates",
    on: true,
    subject: "Your tentative booking {booking_no} was released",
    body: "Dear {contact_name},\n\nYour tentative booking of {hall} for {dates} was released because another customer paid in full for those dates.{refund_line}" + SIGN,
  },
  cancelled: {
    label: "Cancelled, with refund",
    when: "A booking is cancelled",
    on: true,
    subject: "Your booking {booking_no} is cancelled",
    body: "Dear {contact_name},\n\nYour booking of {hall} for {dates} is cancelled.{refund_line}" + SIGN,
  },
  balance_due: {
    label: "Balance due",
    when: "Daily, a few days before the balance is due",
    on: false,
    subject: "Balance due on {booking_no}",
    body: "Dear {contact_name},\n\nThe balance of {amount_due} on your booking of {hall} for {dates} is due by {pay_by}.\n\n{manage_link}" + SIGN,
  },
  request_expired: {
    label: "Request lapsed",
    when: "A request's hold ends before it's approved (online payments off)",
    on: true,
    subject: "About your booking request {booking_no}",
    body: "Dear {contact_name},\n\nWe're sorry, we couldn't confirm your booking request for {hall} on {dates} in time, so the dates have been released. Please send a new request or call us." + SIGN,
  },
  event_reminder: {
    label: "Event reminder",
    when: "Daily, before the event (Settings: event reminder)",
    on: false,
    subject: "Reminder: {event} at {hall}",
    body: "Dear {contact_name},\n\nA reminder that your event {event} at {hall} is on {dates}.\n\nSee your booking: {manage_link}" + SIGN,
  },
};

export const VENUE_EMAIL_PLACEHOLDERS = ["{contact_name}", "{company}", "{booking_no}", "{hall}", "{dates}", "{event}", "{status}", "{total}", "{paid}", "{paid_now}", "{amount_due}", "{hold_until}", "{pay_by}", "{reason}", "{bank_details}", "{pay_line}", "{when}", "{manage_link}", "{org_name}"];

/** Saved templates over the defaults. */
export function venueTemplates(saved: Record<string, Partial<VenueEmailTemplate>> | null | undefined): Record<VenueEmailKind, VenueEmailTemplate> {
  return Object.fromEntries(VENUE_EMAIL_KINDS.map((k) => [k, { on: saved?.[k]?.on ?? VENUE_EMAIL_DEFAULTS[k].on, subject: saved?.[k]?.subject || VENUE_EMAIL_DEFAULTS[k].subject, body: saved?.[k]?.body || VENUE_EMAIL_DEFAULTS[k].body }])) as Record<VenueEmailKind, VenueEmailTemplate>;
}

/** Fills {placeholders}; unknown ones are left as they are; empty lines left by empty values are removed. */
export function fillVenueEmail(t: { subject: string; body: string }, v: Record<string, string>) {
  const fill = (s: string) => s.replace(/\{([a-z_]+)\}/g, (m, k: string) => (k in v ? v[k] : m));
  return { subject: fill(t.subject).replace(/\s+/g, " ").trim(), text: fill(t.body).replace(/\n{3,}/g, "\n\n").trim() };
}
