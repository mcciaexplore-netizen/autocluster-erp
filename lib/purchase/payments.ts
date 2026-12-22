/**
 * Where the payment is, for a payment advice linked to a purchase order or a goods receipt (Pratik's answer 3). Purchase has no payment
 * flow: Payment Desk keeps it, and this only turns what Payment Desk records into a word. Plain functions, safe anywhere.
 */

export type PaymentState = "WAITING" | "APPROVED" | "PAID" | "SENT_BACK" | "REJECTED";
export const PAYMENT_STATE_LABEL: Record<PaymentState, string> = { WAITING: "In approval", APPROVED: "Approved, to be paid", PAID: "Paid", SENT_BACK: "Sent back", REJECTED: "Rejected" };

/** Payment Desk's status (SUBMITTED, SENT_BACK, REJECTED, APPROVED) and whether the payment was recorded as done. */
export function paymentState(r: { status: string; paymentDoneAt: Date | string | null }): PaymentState {
  if (r.paymentDoneAt) return "PAID";
  if (r.status === "APPROVED") return "APPROVED";
  if (r.status === "SENT_BACK") return "SENT_BACK";
  if (r.status === "REJECTED") return "REJECTED";
  return "WAITING";
}

/** The serial number as typed, tidied: spaces squeezed and no longer than a serial is. Empty gives a plain message. */
export function cleanSerial(text: unknown): string {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) throw new Error("Please type the payment advice number, as printed on it in Payment Desk.");
  if (s.length > 60) throw new Error("That is too long for a payment advice number.");
  return s;
}
