/**
 * Starting values of the request forms, the posted form, and the confirmation summary (pure).
 * The new form starts from the signed-in person's own details; a correction starts from the saved request.
 */
import type { PaRequest } from "../../../db/schema-payadv";
import type { UploadedAttachment } from "../attachments/client-upload";
import { resolveStaffBranch, resolveStaffDepartment, type SubmitterPrefill } from "../staff-autofill";
import type { SubmissionSummary } from "../submission-summary";
import type { PaymentAdviceFormInput, PaymentAdviceFormValues } from "../validation/payment-advice";
import type { FormRequestType } from "./config";

/** A cash-voucher expense row as the form edits it (the amount is empty until typed). */
export function blankExpenseRow(clientKey: string): NonNullable<PaymentAdviceFormInput["cashVoucherItems"]>[number] {
  return { clientKey, billNo: "", billDate: undefined, description: "", amount: undefined as unknown as number };
}

/**
 * The form's default values. Form Date is system-controlled (today in India), so a prefill can never
 * override it. A Cash Voucher and a Reimbursement start with one blank expense row and the Cash mode.
 */
export function initialFormValues(input: {
  type: FormRequestType;
  departments: readonly string[];
  today: string;
  prefill?: Partial<PaymentAdviceFormInput>;
  newKey: () => string;
}): PaymentAdviceFormInput {
  const usesRows = input.type !== "PAYMENT_ADVICE";
  const prefill = input.prefill ?? {};
  const department = prefill.submittedByDepartment;
  const option = department ? resolveStaffDepartment(department, input.departments)?.option : undefined;
  return {
    submittedByDepartmentOption: option,
    paymentMode: usesRows ? "CASH" : "NEFT",
    cashVoucherItems: usesRows ? [blankExpenseRow(input.newKey())] : [],
    isReimbursement: input.type === "REIMBURSEMENT",
    ...prefill,
    formDate: input.today,
  } as PaymentAdviceFormInput;
}

/** The signed-in person's own details as form values (a new request). */
export function submitterPrefillValues(prefill: SubmitterPrefill | undefined): Partial<PaymentAdviceFormInput> {
  if (!prefill) return {};
  const values: Partial<PaymentAdviceFormInput> = {};
  if (prefill.submittedByName) values.submittedByName = prefill.submittedByName;
  if (prefill.submittedByEmail) values.submittedByEmail = prefill.submittedByEmail;
  if (prefill.submittedByDepartment) values.submittedByDepartment = prefill.submittedByDepartment;
  if (prefill.branch) values.branch = prefill.branch;
  if (prefill.recommendingAuthorityId) values.recommendingAuthorityId = prefill.recommendingAuthorityId;
  return values;
}

type EditRow = Pick<
  PaRequest,
  | "requestType" | "submittedByName" | "submittedByEmail" | "submittedByDepartment" | "branch" | "recommendingAuthorityId"
  | "vendorId" | "pendingVendorRequestId" | "payeeName" | "payeeAddress" | "payeeContactPerson" | "payeeContactPhone" | "payeeEmail"
  | "payeeGstin" | "payeeUdyamNumber" | "billNo" | "billDate" | "poNumber" | "poDate" | "deliveryChallanNo" | "deliveryChallanDate"
  | "amount" | "basicAmount" | "gstAmount" | "natureOfExpenditure" | "paymentMode" | "bankAccountNo" | "bankIfsc" | "beneficiaryName"
  | "bankName" | "enclosures" | "specialRemarks" | "formDate"
>;

export interface EditItemRow {
  id: string;
  billNo: string | null;
  billDate: string | null;
  description: string;
  amount: string;
}

export interface EditVendorRequest {
  requestedVendorEmail: string;
  msmeStatus: string | null;
}

/**
 * What a correction form starts with: everything on the saved request. A NEFT request that still has a
 * pending "please add this vendor" request starts in that mode (name, address and GSTIN are the requested
 * vendor's own), so the submitter does not have to ask again. The branch only counts while it is still one of
 * the organisation's branches; a Payment Advice saved before the Basic/GST split keeps those two blank.
 */
export function prefillFromRequest(
  row: EditRow,
  items: readonly EditItemRow[],
  options: { branches: readonly string[]; vendorRequest?: EditVendorRequest | null },
): Partial<PaymentAdviceFormInput> {
  const values: Partial<PaymentAdviceFormInput> = {
    submittedByName: row.submittedByName,
    submittedByEmail: row.submittedByEmail,
    submittedByDepartment: row.submittedByDepartment,
    branch: resolveStaffBranch(row.branch, options.branches) ?? undefined,
    recommendingAuthorityId: row.recommendingAuthorityId,
    vendorId: row.vendorId ?? undefined,
    payeeName: row.payeeName,
    payeeAddress: row.payeeAddress,
    payeeContactPerson: row.payeeContactPerson ?? undefined,
    payeeContactPhone: row.payeeContactPhone ?? undefined,
    payeeEmail: row.payeeEmail ?? undefined,
    payeeGstin: row.payeeGstin ?? undefined,
    payeeUdyamNumber: row.payeeUdyamNumber ?? undefined,
    billNo: row.billNo,
    billDate: row.billDate,
    poNumber: row.poNumber ?? undefined,
    poDate: row.poDate ?? undefined,
    deliveryChallanNo: row.deliveryChallanNo ?? undefined,
    deliveryChallanDate: row.deliveryChallanDate ?? undefined,
    amount: Number(row.amount),
    basicAmount: row.basicAmount !== null ? Number(row.basicAmount) : undefined,
    gstAmount: row.gstAmount !== null ? Number(row.gstAmount) : undefined,
    natureOfExpenditure: row.natureOfExpenditure,
    cashVoucherItems: items.map((item) => ({
      id: item.id,
      clientKey: item.id,
      billNo: item.billNo ?? undefined,
      billDate: item.billDate ?? undefined,
      description: item.description,
      amount: Number(item.amount),
    })),
    isReimbursement: row.requestType === "REIMBURSEMENT",
    paymentMode: row.paymentMode as "NEFT" | "CASH",
    bankAccountNo: row.bankAccountNo ?? undefined,
    bankIfsc: row.bankIfsc ?? undefined,
    beneficiaryName: row.beneficiaryName ?? undefined,
    bankName: row.bankName ?? undefined,
    enclosures: row.enclosures ?? undefined,
    specialRemarks: row.specialRemarks ?? undefined,
    formDate: row.formDate,
  };
  if (row.pendingVendorRequestId && !row.vendorId && options.vendorRequest) {
    values.isNewVendorRequest = true;
    values.vendorRequestVendorEmail = options.vendorRequest.requestedVendorEmail;
    const status = options.vendorRequest.msmeStatus;
    if (status === "MICRO" || status === "SMALL" || status === "MEDIUM" || status === "NOT_REGISTERED" || status === "UNKNOWN") values.vendorRequestMsmeStatus = status;
  }
  return values;
}

/**
 * The browser's post: every form value as text (as the original sends it), the expense rows as JSON, and the list of
 * files already uploaded to storage. Empty values are left out; the server fills in the blanks.
 */
export function buildFormData(values: PaymentAdviceFormValues, uploads: readonly UploadedAttachment[]): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null) continue;
    if (key === "cashVoucherItems") continue;
    formData.append(key, String(value));
  }
  formData.append("cashVoucherItems", JSON.stringify(values.cashVoucherItems));
  formData.append("uploadedAttachments", JSON.stringify(uploads));
  return formData;
}

/** The nature of expenditure as the request stores it: the expense rows joined, or the typed text. */
export function natureOfExpenditureOf(values: Pick<PaymentAdviceFormValues, "paymentMode" | "isReimbursement" | "cashVoucherItems" | "natureOfExpenditure">): string {
  return values.paymentMode === "CASH" || values.isReimbursement ? values.cashVoucherItems.map((item) => item.description).join("; ") : (values.natureOfExpenditure ?? "");
}

/** What the confirmation page shows right after submitting (handed over through the browser's session storage). */
export function buildSubmissionSummary(input: {
  requestType: FormRequestType;
  values: PaymentAdviceFormValues;
  response: { id: string; serialNo: string; cashVoucherNo: string | null; authorityToken: string; authorityName: string };
}): SubmissionSummary {
  const { values, response } = input;
  return {
    id: response.id,
    serialNo: response.serialNo,
    cashVoucherNo: response.cashVoucherNo ?? null,
    requestType: input.requestType,
    payeeName: values.payeeName,
    amount: values.amount,
    billNo: values.billNo ?? "",
    paymentMode: values.paymentMode,
    submittedByName: values.submittedByName,
    submittedByDepartment: values.submittedByDepartment,
    branch: values.branch ?? "",
    natureOfExpenditure: natureOfExpenditureOf(values),
    authorityToken: response.authorityToken,
    authorityName: response.authorityName,
  };
}
