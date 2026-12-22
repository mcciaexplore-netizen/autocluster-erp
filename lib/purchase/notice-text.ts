/**
 * The words of the Purchase notices that are sent when something happens (a goods receipt is accepted, an inspection fails, a vendor agreement is about to end), as plain functions so the writers and
 * the tests use the same text. The notices go to the Attendance bell.
 */
import { formatINR } from "@/lib/pricing";

/** Told to Accounts when Store accepts a goods receipt into stock. */
export function grnAcceptedNotice(x: { grnNo: string; vendor: string; valuePaise: number; poNo: string | null }): { title: string; body: string } {
  return {
    title: `Goods received: ${x.grnNo}`,
    body: `Goods from ${x.vendor} worth ${formatINR(x.valuePaise)} before tax were accepted${x.poNo ? ` against purchase order ${x.poNo}` : " (an emergency receipt, with no purchase order)"}. The vendor's bill can now be checked for payment.`,
  };
}

export type InspectionResult = "FAILED" | "PARTLY";

/** Told to the Purchase desk and the head of the department when a receipt's inspection failed, wholly or partly. */
export function inspectionNotice(x: { grnNo: string; vendor: string; result: InspectionResult; remark: string }): { title: string; body: string } {
  const what = x.result === "FAILED" ? "The goods did not pass inspection" : "Some of the goods did not pass inspection";
  const remark = x.remark.trim();
  return {
    title: x.result === "FAILED" ? `Inspection failed: ${x.grnNo}` : `Inspection partly failed: ${x.grnNo}`,
    body: `${what} (goods from ${x.vendor}).${remark ? ` Remark: ${remark}` : ""}`.slice(0, 480),
  };
}

/** Told to the Purchase desk and the head of the department some days before a vendor's fixed-rate agreement ends. */
export function contractEndingNotice(x: { vendor: string; title: string; daysLeft: number; endsOnText: string }): { title: string; body: string } {
  const when = x.daysLeft <= 0 ? "ends today" : x.daysLeft === 1 ? "ends tomorrow" : `ends in ${x.daysLeft} days`;
  return {
    title: `Agreement ending: ${x.vendor}`,
    body: `The agreement "${x.title}" with ${x.vendor} ${when} (${x.endsOnText}). Renew it or look for another vendor before then.`.slice(0, 480),
  };
}

/** The days Settings > Purchase starts with: agreements are told about 30 days before they end, and again 7 days before (each once, whatever the job's schedule). */
export const DEFAULT_CONTRACT_WARN_DAYS = [30, 7] as const;
/**
 * Which of the two warnings an agreement that ends in `daysLeft` days is at: the second number of days, the first, or null when it is too far off
 * (or already over). The two numbers are Settings > Purchase > Limits; the first is the farther from the end.
 */
export function contractWarning(daysLeft: number, days: readonly [number, number] = DEFAULT_CONTRACT_WARN_DAYS): number | null {
  const [first, second] = days;
  if (daysLeft < 0 || daysLeft > first) return null;
  return daysLeft <= second ? second : first;
}
