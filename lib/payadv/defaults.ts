/**
 * What a new organisation starts with. Pure data: copies of what the original Payment Advice
 * application hard-coded (document counts, the approval pipeline, the TDS list). After the first
 * seed every value is a row the organisation edits in its back office.
 */
import { DEFAULT_TDS_RATES } from "./org-settings";
import { type PaRequestType } from "./permissions";

export interface DocumentRuleTemplate {
  requestType: PaRequestType;
  docType: string;
  label: string;
  minCount: number;
  maxCount: number;
}

/** Document types: TAX_INVOICE, APPROVAL_BUDGET, PURCHASE_ORDER, DELIVERY_CHALLAN, OTHER, CASH_VOUCHER_BILL (one per expense row); refunds: EMAIL_COPY, CANCELLED_CHEQUE, OTHER. */
export const DEFAULT_DOCUMENT_RULES: DocumentRuleTemplate[] = [
  { requestType: "PAYMENT_ADVICE", docType: "TAX_INVOICE", label: "Tax Invoice / Supplementary Document", minCount: 1, maxCount: 1 },
  { requestType: "PAYMENT_ADVICE", docType: "APPROVAL_BUDGET", label: "Approval / Budget Letter", minCount: 0, maxCount: 1 },
  { requestType: "PAYMENT_ADVICE", docType: "PURCHASE_ORDER", label: "Purchase Order", minCount: 0, maxCount: 1 },
  { requestType: "PAYMENT_ADVICE", docType: "DELIVERY_CHALLAN", label: "Delivery Challan", minCount: 0, maxCount: 1 },
  { requestType: "PAYMENT_ADVICE", docType: "OTHER", label: "Other documents", minCount: 0, maxCount: 3 },
  { requestType: "CASH_VOUCHER", docType: "TAX_INVOICE", label: "Tax Invoice / Supplementary Document", minCount: 0, maxCount: 1 },
  { requestType: "CASH_VOUCHER", docType: "APPROVAL_BUDGET", label: "Approval / Budget Letter", minCount: 0, maxCount: 1 },
  { requestType: "CASH_VOUCHER", docType: "CASH_VOUCHER_BILL", label: "Bill for each expense", minCount: 0, maxCount: 10 },
  { requestType: "CASH_VOUCHER", docType: "OTHER", label: "Other documents", minCount: 0, maxCount: 3 },
  { requestType: "REIMBURSEMENT", docType: "TAX_INVOICE", label: "Tax Invoice / Supplementary Document", minCount: 0, maxCount: 1 },
  { requestType: "REIMBURSEMENT", docType: "APPROVAL_BUDGET", label: "Approval / Budget Letter", minCount: 0, maxCount: 1 },
  { requestType: "REIMBURSEMENT", docType: "CASH_VOUCHER_BILL", label: "Bill for each expense", minCount: 0, maxCount: 20 },
  { requestType: "REIMBURSEMENT", docType: "OTHER", label: "Other documents", minCount: 0, maxCount: 5 },
  { requestType: "REFUND", docType: "EMAIL_COPY", label: "Copy of the email / request", minCount: 0, maxCount: 1 },
  { requestType: "REFUND", docType: "CANCELLED_CHEQUE", label: "Cancelled cheque", minCount: 0, maxCount: 1 },
  { requestType: "REFUND", docType: "OTHER", label: "Other documents", minCount: 0, maxCount: 3 },
];

export interface WorkflowStageTemplate {
  kind: "AUTHORITY" | "RECEIVE" | "VERIFY" | "PAYMENT" | "APPROVAL";
  name: string;
}

/** The original pipeline: the chosen authority recommends, then Finance receives, verifies and pays. */
export const DEFAULT_STAGES: Record<PaRequestType, WorkflowStageTemplate[]> = {
  PAYMENT_ADVICE: [
    { kind: "AUTHORITY", name: "Recommending Authority" },
    { kind: "RECEIVE", name: "Received & In Process" },
    { kind: "VERIFY", name: "Verified" },
    { kind: "PAYMENT", name: "Payment" },
  ],
  CASH_VOUCHER: [
    { kind: "AUTHORITY", name: "Recommending Authority" },
    { kind: "RECEIVE", name: "Received & In Process" },
    { kind: "VERIFY", name: "Verified" },
    { kind: "PAYMENT", name: "Payment" },
  ],
  REIMBURSEMENT: [
    { kind: "AUTHORITY", name: "Recommending Authority" },
    { kind: "RECEIVE", name: "Received & In Process" },
    { kind: "VERIFY", name: "Verified" },
    { kind: "PAYMENT", name: "Payment" },
  ],
  REFUND: [{ kind: "AUTHORITY", name: "Recommending Authority" }],
};

export const DEFAULT_OPTION_LISTS: { listKey: string; label: string; values: readonly string[] }[] = [
  { listKey: "TDS_RATE", label: "TDS %", values: DEFAULT_TDS_RATES },
];
