/**
 * The words of the Purchase notices that are sent when something happens (a goods receipt is accepted), as plain functions so the writers and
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
