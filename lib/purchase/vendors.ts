/**
 * Vendors (Module 8, part A): what a vendor's registration holds, how it is checked and the words used for its status. A vendor
 * (the existing vendors table) is Not registered until somebody fills in the supplier registration format and the approval table's
 * row 16 approves it; only an Approved, active vendor can be sent a purchase order. Plain data and functions, safe everywhere.
 */
import { cleanLine, cleanText, LIMIT, capList } from "./limits";
import { strictDecimal, withoutGrouping } from "@/lib/quotes/strict-number";

export const VENDOR_STATUSES = ["DRAFT", "ASKED", "APPROVED", "REJECTED"] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];
/** What the list shows for a vendor that has no registration yet. */
export type VendorState = VendorStatus | "NONE";

export const VENDOR_STATE_LABEL: Record<VendorState, string> = {
  NONE: "Not registered",
  DRAFT: "Draft",
  ASKED: "Waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Not approved",
};

export const isVendorStatus = (v: string): v is VendorStatus => (VENDOR_STATUSES as readonly string[]).includes(v);

/** One service or item group the vendor may provide. */
export interface VendorService {
  label: string;
  /** The Inventory item group it was picked from, when it was. */
  categoryId: string | null;
}

/** What a person types on the registration form (all text, nothing here is trusted). */
export interface VendorInput {
  name: string;
  phone: string;
  email: string;
  address: string;
  contactPerson: string;
  designation: string;
  mobile: string;
  landline: string;
  turnover: string;
  employees: string;
  scopeOfSupply: string;
  certification: string;
  pan: string;
  cin: string;
  gstin: string;
  customerDetails: string;
  machineryDetails: string;
  termsPayment: string;
  termsDelivery: string;
  termsForwarding: string;
  termsTesting: string;
  termsOther: string;
  auditObservation: string;
  qualitySystem: string;
  orderHandling: string;
  materialHandling: string;
  postAuditScore: string;
  approvalComments: string;
  auditedBy: string;
  agreementSignedOn: string;
  agreementFileId: string | null;
}

export const emptyVendorInput = (): VendorInput => ({
  name: "", phone: "", email: "", address: "", contactPerson: "", designation: "", mobile: "", landline: "", turnover: "", employees: "",
  scopeOfSupply: "", certification: "", pan: "", cin: "", gstin: "", customerDetails: "", machineryDetails: "", termsPayment: "",
  termsDelivery: "", termsForwarding: "", termsTesting: "", termsOther: "", auditObservation: "", qualitySystem: "", orderHandling: "",
  materialHandling: "", postAuditScore: "", approvalComments: "", auditedBy: "", agreementSignedOn: "", agreementFileId: null,
});

/** The cleaned values, ready for the database (empty text is null). */
export interface VendorValues {
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  contactPerson: string | null;
  designation: string | null;
  mobile: string | null;
  landline: string | null;
  turnover: string | null;
  employees: number | null;
  scopeOfSupply: string | null;
  certification: string | null;
  pan: string | null;
  cin: string | null;
  gstin: string | null;
  customerDetails: string | null;
  machineryDetails: string | null;
  termsPayment: string | null;
  termsDelivery: string | null;
  termsForwarding: string | null;
  termsTesting: string | null;
  termsOther: string | null;
  auditObservation: string | null;
  qualitySystem: string | null;
  orderHandling: string | null;
  materialHandling: string | null;
  postAuditScore: string | null;
  approvalComments: string | null;
  auditedBy: string | null;
  agreementSignedOn: string | null;
  agreementFileId: string | null;
}

export const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const nul = (s: string) => (s ? s : null);

/** The largest post-audit score the form accepts (the scale is ACDRI's; this only stops a typing slip). */
export const MAX_AUDIT_SCORE = 1000;

/**
 * Cleans and checks what was typed. Throws a plain message for the first problem. Tax numbers are kept in capitals and are only
 * checked for their shape (a PAN is ten characters, a GSTIN fifteen), never looked up.
 */
export function cleanVendorInput(raw: Partial<VendorInput>): VendorValues {
  const name = cleanLine(raw.name, 120, "the vendor's name");
  if (name.length < 2) throw new Error("Please write the vendor's name.");
  const email = cleanLine(raw.email, 120, "the email address");
  if (email && !EMAIL.test(email)) throw new Error("Please check the vendor's email address.");
  const pan = cleanLine(raw.pan, 10, "the PAN").toUpperCase();
  if (pan && !PAN_PATTERN.test(pan)) throw new Error("A PAN has ten characters, like five letters, four digits and a letter. Please check it.");
  const gstin = cleanLine(raw.gstin, 15, "the GSTIN").toUpperCase();
  if (gstin && !GSTIN_PATTERN.test(gstin)) throw new Error("A GSTIN has fifteen characters. Please check it.");
  const employeesText = cleanLine(raw.employees, 9, "the number of employees");
  let employees: number | null = null;
  if (employeesText) {
    if (!/^\d+$/.test(employeesText) || Number(employeesText) > 1_000_000) throw new Error("Please write the number of employees as a whole number.");
    employees = Number(employeesText);
  }
  const scoreText = cleanLine(raw.postAuditScore, 12, "the post-audit score");
  let postAuditScore: string | null = null;
  if (scoreText) {
    const n = strictDecimal(withoutGrouping(scoreText), 6);
    if (n == null || n > MAX_AUDIT_SCORE) throw new Error(`Please write the post-audit score as a number from 0 to ${MAX_AUDIT_SCORE}.`);
    postAuditScore = n.toFixed(2);
  }
  const signed = cleanLine(raw.agreementSignedOn, 10, "the agreement date");
  if (signed && !DAY.test(signed)) throw new Error("Please choose the date the agreement was signed.");
  return {
    name,
    phone: nul(cleanLine(raw.phone, 30, "the phone number")),
    email: nul(email),
    address: nul(cleanText(raw.address, 300, "the address")),
    contactPerson: nul(cleanLine(raw.contactPerson, LIMIT.short, "the contact person")),
    designation: nul(cleanLine(raw.designation, LIMIT.short, "the designation")),
    mobile: nul(cleanLine(raw.mobile, 30, "the mobile number")),
    landline: nul(cleanLine(raw.landline, 30, "the landline number")),
    turnover: nul(cleanLine(raw.turnover, 60, "the turnover")),
    employees,
    scopeOfSupply: nul(cleanText(raw.scopeOfSupply, LIMIT.line, "the scope of supply")),
    certification: nul(cleanText(raw.certification, LIMIT.line, "the certification")),
    pan: nul(pan),
    cin: nul(cleanLine(raw.cin, 21, "the CIN").toUpperCase()),
    gstin: nul(gstin),
    customerDetails: nul(cleanText(raw.customerDetails, LIMIT.text, "the customer details")),
    machineryDetails: nul(cleanText(raw.machineryDetails, LIMIT.text, "the machinery details")),
    termsPayment: nul(cleanText(raw.termsPayment, LIMIT.line, "the payment terms")),
    termsDelivery: nul(cleanText(raw.termsDelivery, LIMIT.line, "the delivery terms")),
    termsForwarding: nul(cleanText(raw.termsForwarding, LIMIT.line, "the forwarding terms")),
    termsTesting: nul(cleanText(raw.termsTesting, LIMIT.line, "the testing terms")),
    termsOther: nul(cleanText(raw.termsOther, LIMIT.line, "the other terms")),
    auditObservation: nul(cleanText(raw.auditObservation, LIMIT.text, "the audit observation")),
    qualitySystem: nul(cleanText(raw.qualitySystem, LIMIT.line, "the quality system")),
    orderHandling: nul(cleanText(raw.orderHandling, LIMIT.line, "how orders are handled")),
    materialHandling: nul(cleanText(raw.materialHandling, LIMIT.line, "how material is handled")),
    postAuditScore,
    approvalComments: nul(cleanText(raw.approvalComments, LIMIT.text, "the approval comments")),
    auditedBy: nul(cleanLine(raw.auditedBy, LIMIT.short, "the auditor's name")),
    agreementSignedOn: nul(signed),
    agreementFileId: raw.agreementFileId?.trim() || null,
  };
}

/** The services list: trimmed, no empty labels, no repeats (capital letters ignored), at most LIMIT.services. */
export function cleanServices(raw: readonly Partial<VendorService>[] | null | undefined): VendorService[] {
  const seen = new Set<string>();
  const out: VendorService[] = [];
  for (const s of raw ?? []) {
    const label = cleanLine(s?.label, LIMIT.label, "a service or item group");
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label, categoryId: s?.categoryId?.trim() || null });
  }
  if (out.length > LIMIT.services) throw new Error(`A vendor can list up to ${LIMIT.services} services or item groups.`);
  return capList(out, LIMIT.services);
}

/** What still has to be filled in before registration can be sent for approval, in plain words; null when it is ready. */
export function readyForApproval(v: { name: string; services: readonly unknown[]; contact: string | null | undefined }): string | null {
  if (!v.name.trim()) return "Please write the vendor's name.";
  if (!v.services.length) return "Please list at least one service or item group the vendor may provide.";
  if (!v.contact) return "Please give a phone number or an email address for the vendor.";
  return null;
}

/** The labels of the fields that differ, for History ("changed: contact person, GSTIN"). */
export const VENDOR_FIELD_LABEL: Record<keyof VendorValues, string> = {
  name: "name", phone: "phone", email: "email", address: "address", contactPerson: "contact person", designation: "designation",
  mobile: "mobile", landline: "landline", turnover: "turnover", employees: "employees", scopeOfSupply: "scope of supply",
  certification: "certification", pan: "PAN", cin: "CIN", gstin: "GSTIN", customerDetails: "customer details",
  machineryDetails: "machinery details", termsPayment: "payment terms", termsDelivery: "delivery terms", termsForwarding: "forwarding terms",
  termsTesting: "testing terms", termsOther: "other terms", auditObservation: "audit observation", qualitySystem: "quality system",
  orderHandling: "order handling", materialHandling: "material handling", postAuditScore: "post-audit score",
  approvalComments: "approval comments", auditedBy: "audited by", agreementSignedOn: "agreement date", agreementFileId: "agreement file",
};

export function changedFields(before: Partial<Record<keyof VendorValues, unknown>>, after: VendorValues): string[] {
  const out: string[] = [];
  for (const k of Object.keys(VENDOR_FIELD_LABEL) as (keyof VendorValues)[]) {
    const a = before[k] ?? null;
    const b = after[k] ?? null;
    if (String(a ?? "") !== String(b ?? "")) out.push(VENDOR_FIELD_LABEL[k]);
  }
  return out;
}

/** "a", "a and b", "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
