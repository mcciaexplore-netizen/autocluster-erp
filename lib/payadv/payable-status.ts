/**
 * Whether an item has the saved amount its payment action needs, using only stored values (nothing
 * is recalculated):
 * - NEFT (Payment Advice, or an Online Reimbursement): the saved payable amount from the Arrears/TDS
 *   calculator (basic amount minus TDS);
 * - Cash Voucher (or a Cash Reimbursement): the saved "Bill passed for".
 * The same rule the single-item payment actions and the bulk server checks apply; shared by the bulk
 * screen and the Submissions page.
 */
export function payableIsSet(row: { paymentMode: string; payableAmount: string | null; billPassedFor: string | null }): boolean {
  if (row.paymentMode === "CASH") return row.billPassedFor !== null;
  return row.payableAmount !== null;
}

/** "Payable amount not set" / "Bill passed for not set". */
export function payableNotSetLabel(row: { paymentMode: string }): string {
  return row.paymentMode === "CASH" ? "Bill passed for not set" : "Payable amount not set";
}
