/**
 * Small pure helpers for the Finance screens: money and size formatting, the document-type names, and the Basic amount rule.
 * Money columns are numeric(14,2) strings; display goes through en-IN formatting, sums use integer paise (never floats).
 */
import { toPaise } from "@/lib/pricing";

/** "1,234.50" (no rupee sign): the original's formatMoney / formatAmount. */
export function formatMoney(value: string | number | null | undefined): string {
  return Number(value ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 });
}

/** "₹ 1,234.50", or "-" for nothing: the detail page's formatAmount. */
export function formatRupees(value: string | null | undefined): string {
  if (value === null || value === undefined) return "-";
  return `₹ ${formatMoney(value)}`;
}

/** The size shown next to an attachment. */
export function formatBytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** The names of the document types, as the original's detail page showed them. */
export const DOC_TYPE_LABELS: Record<string, string> = {
  TAX_INVOICE: "Tax Invoice",
  APPROVAL_BUDGET: "Approval / Budget Letter",
  PURCHASE_ORDER: "Purchase Order",
  DELIVERY_CHALLAN: "Delivery Challan",
  OTHER: "Other",
  CASH_VOUCHER_BILL: "Bill / Supplementary Document",
};

/**
 * The Basic amount a payment is calculated on: the stored Basic amount of the Payment Advice, exactly as the original reads it
 * (app/api/admin/advice/[id]/route.ts and lib/advice/finance-stage-actions.ts use `basic_amount`; the Advance rule
 * `is_advance ? amount : basic_amount` is out of scope). Null when there is none: the screens then say the Basic amount is
 * unavailable, as the original does for a row without a Basic / GST split.
 */
export function basicAmountOf(row: { basicAmount: string | null }): string | null {
  return row.basicAmount;
}

/** Payable minus total paid, in rupees as a number for display ("remaining"). Null when no payable is saved. */
export function remainingOf(payableAmount: string | null, totalPaid: string): number | null {
  return payableAmount === null ? null : (toPaise(payableAmount) - toPaise(totalPaid)) / 100;
}

/** The original's amount rule for the email text: "1,234.50". */
export const emailMoney = formatMoney;
