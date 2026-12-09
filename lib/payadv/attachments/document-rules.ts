/**
 * Attachment-count rules (pure). What a request may carry is a set of rows an organisation edits
 * (pa_document_rules): per request type and document type, a minimum and a maximum number of files.
 * The original hard-coded these (one Tax Invoice, up to 3 "Other" files ...); here they are input.
 */
import { DEFAULT_DOCUMENT_RULES } from "../defaults";
import type { PaRequestType } from "../permissions";

/** A row of pa_document_rules (only the columns the rules need). `requestType` lets a caller pass an organisation's whole table. */
export interface DocumentRuleRow {
  docType: string;
  minCount: number;
  maxCount: number;
  label?: string;
  requestType?: string;
}

/** Counts of files per document type. */
export type DocCounts = Partial<Record<string, number>>;

/** Short names of the document types the original knows, used when a rule row carries no label. */
export const DOC_TYPE_NAMES: Record<string, string> = {
  TAX_INVOICE: "Tax Invoice",
  APPROVAL_BUDGET: "Approval / Budget Letter",
  PURCHASE_ORDER: "Purchase Order",
  DELIVERY_CHALLAN: "Delivery Challan",
  OTHER: "Other",
  CASH_VOUCHER_BILL: "Cash Voucher bill",
  EMAIL_COPY: "Copy of the email / request",
  CANCELLED_CHEQUE: "Cancelled cheque",
};

/** The rows of one request type (rows with no `requestType` are taken as already filtered). */
export function rulesForRequestType(rules: readonly DocumentRuleRow[], requestType: PaRequestType | string): DocumentRuleRow[] {
  return rules.filter((rule) => rule.requestType === undefined || rule.requestType === requestType);
}

/** The rules a new organisation starts with, for one request type (the original's counts). Mostly for tests and previews. */
export function defaultRulesFor(requestType: PaRequestType): DocumentRuleRow[] {
  return DEFAULT_DOCUMENT_RULES.filter((rule) => rule.requestType === requestType).map((rule) => ({
    requestType: rule.requestType,
    docType: rule.docType,
    label: rule.label,
    minCount: rule.minCount,
    maxCount: rule.maxCount,
  }));
}

export function ruleFor(rules: readonly DocumentRuleRow[], docType: string): DocumentRuleRow | undefined {
  return rules.find((rule) => rule.docType === docType);
}

/** The most files of this document type a request may carry (0 when the type is not allowed at all). */
export function maxCountFor(rules: readonly DocumentRuleRow[], docType: string): number {
  return ruleFor(rules, docType)?.maxCount ?? 0;
}

/** Counts uploaded files per document type. */
export function countByDocType(uploads: readonly { docType: string }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const upload of uploads) counts[upload.docType] = (counts[upload.docType] ?? 0) + 1;
  return counts;
}

const labelOf = (rule: DocumentRuleRow) => rule.label?.trim() || DOC_TYPE_NAMES[rule.docType] || rule.docType;
const shortName = (rule: DocumentRuleRow) => DOC_TYPE_NAMES[rule.docType] ?? labelOf(rule);
const files = (n: number) => (n === 1 ? "one file" : `${n} files`);

function tooManyMessage(rule: DocumentRuleRow): string {
  if (rule.docType === "OTHER") return `At most ${rule.maxCount} "Other" files are allowed.`;
  if (rule.docType === "CASH_VOUCHER_BILL") return `At most ${rule.maxCount} Cash Voucher bill files are allowed.`;
  if (rule.maxCount === 1) return `Only one ${shortName(rule)} file is allowed.`;
  return `At most ${rule.maxCount} ${shortName(rule)} files are allowed.`;
}

function notAllowedMessage(docType: string, rules: readonly DocumentRuleRow[]): string {
  if (docType === "CASH_VOUCHER_BILL") return "Cash Voucher bill attachments are available only for Cash Voucher expenses.";
  // Name what IS allowed (the main documents; "Other" and per-expense bills are implied).
  const allowed = rules.filter((rule) => rule.maxCount > 0 && rule.docType !== "OTHER" && rule.docType !== "CASH_VOUCHER_BILL").map(labelOf);
  if (allowed.length === 0) return `${DOC_TYPE_NAMES[docType] ?? docType} attachments are not allowed here.`;
  const list = allowed.length === 1 ? allowed[0] : `${allowed.slice(0, -1).join(", ")} and ${allowed[allowed.length - 1]}`;
  return `Only ${list} attachments are allowed.`;
}

function missingMessage(rule: DocumentRuleRow): string {
  const detail = rule.minCount === rule.maxCount ? `exactly ${files(rule.minCount)}` : `at least ${files(rule.minCount)}`;
  return `${labelOf(rule)} is a mandatory attachment (${detail}).`;
}

/**
 * Checks the files of a submission against the organisation's rules for its request type. Returns the
 * first problem as a sentence for the person, or null when all is well.
 *
 * - `counts`: new files per document type (see countByDocType).
 * - `existingCounts`: files a resubmission keeps from the earlier submission; they count towards the
 *   minimum and the maximum.
 * - Order of checks, as in the original: too many files of a type, then a type the request may not carry,
 *   then a required type that is missing.
 * - The per-expense Cash Voucher bills are matched to their rows by validateCashVoucherBillUploads.
 */
export function validateAttachmentCounts(input: {
  rules: readonly DocumentRuleRow[];
  requestType?: PaRequestType | string;
  counts: DocCounts;
  existingCounts?: DocCounts;
}): string | null {
  const rules = input.requestType ? rulesForRequestType(input.rules, input.requestType) : [...input.rules];
  const total = (docType: string) => (input.counts[docType] ?? 0) + (input.existingCounts?.[docType] ?? 0);
  const order = Object.keys(DOC_TYPE_NAMES);
  const rank = (docType: string) => {
    const i = order.indexOf(docType);
    return i === -1 ? order.length : i;
  };
  const sorted = [...rules].sort((a, b) => rank(a.docType) - rank(b.docType));

  for (const rule of sorted) {
    if (rule.maxCount > 0 && total(rule.docType) > rule.maxCount) return tooManyMessage(rule);
  }
  const uploadedTypes = Object.keys(input.counts).filter((docType) => (input.counts[docType] ?? 0) > 0).sort((a, b) => rank(a) - rank(b));
  for (const docType of uploadedTypes) {
    const rule = ruleFor(rules, docType);
    if (!rule || rule.maxCount <= 0) return notAllowedMessage(docType, rules);
  }
  for (const rule of sorted) {
    if (rule.minCount > 0 && total(rule.docType) < rule.minCount) return missingMessage(rule);
  }
  return null;
}
