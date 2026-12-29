/**
 * Turns the multipart FormData the refund form posts into the plain object the refund schema expects
 * (pure). Ported from the original's submit and resubmit routes: amounts arrive as text and become
 * numbers (blank = 0), and the uploaded documents arrive as one JSON list.
 */
import { typedNumber } from "@/lib/quotes/strict-number";

const asString = (form: FormData, key: string): string => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/** JSON from a form field; `undefined` when it is not valid JSON (the caller answers "Document details are invalid."). */
export function parseJsonField(text: string, fallback: unknown): unknown {
  try {
    return JSON.parse(text || JSON.stringify(fallback));
  } catch {
    return undefined;
  }
}

/** The editable fields (the ones a resubmission may change). */
export function parseRefundEditableFields(form: FormData) {
  return {
    payeeName: asString(form, "payeeName"),
    payeeAddress: asString(form, "payeeAddress"),
    payeeContactPerson: asString(form, "payeeContactPerson"),
    payeeContactPhone: asString(form, "payeeContactPhone"),
    payeeEmail: asString(form, "payeeEmail"),
    payeeGstin: asString(form, "payeeGstin"),
    payeeUdyamNumber: asString(form, "payeeUdyamNumber"),
    basicAmount: typedNumber(asString(form, "basicAmount") || 0, 2),
    gstAmount: typedNumber(asString(form, "gstAmount") || 0, 2),
    natureOfExpenditure: asString(form, "natureOfExpenditure"),
    fromDate: asString(form, "fromDate"),
    bankName: asString(form, "bankName"),
    beneficiaryName: asString(form, "beneficiaryName"),
    bankAccountNo: asString(form, "bankAccountNo"),
    bankIfsc: asString(form, "bankIfsc"),
    enclosures: asString(form, "enclosures"),
    specialRemarks: asString(form, "specialRemarks"),
  };
}

/** A new refund: the submitter's details plus the editable fields. `documents` is the already parsed list. */
export function parseRefundSubmitFields(form: FormData, documents: unknown) {
  return {
    submittedByName: asString(form, "submittedByName"),
    submittedByEmail: asString(form, "submittedByEmail"),
    submittedByDepartment: asString(form, "submittedByDepartment"),
    branch: asString(form, "branch"),
    recommendingAuthority: asString(form, "recommendingAuthority"),
    ...parseRefundEditableFields(form),
    documents,
  };
}

/** The optional authority id the form sends when the typed name matches one authority exactly. */
export const parseRecommendingAuthorityId = (form: FormData): string | null => asString(form, "recommendingAuthorityId").trim() || null;

/** The stored documents the submitter keeps when resubmitting: a JSON list of whole numbers. `undefined` when invalid. */
export function parseKeepIndexes(form: FormData): number[] | undefined {
  const keep = parseJsonField(asString(form, "keepDocuments"), []);
  return Array.isArray(keep) && keep.every((index) => Number.isInteger(index)) ? (keep as number[]) : undefined;
}

export const parseDocumentsField = (form: FormData): unknown => parseJsonField(asString(form, "documents"), []);
