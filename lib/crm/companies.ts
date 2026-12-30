/**
 * Companies and contacts (CRM, Module 3): the rules for a contact, the certificates a discount depends on, and the starting lists.
 * Plain functions and data: safe in the browser, the server and the tests.
 */
import { MOBILE_REGEX } from "@/lib/india";
import { EMAIL_RE, normalizeMobile } from "./contact";

// ---- Contacts ------------------------------------------------------------------------------------------------

export const PHONE_KINDS = { MOBILE: "Mobile", OFFICE: "Office", OTHER: "Other" } as const;
export type PhoneKind = keyof typeof PHONE_KINDS;
export const isPhoneKind = (v: unknown): v is PhoneKind => typeof v === "string" && Object.prototype.hasOwnProperty.call(PHONE_KINDS, v);

export const CONTACT_KINDS = { GENERAL: "Contact person", ACCOUNTS: "Account contact person" } as const;
export type ContactKindName = keyof typeof CONTACT_KINDS;
export const isContactKind = (v: unknown): v is ContactKindName => typeof v === "string" && Object.prototype.hasOwnProperty.call(CONTACT_KINDS, v);

export const MAX_PHONES = 6;
export const MAX_EMAILS = 6;

export interface PhoneInput {
  number: string;
  kind: PhoneKind;
}
export interface EmailInput {
  email: string;
  label?: string | null;
}
export interface ContactInput {
  name: string;
  designation?: string | null;
  kind?: ContactKindName;
  isSenior?: boolean;
  isPrimary?: boolean;
  notes?: string | null;
  phones: PhoneInput[];
  emails: EmailInput[];
}

/** A landline or other number: digits, 6 to 15 of them (STD code included). Mobiles must be 10 digits starting 6 to 9. */
const OTHER_PHONE = /^\d{6,15}$/;

export const NEED_MOBILE = "Please add a mobile number (10 digits, starting with 6, 7, 8 or 9). Every contact needs one.";
export const NEED_EMAIL = "Please add an email address, e.g. name@company.com. Every contact needs one.";

/** What the numbers look like once tidied: mobiles as 10 digits, others as digits only. */
export function tidyPhone(p: PhoneInput): PhoneInput {
  if (p.kind === "MOBILE") return { kind: "MOBILE", number: normalizeMobile(p.number) ?? "" };
  return { kind: p.kind, number: (p.number ?? "").replace(/\D/g, "") };
}

/** The plain-words problems with a contact (empty list when it is fine). */
export function contactProblems(input: ContactInput): string[] {
  const out: string[] = [];
  if (!input.name?.trim()) out.push("Please enter the contact person's name.");
  if (input.name && input.name.trim().length > 120) out.push("Please keep the name under 120 characters.");
  const phones = (input.phones ?? []).map(tidyPhone).filter((p) => p.number);
  const emails = (input.emails ?? []).map((e) => e.email.trim().toLowerCase()).filter(Boolean);
  if (phones.length > MAX_PHONES) out.push(`Please keep to ${MAX_PHONES} phone numbers.`);
  if (emails.length > MAX_EMAILS) out.push(`Please keep to ${MAX_EMAILS} email addresses.`);
  for (const p of phones) {
    if (p.kind === "MOBILE" && !MOBILE_REGEX.test(p.number)) out.push(`The mobile number ${p.number} should have 10 digits, starting with 6, 7, 8 or 9.`);
    if (p.kind !== "MOBILE" && !OTHER_PHONE.test(p.number)) out.push(`The number ${p.number} doesn't look right. Please write the digits only, with the STD code.`);
  }
  for (const e of emails) if (!EMAIL_RE.test(e)) out.push(`The email address ${e} doesn't look right, e.g. name@company.com.`);
  if (!phones.some((p) => p.kind === "MOBILE")) out.push(NEED_MOBILE);
  if (!emails.length) out.push(NEED_EMAIL);
  if (new Set(phones.map((p) => p.number)).size !== phones.length) out.push("The same phone number is listed twice.");
  if (new Set(emails).size !== emails.length) out.push("The same email address is listed twice.");
  return [...new Set(out)];
}

/** The first mobile number, and the first email, of a contact: what an enquiry shows. */
export function mainPhoneAndEmail(phones: PhoneInput[], emails: EmailInput[]): { phone: string | null; email: string | null } {
  const tidy = phones.map(tidyPhone).filter((p) => p.number);
  const mobile = tidy.find((p) => p.kind === "MOBILE") ?? tidy[0];
  return { phone: mobile?.number ?? null, email: emails.map((e) => e.email.trim().toLowerCase()).find(Boolean) ?? null };
}

// ---- Certificates (MSME, MCCIA) ----------------------------------------------------------------------------------

export const CERTIFICATE_KINDS = { MSME: "MSME certificate", MCCIA: "MCCIA membership certificate" } as const;
export type CertificateKind = keyof typeof CERTIFICATE_KINDS;
export const isCertificateKind = (v: unknown): v is CertificateKind => typeof v === "string" && Object.prototype.hasOwnProperty.call(CERTIFICATE_KINDS, v);

export type CertificateState = "valid" | "expiring" | "expired" | "no_date";

export interface CertificateStatus {
  state: CertificateState;
  /** Days until it runs out (negative once it has), or null when no expiry date was entered. */
  daysLeft: number | null;
  message: string;
}

const DAY = 86_400_000;
const daysBetween = (fromIso: string, toIso: string) => Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY);

/** Is a certificate still good? `today` is an ISO date in India's time (todayInIndia). `alertDays` is Settings > CRM. */
export function certificateStatus(cert: { kind: string; expiresOn: string | null }, today: string, alertDays: number): CertificateStatus {
  const name = isCertificateKind(cert.kind) ? CERTIFICATE_KINDS[cert.kind] : "Certificate";
  if (!cert.expiresOn) return { state: "no_date", daysLeft: null, message: `${name}: no expiry date entered.` };
  const left = daysBetween(today, cert.expiresOn);
  if (left < 0) return { state: "expired", daysLeft: left, message: `${name} expired ${-left} ${-left === 1 ? "day" : "days"} ago.` };
  if (left <= alertDays) return { state: "expiring", daysLeft: left, message: left === 0 ? `${name} expires today.` : `${name} expires in ${left} ${left === 1 ? "day" : "days"}.` };
  return { state: "valid", daysLeft: left, message: `${name} is valid for ${left} more days.` };
}

/** Which certificates a company's customer types depend on ("MSME" and "MCCIA member" types carry a discount). */
export function neededCertificates(typeNames: readonly string[]): CertificateKind[] {
  const out = new Set<CertificateKind>();
  for (const t of typeNames) {
    if (/\bmsme\b/i.test(t)) out.add("MSME");
    if (/\bmccia\b/i.test(t)) out.add("MCCIA");
  }
  return [...out];
}

export interface CertificateCheck {
  kind: CertificateKind;
  /** "missing" when the company has the type but no certificate of that kind. */
  state: CertificateState | "missing";
  message: string;
  /** True when a discount that depends on this certificate must NOT be given as it stands (missing or expired). */
  blocksDiscount: boolean;
}

/**
 * For each certificate the company's types depend on: is there one, and is it good? The Quotations module asks this wherever a
 * discount depends on a certificate. When a company has several certificates of one kind, the one that runs out last counts.
 */
export function certificateChecks(
  typeNames: readonly string[],
  certs: readonly { kind: string; expiresOn: string | null }[],
  today: string,
  alertDays: number,
): CertificateCheck[] {
  return neededCertificates(typeNames).map((kind) => {
    const mine = certs.filter((c) => c.kind === kind);
    if (!mine.length) return { kind, state: "missing" as const, blocksDiscount: true, message: `${CERTIFICATE_KINDS[kind]}: none on file. A discount that depends on it cannot be given yet.` };
    const best = [...mine].sort((a, b) => (b.expiresOn ?? "9999-12-31").localeCompare(a.expiresOn ?? "9999-12-31"))[0];
    const s = certificateStatus(best, today, alertDays);
    return { kind, state: s.state, message: s.message, blocksDiscount: s.state === "expired" };
  });
}

// ---- NDAs ------------------------------------------------------------------------------------------------------------

export const NDA_KINDS = { ACDRI: "ACDRI's NDA", CUSTOMER: "Customer's own NDA" } as const;
export type NdaKind = keyof typeof NDA_KINDS;
export const NDA_STATUSES = { SHARED: "Shared, waiting for the signed copy", SIGNED: "Signed copy uploaded", ATTACHED: "Customer's NDA attached" } as const;
export type NdaStatus = keyof typeof NDA_STATUSES;

// ---- Starting lists (added by the app the first time, then Settings > CRM edits them) ---------------------------------------

export const DEFAULT_CUSTOMER_TYPES = ["MSME", "MCCIA member", "OEM", "Tier 1", "Tier 2", "Other"];
export const DEFAULT_CUSTOMER_TAGS = ["New Customer", "Repeat Customer", "OEM", "Tier 1", "Tier 2", "Tier 3", "MNC", "PSU", "Government Company"];
/** ACDRI's two payment terms so far; the forms differ, so it is a Settings list (used by Quotations). */
export const DEFAULT_PAYMENT_TERMS = ["100% advance before testing", "30 days from the invoice date"];
/** Sources ACDRI asked for on top of the usual ones. */
export const NEW_SOURCES = ["Startup", "ACDRI Incubatee"];

/** The tags the system puts on a company by itself. */
export const AUTO_TAG_NEW = "New Customer";
export const AUTO_TAG_REPEAT = "Repeat Customer";

/** "Other" always needs a reason (ACDRI). */
/** The customer type "Other" asks what the customer is. */
export const OTHER_TYPE_PROBLEM = "You chose the customer type “Other”. Please write what the customer is, in a few words.";
export const isOtherName = (name: string | null | undefined) => (name ?? "").trim().toLowerCase() === "other";
export const OTHER_REASON_MIN = 3;
export const OTHER_REASON_PROBLEM = "You chose “Other”. Please write what it is, in a few words.";
