/**
 * Invoice auto-fill (pure helpers), ported from the original Payment Advice app's lib/invoice-autofill.ts and
 * the constants of app/api/invoice-autofill/route.ts. The route is app/api/payment-desk/invoice-autofill/route.ts.
 *
 * Privacy: the feature is OFF unless the platform sets GEMINI_API_KEY. Only then is an uploaded Tax Invoice
 * sent to Google (Gemini) to be read; without the key nothing is ever sent anywhere.
 *
 * This is deliberately conservative: an extracted company name must be an extremely close match to an active
 * vendor of the SAME organisation before the form selects it. The extraction is allowed to save typing; it is
 * never allowed to create a vendor or turn a free-text invoice name into a valid selection.
 */
import { z } from "zod";
import { isValidPendingUploadPath } from "./attachments/client-upload";
import { normalizedVendorName, scoreVendorsByName } from "./vendor-name-matching";

export type InvoiceVendorCandidate = {
  id: string;
  companyName: string;
  contactPerson: string | null;
  contactPhone: string | null;
  address: string | null;
  email: string | null;
  gstin: string | null;
  udyamNumber: string | null;
};

export const invoiceExtractionSchema = z.object({
  billNo: z.string().trim().min(1).max(200).nullable(),
  billDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  basicAmount: z.number().finite().nonnegative().max(99_999_999.99).nullable(),
  gstAmount: z.number().finite().nonnegative().max(99_999_999.99).nullable(),
  payeeName: z.string().trim().min(1).max(500).nullable(),
  // The invoice issuer's own bank details, when printed on the invoice: used only as a fallback when we have no
  // bank account already on file for the matched vendor (or no vendor was confidently matched at all). Never
  // used to override a known system record; see the route handler.
  bankAccountNo: z.string().trim().min(1).max(50).nullable(),
  bankIfsc: z.string().trim().min(1).max(20).nullable(),
  // The bank's own name (e.g. "Kotak Mahindra Bank"), printed alongside the account/IFSC on the same bank details
  // section. Unlike account/IFSC, there's no per-vendor system record to prefer over this: Bank Name is a plain
  // submission field, always filled directly when present.
  bankName: z.string().trim().min(1).max(200).nullable(),
});

export type InvoiceExtraction = z.infer<typeof invoiceExtractionSchema>;

/**
 * Exact normalised matches are accepted. For a true fuzzy match, require at least 95% similarity *and* a unique
 * best candidate. Near names (which are common in vendor masters) are intentionally left for the usual dropdown.
 * `ledgerTags` are the internal suffixes an organisation's books add to vendor names (default: the shared
 * defaults of vendor-name-matching.ts).
 */
export function findConfidentInvoiceVendor(extractedName: string | null, vendors: InvoiceVendorCandidate[], ledgerTags?: readonly string[]): InvoiceVendorCandidate | null {
  if (!extractedName) return null;
  const query = normalizedVendorName(extractedName, ledgerTags);
  if (query.length < 4) return null;

  const scored = scoreVendorsByName(extractedName, vendors, ledgerTags);

  const best = scored[0];
  const next = scored[1];
  if (!best || best.score < 0.95) return null;
  if (next && best.score - next.score < 0.03) return null;
  return best.vendor;
}

function normalizedBankValue(value: string) {
  return value.replace(/\s+/g, "").toUpperCase();
}

/**
 * True when the invoice's own printed bank details contradict the vendor's known system-of-record account: a
 * real signal worth flagging, since it can mean a stale invoice or a genuine vendor-bank-change / fraud attempt.
 * The system record always wins for what's actually saved; this only decides whether to raise the flag. Only
 * compares a field the invoice actually extracted a value for: missing invoice data is never a contradiction.
 */
export function bankDetailsMismatch(systemAccount: { bankAccountNo: string; bankIfsc: string }, invoiceExtracted: { bankAccountNo: string | null; bankIfsc: string | null }): boolean {
  const accountDiffers = !!invoiceExtracted.bankAccountNo && normalizedBankValue(invoiceExtracted.bankAccountNo) !== normalizedBankValue(systemAccount.bankAccountNo);
  const ifscDiffers = !!invoiceExtracted.bankIfsc && normalizedBankValue(invoiceExtracted.bankIfsc) !== normalizedBankValue(systemAccount.bankIfsc);
  return accountDiffers || ifscDiffers;
}

/**
 * Beneficiary Name to fill from an invoice auto-fill, or null to leave the field alone:
 * - only when the invoice also printed the issuer's bank account number or IFSC (a bare supplier name is not
 *   evidence of who holds the account);
 * - the matched vendor's company name is preferred over the raw invoice payee text;
 * - never replaces anything the submitter has already typed.
 */
export function invoiceBeneficiaryName(
  autoFill: { bankAccountNo?: string | null; bankIfsc?: string | null; payeeName?: string | null; vendor?: { companyName: string } | null },
  currentBeneficiaryName: string | null | undefined,
): string | null {
  if (!autoFill.bankAccountNo && !autoFill.bankIfsc) return null;
  if ((currentBeneficiaryName ?? "").trim()) return null;
  return autoFill.vendor?.companyName?.trim() || autoFill.payeeName?.trim() || null;
}

// ---------------------------------------------------------------------------------------------
// The route's contract
// ---------------------------------------------------------------------------------------------

/** Shown next to the Tax Invoice upload by the form (when auto-fill is on): what happens to the file. */
export const INVOICE_AUTOFILL_PRIVACY_NOTE = "Invoice auto-fill sends the Tax Invoice you uploaded to Google (Gemini) so it can be read. It only runs when your organisation's administrator has switched it on, and you can always fill the form by hand.";

export const INVOICE_MODEL = "gemini-2.5-flash";

/** The Tax Invoice file the form uploaded: the form names it TAX_INVOICE-<safe file name>.<pdf|jpg|jpeg|png>. */
export const TAX_INVOICE_FILE_NAME = /\/TAX_INVOICE-[^/]+\.(pdf|jpe?g|png)$/i;

/** True for a path inside THIS organisation's pending-uploads folder that names a Tax Invoice file (one organisation can never point the route at another's files). */
export function isOrgTaxInvoicePath(orgId: string, pathname: string): boolean {
  return pathname.length <= 1024 && isValidPendingUploadPath(orgId, pathname) && TAX_INVOICE_FILE_NAME.test(pathname);
}

export const INVOICE_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    billNo: { type: ["string", "null"] },
    billDate: { type: ["string", "null"], description: "ISO date YYYY-MM-DD, or null." },
    basicAmount: { type: ["number", "null"] },
    gstAmount: { type: ["number", "null"] },
    payeeName: { type: ["string", "null"] },
    bankAccountNo: { type: ["string", "null"] },
    bankIfsc: { type: ["string", "null"] },
    bankName: { type: ["string", "null"] },
  },
  required: ["billNo", "billDate", "basicAmount", "gstAmount", "payeeName", "bankAccountNo", "bankIfsc", "bankName"],
  additionalProperties: false,
};

export const INVOICE_EXTRACTION_PROMPT = `Read this Indian tax invoice. Return JSON only.
Extract a field only when it is plainly legible and unambiguous; otherwise use null.
- billNo: invoice/bill number, not PO or delivery challan number.
- billDate: invoice date in YYYY-MM-DD.
- basicAmount: taxable/basic subtotal excluding GST, as a number with no currency symbols.
- gstAmount: total GST (CGST + SGST + IGST) as a number; use 0 only when the invoice clearly shows no GST.
- payeeName: the supplier/vendor/company issuing the invoice, not the buyer.
- bankAccountNo: the invoice issuer's own bank account number, only if a "Bank Details" section is printed on the invoice itself - never the buyer's account, never a routing/branch code.
- bankIfsc: the invoice issuer's own IFSC code from that same bank details section, if present.
- bankName: the name of the bank itself (e.g. "Kotak Mahindra Bank", "HDFC Bank") from that same section, if present - not the branch name.
Never estimate or infer missing values.`;

export const INVOICE_AUTOFILL_MESSAGES = {
  rateLimited: "Too many invoice reads from this connection. Please wait a few minutes, or fill the form manually.",
  invalidReference: "The uploaded invoice reference is invalid. Attach the file again.",
  notAvailable: "Invoice auto-fill is not available right now. Please fill the form manually.",
  nothingFound: "We couldn't identify invoice details in this file. Try a clearer scan, or fill the form manually.",
  readFailed: "Invoice reading failed. Try again with a clearer PDF or image, or fill the form manually.",
  badFile: (maxMb: number) => `Use a PDF, JPEG, or PNG file no larger than ${maxMb} MB.`,
} as const;

// ---------------------------------------------------------------------------------------------
// Rate limiting (ported from the original's lib/rate-limit.ts)
// ---------------------------------------------------------------------------------------------

/**
 * Best-effort, per-instance fixed-window rate limiter. Serverless instances do not share memory, so this
 * throttles sustained bursts against a warm instance but is not a hard global cap (that would need a shared
 * store). Each auto-fill call sends a file to Gemini (cost), so it is throttled per signed-in person.
 */
export function createRateLimiter({ limit, windowMs, maxKeys = 5000 }: { limit: number; windowMs: number; maxKeys?: number }) {
  const hits = new Map<string, { count: number; windowStart: number }>();
  /** Counts one request for `key`; true when it is over the limit. */
  return function isLimited(key: string, now = Date.now()): boolean {
    const entry = hits.get(key);
    if (!entry || now - entry.windowStart > windowMs) {
      if (hits.size >= maxKeys) {
        for (const [storedKey, stored] of hits) if (now - stored.windowStart > windowMs) hits.delete(storedKey);
        if (hits.size >= maxKeys) hits.delete(hits.keys().next().value!);
      }
      hits.set(key, { count: 1, windowStart: now });
      return false;
    }
    entry.count += 1;
    return entry.count > limit;
  };
}
