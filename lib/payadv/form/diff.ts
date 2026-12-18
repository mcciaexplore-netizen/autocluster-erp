/**
 * What a resubmission changed (pure). The audit row of a resubmission lists the fields the submitter changed, so
 * Finance and the authority can see at a glance what was corrected after a send-back. Values are compared as the
 * database would hold them: blank and missing are the same, and money compares as a number, not as text.
 */
import Decimal from "decimal.js";

/** The request columns a submitter can change, with the name shown in the audit trail. */
export const CHANGEABLE_FIELDS: ReadonlyArray<{ key: string; label: string; money?: boolean }> = [
  { key: "submittedByName", label: "Submitted by" },
  { key: "submittedByEmail", label: "Submitter email" },
  { key: "submittedByDepartment", label: "Department" },
  { key: "branch", label: "Branch" },
  { key: "recommendingAuthorityId", label: "Recommending authority" },
  { key: "vendorId", label: "Vendor" },
  { key: "payeeName", label: "Payee name" },
  { key: "payeeAddress", label: "Payee address" },
  { key: "payeeEmail", label: "Payee email" },
  { key: "payeeContactPerson", label: "Contact person" },
  { key: "payeeContactPhone", label: "Contact phone" },
  { key: "payeeGstin", label: "GSTIN" },
  { key: "payeeUdyamNumber", label: "Udyam number" },
  { key: "poNumber", label: "PO number" },
  { key: "poDate", label: "PO date" },
  { key: "deliveryChallanNo", label: "Delivery challan number" },
  { key: "deliveryChallanDate", label: "Delivery challan date" },
  { key: "billNo", label: "Bill number" },
  { key: "billDate", label: "Bill date" },
  { key: "amount", label: "Amount", money: true },
  { key: "basicAmount", label: "Basic amount", money: true },
  { key: "gstAmount", label: "GST amount", money: true },
  { key: "natureOfExpenditure", label: "Nature of expenditure" },
  { key: "enclosures", label: "Enclosures" },
  { key: "specialRemarks", label: "Special remarks" },
  { key: "bankAccountNo", label: "Bank account number" },
  { key: "bankIfsc", label: "IFSC code" },
  { key: "beneficiaryName", label: "Beneficiary name" },
  { key: "bankName", label: "Bank name" },
];

const text = (value: unknown): string => (value === null || value === undefined ? "" : String(value).trim());

function sameValue(a: unknown, b: unknown, money: boolean | undefined): boolean {
  const x = text(a);
  const y = text(b);
  if (money && x !== "" && y !== "") {
    try {
      return new Decimal(x).equals(new Decimal(y));
    } catch {
      return x === y;
    }
  }
  return x === y;
}

/** Names of the fields whose value differs between the saved request and the corrected one. */
export function changedFieldLabels(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return CHANGEABLE_FIELDS.filter((field) => !sameValue(before[field.key], after[field.key], field.money)).map((field) => field.label);
}

export interface ItemLike {
  description: string;
  amount: string | number;
  billNo?: string | null;
  billDate?: string | null;
}

/** True when the expense rows differ (description, amount, bill number or bill date, in order). */
export function itemsChanged(before: readonly ItemLike[], after: readonly ItemLike[]): boolean {
  if (before.length !== after.length) return true;
  return before.some((row, index) => {
    const next = after[index];
    return text(row.description) !== text(next.description) || !sameValue(row.amount, next.amount, true) || text(row.billNo) !== text(next.billNo) || text(row.billDate) !== text(next.billDate);
  });
}
