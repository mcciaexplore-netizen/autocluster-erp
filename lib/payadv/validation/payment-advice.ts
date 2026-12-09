/**
 * The submitter's form for a Payment Advice (NEFT), a Cash Voucher and a Staff Reimbursement (Cash or
 * Online): ONE schema, as in the original, switched by `paymentMode` and `isReimbursement`. Shared by
 * the browser (react-hook-form + zodResolver) and the server action, so validation can never drift.
 *
 * Everything the original hard-coded for one organisation is an input here: the branch and department
 * lists, the expense-row limits and the clock ("today"). Advance Payment is not part of this module.
 */
import { z } from "zod";
import { OTHERS_DEPARTMENT_OPTION } from "../staff-autofill";
import type { PaRequestType } from "../permissions";
import {
  GSTIN_RE,
  IFSC_RE,
  PHONE_RE,
  calculateCashVoucherTotal,
  isFutureDateString,
  optionalDateString,
  optionalNumber,
  optionalTrimmed,
  paymentModeSchema,
  pastOrTodayDateString,
  requiredTrimmed,
  resolveToday,
  type PaymentMode,
  type TodaySource,
} from "./common";

export { GSTIN_RE, calculateCashVoucherTotal, OTHERS_DEPARTMENT_OPTION };
export { paymentModeSchema, type PaymentMode };

/** The document types the original asks for. An organisation's rows (pa_document_rules) say how many of each; see attachments/document-rules.ts. */
export const DOC_TYPES = ["TAX_INVOICE", "APPROVAL_BUDGET", "PURCHASE_ORDER", "DELIVERY_CHALLAN", "OTHER", "CASH_VOUCHER_BILL"] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const VENDOR_REQUEST_MSME_STATUSES = ["MICRO", "SMALL", "MEDIUM", "NOT_REGISTERED", "UNKNOWN"] as const;
export const VENDOR_REQUEST_MSME_DOCUMENT_TYPES = ["UDYAM_CERTIFICATE", "NON_MSME_DECLARATION"] as const;

/**
 * Free-text description + amount line item: the Cash Voucher's / Reimbursement's "Nature of
 * Expenditure" rows.
 */
const amountLineItemSchema = z.object({
  description: requiredTrimmed("Nature of expenditure is required"),
  amount: z.number().positive("Each expenditure amount must be greater than 0").multipleOf(0.01, "Each expenditure amount can have at most 2 decimal places"),
});

export const cashVoucherItemSchema = amountLineItemSchema.extend({
  // New rows have a registered hidden ID input whose browser value is "";
  // historical/edit rows carry a real UUID. Normalize the new-row sentinel
  // instead of rejecting an otherwise valid Cash Voucher before submit.
  id: z.union([z.literal("").transform(() => undefined), z.string().uuid()]).optional(),
  clientKey: z.string().uuid(),
  billNo: optionalTrimmed(),
  billDate: optionalDateString(),
});
export type CashVoucherItem = z.infer<typeof cashVoucherItemSchema>;

/** The expense-row limits of an organisation (org settings maxCashVoucherRows / maxReimbursementRows; the original had 10 and 20). */
export interface ExpenseRowLimits {
  maxCashVoucherRows: number;
  maxReimbursementRows: number;
}

/** How many expense rows (each with its own bill) one submission may carry: the Cash Voucher's limit, or the Reimbursement's. */
export function maxExpensesFor(isReimbursement: boolean, limits: ExpenseRowLimits): number {
  return isReimbursement ? limits.maxReimbursementRows : limits.maxCashVoucherRows;
}

/** The department dropdown: the organisation's departments followed by the "OTHERS" option (free text), listed once. */
export function departmentOptionsWithOthers(departments: readonly string[]): string[] {
  return [...departments.filter((name) => name !== OTHERS_DEPARTMENT_OPTION), OTHERS_DEPARTMENT_OPTION];
}

export interface PaymentAdviceSchemaOptions {
  /** The organisation's branch names (pa_branches). Empty list = the form has no branch question. */
  branches: readonly string[];
  /** The organisation's department names (pa_departments). The "OTHERS" free-text option is added automatically. */
  departments: readonly string[];
  limits: ExpenseRowLimits;
  /** Today in India (YYYY-MM-DD), or a function returning it. Needed for the "date cannot be in the future" rules. */
  today: TodaySource;
}

/** Which request type a filled-in form is. A Reimbursement is flagged by `isReimbursement`; otherwise the payment mode decides. */
export function requestTypeOf(values: { paymentMode: PaymentMode; isReimbursement?: boolean | null }): Exclude<PaRequestType, "REFUND"> {
  if (values.isReimbursement) return "REIMBURSEMENT";
  return values.paymentMode === "CASH" ? "CASH_VOUCHER" : "PAYMENT_ADVICE";
}

/**
 * Builds the form schema for one organisation. Fields the submitter fills in on the form and on the
 * "correct and resubmit" form.
 */
export function buildPaymentAdviceSchema(options: PaymentAdviceSchemaOptions) {
  const { branches, limits } = options;
  const departmentOptions = new Set(departmentOptionsWithOthers(options.departments));
  const branchSet = new Set(branches);

  return z
    .object({
      // Section 1: submitter
      submittedByName: requiredTrimmed("Your name is required"),
      submittedByEmail: z.string().trim().email("Enter a valid email"),
      submittedByDepartmentOption: z
        .string({ error: "Select your department" })
        .refine((value) => departmentOptions.has(value), "Select your department"),
      submittedByDepartment: requiredTrimmed("Enter your department"),
      branch: z
        .string({ error: "Select your branch" })
        .optional()
        .refine((value) => branchSet.size === 0 || (value !== undefined && branchSet.has(value)), "Select your branch"),
      recommendingAuthorityId: z.string().uuid("Select a recommending authority"),

      // Section 2: payee
      vendorId: z.string().uuid().optional(),
      // Set instead of vendorId when the submitter used "Can't find your vendor? Request to add them."
      // payeeName / payeeAddress / payeeGstin below are reused directly as the requested vendor's own
      // name / address / GSTIN, so only the vendor-request-specific extras live here.
      isNewVendorRequest: z.boolean().default(false),
      // Mandatory when isNewVendorRequest is true (enforced in the superRefine): the app sends the MSME
      // request email itself, so a real vendor email is required to send to.
      vendorRequestVendorEmail: optionalTrimmed().pipe(z.string().email("Enter a valid vendor email").optional()),
      vendorRequestMsmeStatus: z.enum(VENDOR_REQUEST_MSME_STATUSES).default("UNKNOWN"),
      // Populated client-side only after a successful "Send Email", carried through to the server like the MSME document fields below.
      vendorRequestMsmeEmailSentAt: optionalTrimmed(),
      vendorRequestMsmeEmailMessageId: optionalTrimmed(),
      // Populated client-side only after the optional MSME document has been uploaded direct-to-Blob. NOT
      // yet verified at this point: the server re-verifies pathname/url/size against Blob storage.
      vendorRequestMsmeDocumentUrl: optionalTrimmed().pipe(z.string().url().optional()),
      vendorRequestMsmeDocumentPathname: optionalTrimmed(),
      vendorRequestMsmeDocumentFileName: optionalTrimmed(),
      vendorRequestMsmeDocumentSizeBytes: z.number().int().positive().optional(),
      vendorRequestMsmeDocumentType: z.enum(VENDOR_REQUEST_MSME_DOCUMENT_TYPES).optional(),
      payeeName: requiredTrimmed("Payee / company name is required"),
      payeeAddress: optionalTrimmed(),
      payeeContactPerson: optionalTrimmed(),
      payeeContactPhone: optionalTrimmed().pipe(z.string().regex(PHONE_RE, "Enter a 10-digit phone, optionally +91-prefixed").optional()),
      payeeEmail: optionalTrimmed().pipe(z.string().email("Enter a valid email").optional()),
      payeeGstin: optionalTrimmed().pipe(z.string().toUpperCase().regex(GSTIN_RE, "Enter a valid 15-character GSTIN").optional()),
      payeeUdyamNumber: optionalTrimmed(),

      // Section 3: bill & reference. Optional at the object-shape level (a Cash Voucher has no vendor bill);
      // required / validated for a NEFT Payment Advice in the superRefine below.
      billNo: optionalTrimmed(),
      billDate: optionalDateString(),
      poNumber: optionalTrimmed(),
      poDate: optionalDateString(),
      deliveryChallanNo: optionalTrimmed(),
      deliveryChallanDate: optionalDateString(),
      amount: z.number().positive("Amount must be greater than 0").multipleOf(0.01, "Amount can have at most 2 decimal places"),
      // Basic/GST split: NEFT only. Optional at the object-shape level since Cash never submits either;
      // required / validated for NEFT in the superRefine (gstAmount may legitimately be 0, so it can't just be "truthy required").
      basicAmount: optionalNumber("Basic Amount can have at most 2 decimal places"),
      gstAmount: optionalNumber("GST Amount can have at most 2 decimal places"),
      natureOfExpenditure: optionalTrimmed(),
      cashVoucherItems: z.array(cashVoucherItemSchema).default([]),

      // Reimbursement: the Cash Payment Voucher layout (expense line items, the submitter as payee) with a
      // Cash / Online choice. Cash is stored as a Cash request, Online as a NEFT request with line items and
      // bank details but no vendor / Basic-GST split / Tax Invoice.
      isReimbursement: z.boolean().default(false),

      // Section 4: payment mode
      paymentMode: paymentModeSchema,
      bankAccountNo: optionalTrimmed(),
      bankIfsc: optionalTrimmed().pipe(z.string().toUpperCase().regex(IFSC_RE, "Enter a valid IFSC code").optional()),
      beneficiaryName: optionalTrimmed(),
      bankName: optionalTrimmed(),
      // Set client-side only when invoice auto-fill detects that the invoice's own printed bank details
      // contradict the vendor's known account (which always wins for what is actually saved above).
      bankDetailsMismatch: z.boolean().default(false),

      // Section 5: enclosures & remarks
      enclosures: optionalTrimmed(),
      specialRemarks: optionalTrimmed(),

      // Header
      formDate: pastOrTodayDateString("Form date cannot be in the future", options.today),
    })
    .superRefine((data, ctx) => {
      const today = resolveToday(options.today);

      if (data.submittedByDepartmentOption !== OTHERS_DEPARTMENT_OPTION && data.submittedByDepartment !== data.submittedByDepartmentOption) {
        ctx.addIssue({ code: "custom", path: ["submittedByDepartmentOption"], message: "Select your department" });
      }

      // isNewVendorRequest isn't NEFT-specific (the "Request to add vendor" toggle is available for Cash
      // Voucher too): a vendor email is required to send the MSME request email to, regardless of payment mode.
      if (data.isNewVendorRequest && !data.vendorRequestVendorEmail) {
        ctx.addIssue({ code: "custom", path: ["vendorRequestVendorEmail"], message: "Vendor email is required" });
      }

      // A regular NEFT Payment Advice (not a Reimbursement).
      const neftVendorFlow = data.paymentMode === "NEFT" && !data.isReimbursement;

      if (neftVendorFlow) {
        // It must name a real vendor selected from the list: free-text payee names are not accepted, UNLESS
        // the submitter used "Request to add" (isNewVendorRequest). This only enforces presence; that a
        // supplied vendorId is a real, active vendor OF THIS ORGANISATION is checked server-side.
        if (!data.vendorId && !data.isNewVendorRequest) {
          ctx.addIssue({
            code: "custom",
            path: ["payeeName"],
            message: "Select a vendor from the list, or use \"Request to add\" if it's genuinely not there yet",
          });
        }
        if (!data.enclosures) {
          ctx.addIssue({ code: "custom", path: ["enclosures"], message: "Enclosures are required" });
        }
        if (!data.specialRemarks) {
          ctx.addIssue({ code: "custom", path: ["specialRemarks"], message: "Special Remarks are required" });
        }
        // Bank details: required for a regular NEFT submission; optional for an Online reimbursement.
        if (!data.bankAccountNo) {
          ctx.addIssue({ code: "custom", path: ["bankAccountNo"], message: "Bank A/c No. is required for NEFT" });
        }
        if (!data.bankIfsc) {
          ctx.addIssue({ code: "custom", path: ["bankIfsc"], message: "IFSC Code is required for NEFT" });
        }
        if (!data.beneficiaryName) {
          ctx.addIssue({ code: "custom", path: ["beneficiaryName"], message: "Beneficiary Name is required for NEFT" });
        }
        if (!data.bankName) {
          ctx.addIssue({ code: "custom", path: ["bankName"], message: "Bank Name is required for NEFT" });
        }
      }

      // Bill & Reference.
      if (neftVendorFlow && !data.billNo) {
        ctx.addIssue({ code: "custom", path: ["billNo"], message: "Bill number is required" });
      }
      if (neftVendorFlow && !data.billDate) {
        ctx.addIssue({ code: "custom", path: ["billDate"], message: "Bill date is required" });
      } else if (data.billDate && isFutureDateString(data.billDate, today)) {
        ctx.addIssue({ code: "custom", path: ["billDate"], message: "Bill date cannot be in the future" });
      }

      if (neftVendorFlow) {
        if (!data.payeeAddress) {
          ctx.addIssue({ code: "custom", path: ["payeeAddress"], message: "Payee address is required" });
        }
        if (!data.natureOfExpenditure) {
          ctx.addIssue({ code: "custom", path: ["natureOfExpenditure"], message: "Nature of expenditure is required" });
        }
        if (data.basicAmount === undefined || data.basicAmount <= 0) {
          ctx.addIssue({ code: "custom", path: ["basicAmount"], message: "Basic Amount is required" });
        }
        if (data.gstAmount === undefined) {
          ctx.addIssue({ code: "custom", path: ["gstAmount"], message: "GST Amount is required - enter 0 if GST is not applicable" });
        } else if (data.gstAmount < 0) {
          ctx.addIssue({ code: "custom", path: ["gstAmount"], message: "GST Amount cannot be negative" });
        }
        if (data.basicAmount !== undefined && data.gstAmount !== undefined && data.gstAmount >= 0) {
          const computedTotal = (Math.round(data.basicAmount * 100) + Math.round(data.gstAmount * 100)) / 100;
          if (Math.round(data.amount * 100) !== Math.round(computedTotal * 100)) {
            ctx.addIssue({ code: "custom", path: ["amount"], message: "Total does not match Basic Amount + GST Amount" });
          }
        }
      }

      if (data.paymentMode === "CASH" || data.isReimbursement) {
        if (data.cashVoucherItems.length === 0) {
          ctx.addIssue({ code: "custom", path: ["cashVoucherItems"], message: "Add at least one expenditure line item" });
        }
        const maxExpenses = maxExpensesFor(data.isReimbursement, limits);
        if (data.cashVoucherItems.length > maxExpenses) {
          ctx.addIssue({ code: "custom", path: ["cashVoucherItems"], message: `Maximum ${maxExpenses} expenses per submission` });
        }
        data.cashVoucherItems.forEach((item, index) => {
          if (item.billDate && isFutureDateString(item.billDate, today)) {
            ctx.addIssue({ code: "custom", path: ["cashVoucherItems", index, "billDate"], message: "Bill date cannot be in the future" });
          }
        });
        const computedTotal = calculateCashVoucherTotal(data.cashVoucherItems);
        if (computedTotal <= 0) {
          ctx.addIssue({ code: "custom", path: ["cashVoucherItems"], message: "Cash voucher total must be greater than 0" });
        }
        if (Math.round(data.amount * 100) !== Math.round(computedTotal * 100)) {
          ctx.addIssue({ code: "custom", path: ["amount"], message: "Cash voucher total does not match the submitted amount" });
        }
      }
    });
}

export type PaymentAdviceSchema = ReturnType<typeof buildPaymentAdviceSchema>;
export type PaymentAdviceFormInput = z.input<PaymentAdviceSchema>;
export type PaymentAdviceFormValues = z.output<PaymentAdviceSchema>;
