/**
 * Settings > Invoicing, the parts that are plain rules: the length limit of every field, rounding, the copies, the GST rates offered,
 * what the institute still has to fill in before it can raise an invoice, and the check of one save. Plain functions: safe in the
 * browser, the server and the tests.
 */
import { PAN_REGEX } from "@/lib/india";
import { isEinvoiceMode } from "./einvoice";

export const LIMIT = {
  pan: 10,
  bankField: 80,
  bankAccountNo: 30,
  bankIfsc: 11,
  signatoryLabel: 60,
  footerLine: 200,
  terms: 500,
  notes: 500,
  taxNote: 300,
  declaration: 1200,
  certificate: 1500,
  computerGenerated: 200,
  copyLabel: 40,
  copies: 6,
  gstRates: 12,
  taxName: 300,
  taxCode: 20,
  taxUom: 20,
  itemNo: 40,
  remindDaysBefore: 60,
  remindEveryDays: 90,
} as const;

export const ROUNDINGS = ["NONE", "NEAREST", "UP", "DOWN"] as const;
export type Rounding = (typeof ROUNDINGS)[number];
export const isRounding = (v: unknown): v is Rounding => (ROUNDINGS as readonly unknown[]).includes(v);
export const ROUNDING_LABEL: Record<Rounding, string> = {
  NONE: "No rounding: the grand total keeps its paise",
  NEAREST: "Round the grand total to the nearest rupee",
  UP: "Round the grand total up to the next rupee",
  DOWN: "Round the grand total down to the rupee",
};

/** The three copies ACDRI's invoice prints, as the starting list. Accounts changes it in Settings > Invoicing. */
export const DEFAULT_COPIES = ["Original for Recipient", "Duplicate for Transporter", "Triplicate for Supplier"];
export const DEFAULT_GST_RATES = [0, 5, 12, 18, 28];

/** The settings as typed on the screen. */
export interface InvoiceSettingsInput {
  pan: string;
  bankAccountName: string;
  bankName: string;
  bankBranch: string;
  bankAccountNo: string;
  bankIfsc: string;
  logoFileId: string | null;
  sealFileId: string | null;
  signatureFileId: string | null;
  signatoryLabel: string;
  footerLine: string;
  rounding: string;
  wordsOnly: boolean;
  showPlaceOfSupply: boolean;
  showEway: boolean;
  showTransport: boolean;
  /** A printable receipt for each payment received. */
  paymentReceipts: boolean;
  /** Print the GST tax summary table (by rate and HSN/SAC) under the lines. */
  showTaxSummary: boolean;
  gstRates: number[];
  copies: string[];
  defaultPaymentTerms: string;
  defaultDeliveryTerms: string;
  defaultNotes: string;
  taxNote: string;
  declarationText: string;
  certificateText: string;
  computerGeneratedText: string;
  remindersOn: boolean;
  remindDaysBefore: number;
  remindEveryDays: number;
  /** The month (1 to 12) the financial year starts in; April (4) unless the institute says otherwise. */
  fyStartMonth: number;
  /** How the e-invoice details get in: "manual" (typed in by Accounts) is the only way for now. */
  einvoiceMode: string;
}

const tooLong = (v: string, max: number, what: string) => (v.trim().length > max ? `Please keep ${what} under ${max} characters.` : null);

/** What is wrong with a save, in plain words; null when it is fine. Every field has a length limit. */
export function settingsProblem(i: InvoiceSettingsInput): string | null {
  const pan = i.pan.trim().toUpperCase();
  if (pan && !PAN_REGEX.test(pan)) return "The PAN looks wrong. It is 10 characters, like AAAAA9999A.";
  const ifsc = i.bankIfsc.trim().toUpperCase();
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) return "The IFSC code looks wrong. It is 11 characters, like ABCD0123456.";
  if (i.bankAccountNo.trim() && !/^[0-9A-Za-z -]+$/.test(i.bankAccountNo.trim())) return "The account number may only hold letters, numbers, spaces and -.";
  const checks: (string | null)[] = [
    tooLong(i.bankAccountName, LIMIT.bankField, "the account name"),
    tooLong(i.bankName, LIMIT.bankField, "the bank name"),
    tooLong(i.bankBranch, LIMIT.bankField, "the branch"),
    tooLong(i.bankAccountNo, LIMIT.bankAccountNo, "the account number"),
    tooLong(i.signatoryLabel, LIMIT.signatoryLabel, "the signatory line"),
    tooLong(i.footerLine, LIMIT.footerLine, "the footer line"),
    tooLong(i.defaultPaymentTerms, LIMIT.terms, "the payment terms"),
    tooLong(i.defaultDeliveryTerms, LIMIT.terms, "the delivery terms"),
    tooLong(i.defaultNotes, LIMIT.notes, "the notes"),
    tooLong(i.taxNote, LIMIT.taxNote, "the tax line"),
    tooLong(i.declarationText, LIMIT.declaration, "the declaration"),
    tooLong(i.certificateText, LIMIT.certificate, "the certificate text"),
    tooLong(i.computerGeneratedText, LIMIT.computerGenerated, "the computer-generated line"),
  ];
  const long = checks.find(Boolean);
  if (long) return long;
  if (!i.signatoryLabel.trim()) return "Please write the line printed under the signature (for example Authorised Signatory).";
  if (!isRounding(i.rounding)) return "Please choose how the grand total is rounded from the list.";
  if (!i.copies.length) return "Please keep at least one copy to print.";
  if (i.copies.length > LIMIT.copies) return `Please print at most ${LIMIT.copies} copies.`;
  if (i.copies.some((c) => !c.trim())) return "A copy needs a name, for example Original for Recipient.";
  if (i.copies.some((c) => c.trim().length > LIMIT.copyLabel)) return `Please keep each copy name under ${LIMIT.copyLabel} characters.`;
  if (new Set(i.copies.map((c) => c.trim().toLowerCase())).size !== i.copies.length) return "Two copies have the same name.";
  if (!i.gstRates.length) return "Please give at least one GST rate.";
  if (i.gstRates.length > LIMIT.gstRates) return `Please give at most ${LIMIT.gstRates} GST rates.`;
  if (i.gstRates.some((r) => !Number.isFinite(r) || r < 0 || r > 100)) return "A GST rate must be between 0 and 100.";
  if (i.gstRates.some((r) => Math.abs(r * 100 - Math.round(r * 100)) > 1e-7)) return "A GST rate can have at most two decimal places.";
  if (!Number.isInteger(i.remindDaysBefore) || i.remindDaysBefore < 0 || i.remindDaysBefore > LIMIT.remindDaysBefore) return `Please remind between 0 and ${LIMIT.remindDaysBefore} days before the due date.`;
  if (!Number.isInteger(i.remindEveryDays) || i.remindEveryDays < 1 || i.remindEveryDays > LIMIT.remindEveryDays) return `Please repeat an overdue reminder every 1 to ${LIMIT.remindEveryDays} days.`;
  if (!Number.isInteger(i.fyStartMonth) || i.fyStartMonth < 1 || i.fyStartMonth > 12) return "Please choose the month the financial year starts in, from the list.";
  if (!isEinvoiceMode(i.einvoiceMode)) return "Please choose how the e-invoice details are entered, from the list.";
  return null;
}

/** The text fields as they are saved: trimmed, the PAN and IFSC in capitals, the rates sorted and without repeats. */
export function cleanSettings(i: InvoiceSettingsInput): InvoiceSettingsInput {
  return {
    ...i,
    pan: i.pan.trim().toUpperCase(),
    bankAccountName: i.bankAccountName.trim(),
    bankName: i.bankName.trim(),
    bankBranch: i.bankBranch.trim(),
    bankAccountNo: i.bankAccountNo.trim(),
    bankIfsc: i.bankIfsc.trim().toUpperCase(),
    signatoryLabel: i.signatoryLabel.trim(),
    footerLine: i.footerLine.trim(),
    defaultPaymentTerms: i.defaultPaymentTerms.trim(),
    defaultDeliveryTerms: i.defaultDeliveryTerms.trim(),
    defaultNotes: i.defaultNotes.trim(),
    taxNote: i.taxNote.trim(),
    declarationText: i.declarationText.trim(),
    certificateText: i.certificateText.trim(),
    computerGeneratedText: i.computerGeneratedText.trim(),
    copies: i.copies.map((c) => c.trim()),
    gstRates: [...new Set(i.gstRates.map((r) => Math.round(r * 100) / 100))].sort((a, b) => a - b),
  };
}

/** The institute details an invoice cannot be raised without: some come from Settings (name, address, GSTIN, home state), some from this page. */
export interface InstituteDetails {
  orgName: string;
  orgAddress: string;
  orgGstin: string;
  homeStateCode: string;
  pan: string;
  bankAccountNo: string;
  bankIfsc: string;
}

/** What Accounts still has to fill in before the first tax invoice can be raised, in plain words (empty = ready). */
export function missingInstituteDetails(d: InstituteDetails): string[] {
  const out: string[] = [];
  if (!d.orgName.trim()) out.push("the institute's name (Settings > General)");
  if (!d.orgAddress.trim()) out.push("the institute's address (Settings > General)");
  if (!d.orgGstin.trim()) out.push("the institute's GSTIN (Settings > General)");
  if (!d.homeStateCode.trim()) out.push("the institute's state (Settings > Quotations)");
  if (!d.pan.trim()) out.push("the institute's PAN (Settings > Invoicing)");
  if (!d.bankAccountNo.trim() || !d.bankIfsc.trim()) out.push("the bank account details (Settings > Invoicing)");
  return out;
}

/** The notice shown on the invoice screens and in front of "Raise": null when nothing is missing. */
export function instituteNotice(d: InstituteDetails): string | null {
  const m = missingInstituteDetails(d);
  return m.length ? `Before an invoice can be raised, Accounts has to fill in ${m.length === 1 ? m[0] : `${m.slice(0, -1).join(", ")} and ${m[m.length - 1]}`}.` : null;
}
