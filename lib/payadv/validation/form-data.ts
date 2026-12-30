/**
 * Turns the multipart FormData the request form posts into the plain object paymentAdvice's schema
 * expects. FormData.get() returns null for an absent key, but the schemas expect `string | undefined`;
 * the form's own client omits blank optional fields entirely, so this conversion runs on every real
 * submission. Advance Payment fields are not part of this module.
 */
import { strictDecimal } from "@/lib/quotes/strict-number";

export function str(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  return typeof value === "string" ? value : undefined;
}

/**
 * An amount as a number when it is digits with up to two decimals. Anything else ("0x10", "1e1") goes on as the text it is, so that the schema refuses
 * it: not as NaN, which the optional amounts read as "left empty" and would silently drop (Issue #118).
 */
const typedAmount = (raw: string): number | string => strictDecimal(raw, 2) ?? raw;

function jsonList(raw: string | undefined): unknown {
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function parsePaymentAdviceFormData(formData: FormData) {
  const rawAmount = str(formData, "amount");
  const rawBasicAmount = str(formData, "basicAmount");
  const rawGstAmount = str(formData, "gstAmount");
  const rawVendorRequestMsmeDocumentSizeBytes = str(formData, "vendorRequestMsmeDocumentSizeBytes");
  return {
    submittedByName: str(formData, "submittedByName"),
    submittedByEmail: str(formData, "submittedByEmail"),
    submittedByDepartment: str(formData, "submittedByDepartment"),
    submittedByDepartmentOption: str(formData, "submittedByDepartmentOption"),
    branch: str(formData, "branch"),
    recommendingAuthorityId: str(formData, "recommendingAuthorityId"),
    vendorId: str(formData, "vendorId"),
    isNewVendorRequest: str(formData, "isNewVendorRequest") === "true",
    vendorRequestVendorEmail: str(formData, "vendorRequestVendorEmail"),
    vendorRequestMsmeStatus: str(formData, "vendorRequestMsmeStatus"),
    vendorRequestMsmeEmailSentAt: str(formData, "vendorRequestMsmeEmailSentAt"),
    vendorRequestMsmeEmailMessageId: str(formData, "vendorRequestMsmeEmailMessageId"),
    vendorRequestMsmeDocumentUrl: str(formData, "vendorRequestMsmeDocumentUrl"),
    vendorRequestMsmeDocumentPathname: str(formData, "vendorRequestMsmeDocumentPathname"),
    vendorRequestMsmeDocumentFileName: str(formData, "vendorRequestMsmeDocumentFileName"),
    vendorRequestMsmeDocumentSizeBytes: rawVendorRequestMsmeDocumentSizeBytes ? Number(rawVendorRequestMsmeDocumentSizeBytes) : undefined,
    vendorRequestMsmeDocumentType: str(formData, "vendorRequestMsmeDocumentType"),
    payeeName: str(formData, "payeeName"),
    payeeAddress: str(formData, "payeeAddress"),
    payeeContactPerson: str(formData, "payeeContactPerson"),
    payeeContactPhone: str(formData, "payeeContactPhone"),
    payeeEmail: str(formData, "payeeEmail"),
    payeeGstin: str(formData, "payeeGstin"),
    payeeUdyamNumber: str(formData, "payeeUdyamNumber"),
    billNo: str(formData, "billNo"),
    billDate: str(formData, "billDate"),
    poNumber: str(formData, "poNumber"),
    poDate: str(formData, "poDate"),
    deliveryChallanNo: str(formData, "deliveryChallanNo"),
    deliveryChallanDate: str(formData, "deliveryChallanDate"),
    amount: rawAmount ? typedAmount(rawAmount) : undefined,
    basicAmount: rawBasicAmount ? typedAmount(rawBasicAmount) : undefined,
    gstAmount: rawGstAmount ? typedAmount(rawGstAmount) : undefined,
    natureOfExpenditure: str(formData, "natureOfExpenditure"),
    cashVoucherItems: jsonList(str(formData, "cashVoucherItems")),
    isReimbursement: str(formData, "isReimbursement") === "true",
    paymentMode: str(formData, "paymentMode"),
    bankAccountNo: str(formData, "bankAccountNo"),
    bankIfsc: str(formData, "bankIfsc"),
    beneficiaryName: str(formData, "beneficiaryName"),
    bankName: str(formData, "bankName"),
    bankDetailsMismatch: str(formData, "bankDetailsMismatch") === "true",
    enclosures: str(formData, "enclosures"),
    specialRemarks: str(formData, "specialRemarks"),
    formDate: str(formData, "formDate"),
  };
}
