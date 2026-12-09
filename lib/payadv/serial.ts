/**
 * Payment Desk numbering (pure). A number is `<prefix>/<financial year>/<4 digits>`, for example
 * MCCIA/2026-27/0001 or CASH/MCCIA/2026-27/0001. The prefix is a setting of the organisation
 * (pa_request_types.serial_prefix); the sequence is gapless per organisation, financial year and
 * series (db/payadv/serial-writer.ts).
 */
import { formatQuoteNo } from "../pricing";
import { istCalendarParts } from "./date-time";
import type { PaRequestType, PaSeries } from "./permissions";

/**
 * Indian financial year (1 April to 31 March) of an instant, judged in India time:
 * 1 April 00:30 IST is already the new year even while UTC still says 31 March.
 * ERP1's `financialYear` in lib/pricing.ts uses the server's local time zone, so it is not used here.
 */
export function financialYearFor(date: Date): string {
  const { year, month } = istCalendarParts(date);
  const startYear = month >= 4 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endYearShort}`;
}

/** The sequence is zero-padded to 4 digits; a 5-digit sequence is never truncated. e.g. ("CASH/MCCIA", "2026-27", 42) -> "CASH/MCCIA/2026-27/0042". */
export function formatSerialNo(prefix: string, financialYear: string, sequence: number): string {
  return formatQuoteNo(prefix, financialYear, sequence);
}

/** Counter series. */
export const PA_SERIES = ["PAYMENT_ADVICE", "CASH_VOUCHER", "REFUND"] as const satisfies readonly PaSeries[];

/**
 * Which counter a request is numbered from. A Reimbursement is numbered in the Payment Advice
 * (NEFT) or Cash Voucher series of its payment mode, exactly as the original did; a Refund has its own.
 * The prefix to use is the `serial_prefix` of the `pa_request_types` row whose `type` equals the series
 * (so a Cash reimbursement carries the Cash Voucher prefix and can never collide with a Payment Advice number).
 */
export function serialSeriesFor(requestType: PaRequestType, paymentMode?: "NEFT" | "CASH" | null): PaSeries {
  if (requestType === "REFUND") return "REFUND";
  if (requestType === "CASH_VOUCHER") return "CASH_VOUCHER";
  if (requestType === "PAYMENT_ADVICE") return "PAYMENT_ADVICE";
  // REIMBURSEMENT: the series of its payment mode.
  return paymentMode === "CASH" ? "CASH_VOUCHER" : "PAYMENT_ADVICE";
}

/** Expands the `{org}` placeholder of a default prefix with the organisation code, e.g. ("CASH/{org}", "MCCIA") -> "CASH/MCCIA". */
export function expandSerialPrefix(template: string, orgCode: string): string {
  return template.replace("{org}", orgCode);
}

/** Cleans a prefix typed by an organisation: trims, drops a trailing slash. Returns null when nothing usable is left. */
export function cleanSerialPrefix(value: string): string | null {
  const prefix = value.trim().replace(/\/+$/, "");
  if (!prefix) return null;
  return prefix;
}
