/**
 * The words of the Purchase notices that are sent when something happens (a goods receipt is accepted, an inspection fails), as plain functions so the writers and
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
