/**
 * Does the customer's purchase order match the quotation? Asked when an enquiry is confirmed by PO. A PO may be written with GST or before it, so
 * either total of the quotation counts as a match, and a difference of up to one rupee is only rounding. A mismatch is a query for people to look
 * at: it never stops anything. Plain functions: safe in the browser, the server and the tests.
 */
import { formatINR } from "@/lib/pricing";

export interface PoQuote {
  quoteNo: string;
  /** Before GST, and with it, in paise. */
  taxablePaise: number;
  totalPaise: number;
}
const ROUNDING_PAISE = 100;
const same = (a: number, b: number) => Math.abs(a - b) <= ROUNDING_PAISE;

/** The query in plain words, or null when the PO matches one of the quotations (or there is none to compare with). The first quotation is the one named. */
export function poQueryText(po: { number: string; amountPaise: number }, quotes: PoQuote[]): string | null {
  if (!quotes.length || quotes.some((q) => same(po.amountPaise, q.totalPaise) || same(po.amountPaise, q.taxablePaise))) return null;
  const q = quotes[0];
  const totals = q.taxablePaise === q.totalPaise ? formatINR(q.totalPaise) : `${formatINR(q.totalPaise)} with GST (${formatINR(q.taxablePaise)} before GST)`;
  return `PO ${po.number} is for ${formatINR(po.amountPaise)}, but quotation ${q.quoteNo} is for ${totals}.`;
}
