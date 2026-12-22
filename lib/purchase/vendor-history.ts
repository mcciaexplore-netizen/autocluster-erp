/**
 * A vendor's history with ACDRI, with flags (Pratik's answer 5): what was ordered and received, and what went wrong. The flags are plain
 * facts counted from orders and receipts, never a verdict. Plain data and functions, safe in the browser, the server and the tests.
 */

export interface VendorStats {
  orders: number;
  /** Orders cancelled or closed with a reason before they were received in full. */
  ordersNotCompleted: number;
  receipts: number;
  /** Receipts accepted after the order's delivery date. */
  lateReceipts: number;
  /** Receipts whose inspection result was Failed or Partly. */
  failedInspections: number;
  /** Quantity received and rejected over all accepted or rejected receipts. */
  receivedQty: number;
  rejectedQty: number;
  /** Receipts that were reversed after they were accepted. */
  reversed: number;
  isActive: boolean;
  inactiveReason: string | null;
  /** The vendor's post-audit score, if one was given. */
  postAuditScore: number | null;
}

export type FlagTone = "late" | "soon" | "plain";
export interface VendorFlag {
  key: "inactive" | "late" | "inspection" | "rejected" | "reversed" | "incomplete";
  tone: FlagTone;
  text: string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The flags to show, worst first. Empty when there is nothing to flag. */
export function vendorFlags(s: VendorStats): VendorFlag[] {
  const out: VendorFlag[] = [];
  if (!s.isActive) out.push({ key: "inactive", tone: "late", text: `Inactive${s.inactiveReason ? `: ${s.inactiveReason}` : ""}` });
  if (s.failedInspections > 0) out.push({ key: "inspection", tone: "late", text: `Inspection failed or partly failed on ${plural(s.failedInspections, "receipt", "receipts")}` });
  if (s.receivedQty > 0 && s.rejectedQty > 0) out.push({ key: "rejected", tone: "soon", text: `${((s.rejectedQty / s.receivedQty) * 100).toFixed(1)}% of the quantity received was rejected` });
  if (s.reversed > 0) out.push({ key: "reversed", tone: "soon", text: `${plural(s.reversed, "receipt was", "receipts were")} reversed after acceptance` });
  if (s.lateReceipts > 0) out.push({ key: "late", tone: "soon", text: `${plural(s.lateReceipts, "delivery", "deliveries")} after the order's delivery date (of ${plural(s.receipts, "receipt", "receipts")})` });
  if (s.ordersNotCompleted > 0) out.push({ key: "incomplete", tone: "plain", text: `${plural(s.ordersNotCompleted, "order", "orders")} cancelled or closed before it was received in full` });
  return out;
}
