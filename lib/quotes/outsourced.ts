/**
 * The price of outsourced work on a quotation: the vendor's approved price plus what ACDRI adds, in rupees or in percent. The customer sees
 * only the total. Plain functions: safe in the browser, the server and the tests.
 */
import { chargeWithMargin, MAX_MARGIN_PCT } from "@/lib/purchase/margin";
import { parseRupeesStrict, percentToBasisPoints, shareOfPaise, strictDecimal } from "./strict-number";

export type AddKind = "RS" | "PCT";

/** What the facility box starts with: words that do not tell the customer who does the work. */
export const OUTSOURCED_FACILITY = "Testing service";

/** The line's price from the vendor's price and what is typed in the box, or null when the box cannot be read ("1,5"). An empty box adds nothing. */
export function outsourcedPrice(vendorPaise: number, kind: AddKind, text: string): number | null {
  if (!text.trim()) return vendorPaise;
  if (kind === "PCT") {
    const pct = strictDecimal(text, 2);
    return pct == null || pct > MAX_MARGIN_PCT ? null : chargeWithMargin(vendorPaise, pct);
  }
  const rs = parseRupeesStrict(text);
  return rs == null ? null : vendorPaise + rs;
}

interface PricedLine {
  pcsId?: string | null;
  vendorPaise?: number | null;
  ratePaise: number;
}

/** What the customer really pays for the line, before tax: its price less the quotation's discounts (percent, all together). */
export const afterDiscount = (ratePaise: number, discountPct: number): number => ratePaise - shareOfPaise(ratePaise, percentToBasisPoints(Math.min(100, discountPct)));

/** Outsourced work given to the customer for less than the vendor charges: it needs approval (Pratik, 30 Dec 2026). */
export const belowVendorPrice = (line: PricedLine, discountPct: number): boolean => !!line.pcsId && afterDiscount(line.ratePaise, discountPct) < (line.vendorPaise ?? 0);

/**
 * Does an outsourced line on a revision need approval? Yes when its price is lower than the quotation has now for the same statement, or it is below
 * the vendor's price; no when the quotation already holds that (for the same vendor price), because that was approved then.
 */
export function outsourcedNeedsApproval(line: PricedLine, discountPct: number, live: readonly PricedLine[], liveDiscountPct: number): boolean {
  const before = live.find((l) => l.pcsId && l.pcsId === line.pcsId);
  if (before && line.ratePaise < before.ratePaise) return true;
  if (!belowVendorPrice(line, discountPct)) return false;
  return !(before && before.vendorPaise === line.vendorPaise && afterDiscount(before.ratePaise, liveDiscountPct) <= afterDiscount(line.ratePaise, discountPct));
}

/**
 * A line nobody has worked on yet, which the vendor's line can replace: no facility and no rate. The words copied from the enquiry keep it,
 * unless the whole job goes to a vendor (then there is no in-house work for that line to price).
 */
export const untouchedLine = (l: { testDetails: string; facility: string; rate: string }, wholeJobWithVendor: boolean): boolean =>
  !l.facility.trim() && !l.rate.trim() && (wholeJobWithVendor || !l.testDetails.trim());
