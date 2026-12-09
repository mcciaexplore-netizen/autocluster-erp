/**
 * The Third Party Refund request (zod 4), shared by the browser and the server. The branch list, the
 * document rules (which documents, how many), the file-size limits and today's date are inputs, never
 * constants.
 */
import { z } from "zod";
import { maxCountFor, ruleFor, type DocumentRuleRow } from "../attachments/document-rules";
import { pendingUploadPrefix } from "../attachments/client-upload";
import { GSTIN_RE, IFSC_RE, ISO_DATE_RE, optionalCode, resolveToday, type TodaySource } from "./common";

const MAX_AMOUNT = 99_999_999.99;

const optionalText = (max: number) => z.string().trim().max(max).optional().default("");

/** The document types a refund can carry (the keys of the REFUND rows of pa_document_rules). */
export const REFUND_DOCUMENT_TYPES = ["EMAIL_COPY", "CANCELLED_CHEQUE", "OTHER"] as const;
export type RefundDocumentType = (typeof REFUND_DOCUMENT_TYPES)[number];

const amount = (label: string) =>
  z
    .number({ error: `Enter the ${label}` })
    .finite(`Enter the ${label}`)
    .min(0, `${label} cannot be negative`)
    .max(MAX_AMOUNT, `${label} exceeds the supported limit`)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, `${label} can have at most 2 decimals`);

export interface RefundSchemaOptions {
  /** Today in India (YYYY-MM-DD): the stored request date, which "From Date" may not pass (also the DB check from_date <= request_date). */
  today: TodaySource;
  /** The organisation's branch names. Empty list = no branch question. */
  branches: readonly string[];
  /** The organisation's REFUND rows of pa_document_rules. */
  documentRules: readonly DocumentRuleRow[];
  /** Largest single file in bytes (org setting maxFileMb). */
  maxFileBytes: number;
  /** All documents of one refund together, in bytes (org setting refundTotalMb). */
  refundTotalBytes: number;
  /** The organisation id: documents may only point into its own pending-uploads folder. */
  orgId: string;
}

const formatMegabytes = (bytes: number) => {
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? String(mb) : mb.toFixed(1);
};

/** Builds the refund schema. Pass the same `today` the server stores as request_date, so "From Date" is judged against it. */
export function buildRefundRequestSchema(options: RefundSchemaOptions) {
  const rules = options.documentRules.filter((rule) => rule.requestType === undefined || rule.requestType === "REFUND");
  const allowedTypes = new Set(rules.filter((rule) => rule.maxCount > 0).map((rule) => rule.docType));
  const branchSet = new Set(options.branches);
  const maxDocuments = rules.reduce((sum, rule) => sum + Math.max(0, rule.maxCount), 0);

  const refundDocumentSchema = z.object({
    type: z.custom<RefundDocumentType>((value) => typeof value === "string" && allowedTypes.has(value), "Choose a valid document type"),
    fileName: z.string().trim().min(1).max(255),
    blobPathname: z.string().startsWith(pendingUploadPrefix(options.orgId)).max(1024).refine((value) => !value.includes(".."), "Invalid file path"),
    blobUrl: z.string().url().max(2048),
    sizeBytes: z.number().int().positive().max(options.maxFileBytes),
  });

  return z
    .object({
      submittedByName: z.string().trim().min(1, "Your name is required").max(200),
      submittedByEmail: z.string().trim().toLowerCase().email("Enter a valid email").max(320),
      submittedByDepartment: z.string().trim().min(1, "Your department is required").max(100),
      branch: z
        .string({ error: "Select your branch" })
        .optional()
        .default("")
        .refine((value) => branchSet.size === 0 || branchSet.has(value), "Select your branch"),
      recommendingAuthority: z.string().trim().min(1, "Recommending authority is required").max(200),
      payeeName: z.string().trim().min(1, "Payee / Company Name is required").max(2000),
      payeeAddress: optionalText(2000),
      payeeContactPerson: optionalText(200),
      payeeContactPhone: optionalText(30),
      payeeEmail: z.union([z.string().trim().email("Enter a valid payee email").max(320), z.literal("")]).optional().default(""),
      payeeGstin: optionalCode(GSTIN_RE, "Enter a valid 15-character GSTIN"),
      payeeUdyamNumber: optionalText(50),
      basicAmount: amount("Basic Amount"),
      gstAmount: amount("GST Amount"),
      natureOfExpenditure: z.string().trim().min(1, "Nature of expenditure is required").max(2000),
      fromDate: z
        .string()
        .regex(ISO_DATE_RE, "Enter a valid From Date")
        .refine((value) => value <= resolveToday(options.today), "From Date cannot be in the future"),
      bankName: optionalText(200),
      beneficiaryName: optionalText(200),
      bankAccountNo: optionalText(50),
      bankIfsc: optionalCode(IFSC_RE, "Enter a valid IFSC code"),
      enclosures: optionalText(1000),
      specialRemarks: optionalText(4000),
      documents: z.array(refundDocumentSchema).max(maxDocuments),
    })
    .superRefine((value, context) => {
      if (Math.round(value.basicAmount * 100) + Math.round(value.gstAmount * 100) <= 0) {
        context.addIssue({ code: "custom", path: ["basicAmount"], message: "Enter a Basic Amount or GST Amount greater than zero." });
      }
      const counts = new Map<string, number>();
      for (const document of value.documents) counts.set(document.type, (counts.get(document.type) ?? 0) + 1);
      // One file of a single-file type (the original's Email copy and Cancelled cheque).
      const singleOverflow = [...counts].some(([type, count]) => maxCountFor(rules, type) === 1 && count > 1);
      if (singleOverflow) {
        context.addIssue({ code: "custom", path: ["documents"], message: "Only one file of each document type is allowed." });
      }
      if (value.documents.reduce((sum, document) => sum + document.sizeBytes, 0) > options.refundTotalBytes) {
        context.addIssue({ code: "custom", path: ["documents"], message: `Documents together must be ${formatMegabytes(options.refundTotalBytes)} MB or less.` });
      }
      // Types that allow several files (the original's "Other").
      for (const [type, count] of counts) {
        const max = maxCountFor(rules, type);
        if (max > 1 && count > max) {
          const name = type === "OTHER" ? "other" : (ruleFor(rules, type)?.label ?? type);
          context.addIssue({ code: "custom", path: ["documents"], message: `Attach no more than ${max} ${name} documents.` });
        }
      }
      // Types the organisation requires.
      for (const rule of rules) {
        if (rule.minCount > 0 && (counts.get(rule.docType) ?? 0) < rule.minCount) {
          context.addIssue({ code: "custom", path: ["documents"], message: `${rule.label?.trim() || rule.docType} is required.` });
        }
      }
    });
}

export type RefundRequestSchema = ReturnType<typeof buildRefundRequestSchema>;
export type RefundRequestInput = z.output<RefundRequestSchema>;
export type RefundRequestFormInput = z.input<RefundRequestSchema>;

/** Totals in paise so 0.1 + 0.2 style float error can never reach the database's total = basic + gst check. */
export function refundAmounts(input: Pick<RefundRequestInput, "basicAmount" | "gstAmount">) {
  const basic = Math.round(input.basicAmount * 100);
  const gst = Math.round(input.gstAmount * 100);
  return { basicAmount: (basic / 100).toFixed(2), gstAmount: (gst / 100).toFixed(2), totalAmount: ((basic + gst) / 100).toFixed(2) };
}
