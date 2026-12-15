/**
 * What a request form needs to know about the organisation it belongs to (pure: no database, no React).
 * The page loader builds one of these from the organisation's own tables and hands it to the form;
 * nothing about branches, departments, authorities, documents or limits is written into the form itself.
 */
import { DEFAULT_DOCUMENT_RULES } from "../defaults";
import type { EmailBrand } from "../email/templates";
import { rulesForRequestType, type DocumentRuleRow } from "../attachments/document-rules";
import type { ExpenseRowLimits } from "../validation/payment-advice";

/** The three request types the forms cover (a Refund has its own screens). */
export type FormRequestType = "PAYMENT_ADVICE" | "CASH_VOUCHER" | "REIMBURSEMENT";

/** The page names under /payment-desk/new/. */
export const REQUEST_SLUGS = ["payment_advice", "cash_voucher", "reimbursement"] as const;
export type RequestSlug = (typeof REQUEST_SLUGS)[number];

const TYPE_OF_SLUG: Record<RequestSlug, FormRequestType> = {
  payment_advice: "PAYMENT_ADVICE",
  cash_voucher: "CASH_VOUCHER",
  reimbursement: "REIMBURSEMENT",
};

export const isRequestSlug = (v: string): v is RequestSlug => (REQUEST_SLUGS as readonly string[]).includes(v);

/** The request type of a page name, or null for anything that is not one of the three forms. */
export function requestTypeForSlug(slug: string): FormRequestType | null {
  return isRequestSlug(slug) ? TYPE_OF_SLUG[slug] : null;
}

export function slugForType(type: FormRequestType): RequestSlug {
  return (Object.keys(TYPE_OF_SLUG) as RequestSlug[]).find((slug) => TYPE_OF_SLUG[slug] === type)!;
}

/** The three layouts of the one form (the original's `mode`). */
export type FormMode = "payment-advice" | "cash-voucher" | "reimbursement";

export function formModeOf(type: FormRequestType): FormMode {
  return type === "PAYMENT_ADVICE" ? "payment-advice" : type === "CASH_VOUCHER" ? "cash-voucher" : "reimbursement";
}

/** One "attach a file" slot of the Documents section. */
export interface DocSlot {
  docType: string;
  label: string;
  required: boolean;
  maxFiles: number;
}

/** Which slots the original's form shows for each type (the per-expense bills are inside the expense rows). */
const ORIGINAL_SLOTS: Record<FormRequestType, readonly string[]> = {
  PAYMENT_ADVICE: ["TAX_INVOICE", "APPROVAL_BUDGET", "OTHER"],
  CASH_VOUCHER: ["APPROVAL_BUDGET", "OTHER"],
  REIMBURSEMENT: ["OTHER"],
};

/** The wording of the original's slots. */
const SLOT_NAMES: Record<string, string> = {
  TAX_INVOICE: "Tax Invoice",
  APPROVAL_BUDGET: "Approval / Budget Letter",
  PURCHASE_ORDER: "Purchase Order",
  DELIVERY_CHALLAN: "Delivery Challan",
  OTHER: "Other Documents",
};

const SLOT_ORDER = ["TAX_INVOICE", "APPROVAL_BUDGET", "PURCHASE_ORDER", "DELIVERY_CHALLAN", "OTHER"];

/**
 * The slot's label: the original's wording while the organisation still has the label the system
 * started it with, otherwise the label the organisation chose.
 */
export function slotLabel(requestType: FormRequestType, rule: DocumentRuleRow): string {
  const seeded = DEFAULT_DOCUMENT_RULES.find((d) => d.requestType === requestType && d.docType === rule.docType)?.label;
  if (!rule.label?.trim() || rule.label === seeded) return SLOT_NAMES[rule.docType] ?? rule.label ?? rule.docType;
  return rule.label;
}

/**
 * The slots of the Documents section: the ones the original's form shows for this type, limited to what the
 * organisation's rules allow (a type with a maximum of 0 is not offered), plus any other document type the
 * organisation made mandatory (otherwise the form could never be completed).
 */
export function documentSlots(requestType: FormRequestType, rules: readonly DocumentRuleRow[]): DocSlot[] {
  const own = rulesForRequestType(rules, requestType).filter((rule) => rule.docType !== "CASH_VOUCHER_BILL" && rule.maxCount > 0);
  const shown = own.filter((rule) => ORIGINAL_SLOTS[requestType].includes(rule.docType) || rule.minCount > 0);
  const rank = (docType: string) => {
    const i = SLOT_ORDER.indexOf(docType);
    return i === -1 ? SLOT_ORDER.length : i;
  };
  return shown
    .sort((a, b) => rank(a.docType) - rank(b.docType))
    .map((rule) => ({ docType: rule.docType, label: slotLabel(requestType, rule), required: rule.minCount > 0, maxFiles: rule.maxCount }));
}

/** Where the form posts to, uploads to and looks things up (the signed-in routes, or the emailed-link routes). */
export interface FormEndpoints {
  submit: string;
  upload: string;
  cleanup: string;
  /** GET `?q=`: { staff: [...] }. */
  staffSearch: string;
  /** GET `?q=`: { vendors: [...] }. */
  vendorSearch: string;
  /** GET; `{id}` is replaced by the vendor id: { accounts: [...] }. */
  bankAccounts: string;
  /** POST: sends the MSME request email to a new vendor. */
  msmeEmail: string;
  /** GET; `{kind}` is notification or declaration: downloads that MSME reference document (null: not offered on this page). */
  msmeDocuments: string | null;
  /** POST { pathname }: reads a Tax Invoice (signed-in pages only, and only when the platform has switched it on). */
  invoiceAutofill: string | null;
}

/** What happens after a successful submission. */
export type AfterSubmit =
  /** Go to the request's own page; `{id}` in the template is replaced by the request's id. */
  | { kind: "redirect"; pathTemplate: string }
  /** Stay on the page and show the confirmation (the emailed-link page has no sign-in to continue in). */
  | { kind: "inline"; openPathTemplate: string };

/** One MSME reference document as the form shows it: a download link once uploaded, or the plain "ask your administrator" sentence. */
export interface MsmeDocumentLink {
  kind: string;
  label: string;
  /** Where to download it (null when not uploaded, or when this page has no download route). */
  url: string | null;
  /** Set when the administrator hasn't uploaded it yet. */
  missing: string | null;
}

export interface RequestFormConfig {
  orgId: string;
  requestType: FormRequestType;
  /** "Payment Advice", "Cash Payment Voucher", "Staff Reimbursement": the organisation's own names. */
  title: string;
  submitLabel: string;
  branches: string[];
  /** The organisation's department names (the "OTHERS" choice is added by the form). */
  departments: string[];
  authorities: { id: string; authorityName: string }[];
  /** This type's document rules, for the same attachment checks the server makes. */
  rules: DocumentRuleRow[];
  slots: DocSlot[];
  maxFileBytes: number;
  limits: ExpenseRowLimits;
  /** Today in India (YYYY-MM-DD), read on the server so the page and the browser agree. */
  today: string;
  endpoints: FormEndpoints;
  afterSubmit: AfterSubmit;
  /** `{token}` is replaced by an authority token: the link the submitter can share with the authority. */
  authorityPathTemplate: string;
  /** The organisation's letterhead for the MSME email preview, and the extra addresses it copies on that email (its settings). */
  msme: { brand: EmailBrand; cc: string[]; documents: MsmeDocumentLink[] };
  /** False on a computer without file storage set up (no storage token): the form says so instead of failing at the upload. */
  uploadsConfigured: boolean;
  /** True for a correction of a sent-back request (button reads "Resubmit", payment mode and type are fixed). */
  isResubmission: boolean;
}

export const GENERIC_INVALID_EDIT_LINK = "This edit link is no longer valid. Please contact Accounts.";
