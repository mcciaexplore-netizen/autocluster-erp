/**
 * The e-invoice details of a tax invoice. ERPOne does not talk to the government's e-invoice system: Accounts gets the IRN there and types
 * it in here after the invoice is raised, together with the acknowledgement and the signed QR text. Nothing is printed until the details
 * have been typed in (no QR, no ACK lines, no IRN, no barcode); the screen says "E-invoice details: not entered".
 *
 * The step sits behind one small interface (EinvoiceProvider). Today there is one implementation, "manual": Accounts types the details.
 * Connecting a provider later means adding a second one here (one that gets the IRN itself) and choosing it in Settings > Invoicing; the
 * writers, the screens and the PDFs only ever talk to the interface.
 */
import { code128Problem } from "./code128";

export const TRANSPORT_MODES = ["Road", "Rail", "Air", "Ship"] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export const EINVOICE_LIMIT = { signedQr: 4000, ackNo: 20 } as const;

/** What Accounts typed: every box is text; a date and time is "YYYY-MM-DDTHH:mm" (India time), as the browser's box gives it. */
export interface EinvoiceInput {
  irn: string;
  ackNo: string;
  ackAt: string;
  signedQr: string;
  ewayNo: string;
  ewayAt: string;
  transportMode: string;
}

export interface EinvoiceClean {
  irn: string | null;
  ackNo: string | null;
  ackAt: Date | null;
  signedQr: string | null;
  ewayNo: string | null;
  ewayAt: Date | null;
  transportMode: string | null;
}

/** "2026-12-20T14:05" in India time (UTC+5:30) as the moment it was. null when it is not a real date and time. */
export function istToDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec((s ?? "").trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const utc = Date.UTC(y, mo - 1, d, h, mi) - (5 * 60 + 30) * 60_000;
  const back = new Date(utc + (5 * 60 + 30) * 60_000);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || back.getUTCHours() !== h) return null;
  return new Date(utc);
}

/** The reverse, for filling the box again: "YYYY-MM-DDTHH:mm" in India time. */
export function dateToIst(d: Date | null | undefined): string {
  if (!d) return "";
  return new Date(d.getTime() + (5 * 60 + 30) * 60_000).toISOString().slice(0, 16);
}

export type EinvoiceResult = { ok: true; value: EinvoiceClean } | { ok: false; message: string };

/**
 * An empty form clears everything. An IRN needs its acknowledgement number and date (they come together from the portal); the signed QR
 * text needs an IRN; an e-way bill number needs its date. The IRN is 64 letters and digits; the e-way bill number is 12 digits.
 */
export function checkEinvoice(i: EinvoiceInput): EinvoiceResult {
  const irn = (i.irn ?? "").replace(/\s+/g, "");
  const ackNo = (i.ackNo ?? "").replace(/\s+/g, "");
  const signedQr = (i.signedQr ?? "").replace(/\s+/g, "");
  const ewayNo = (i.ewayNo ?? "").replace(/\s+/g, "");
  const mode = (i.transportMode ?? "").trim();
  const ackAt = (i.ackAt ?? "").trim();
  const ewayAt = (i.ewayAt ?? "").trim();

  if (irn) {
    if (!/^[0-9a-fA-F]{64}$/.test(irn)) return { ok: false, message: "The IRN must be 64 letters and digits (0 to 9 and A to F), exactly as the e-invoice portal shows it. Please check it and try again." };
    if (code128Problem(irn)) return { ok: false, message: "The IRN has a sign that cannot be printed as a barcode. Please check it." };
    if (!ackNo) return { ok: false, message: "Please enter the acknowledgement number that came with the IRN." };
    if (!ackAt) return { ok: false, message: "Please enter the acknowledgement date and time that came with the IRN." };
  } else if (ackNo || ackAt || signedQr) {
    return { ok: false, message: "The acknowledgement number, date and the signed QR text belong to an IRN. Please enter the IRN too, or clear them." };
  }
  if (ackNo && !/^\d{1,20}$/.test(ackNo)) return { ok: false, message: "The acknowledgement number can have digits only (up to 20)." };
  const ackDate = ackAt ? istToDate(ackAt) : null;
  if (ackAt && !ackDate) return { ok: false, message: "Please choose a valid acknowledgement date and time." };
  if (signedQr) {
    if (signedQr.length > EINVOICE_LIMIT.signedQr) return { ok: false, message: `The signed QR text can have up to ${EINVOICE_LIMIT.signedQr} characters.` };
    if (!/^[\x21-\x7E]+$/.test(signedQr)) return { ok: false, message: "The signed QR text has a sign that is not allowed. Please paste it again exactly as the portal gives it." };
  }

  if (ewayNo && !/^\d{12}$/.test(ewayNo)) return { ok: false, message: "The e-way bill number must be 12 digits." };
  const ewayDate = ewayAt ? istToDate(ewayAt) : null;
  if (ewayAt && !ewayDate) return { ok: false, message: "Please choose a valid e-way bill date and time." };
  if (ewayNo && !ewayAt) return { ok: false, message: "Please enter the date and time of the e-way bill." };
  if (!ewayNo && ewayAt) return { ok: false, message: "Please enter the e-way bill number, or clear its date." };
  if (mode && !(TRANSPORT_MODES as readonly string[]).includes(mode)) return { ok: false, message: "Please choose the mode of transport from the list." };

  return { ok: true, value: { irn: irn ? irn.toLowerCase() : null, ackNo: ackNo || null, ackAt: ackDate, signedQr: signedQr || null, ewayNo: ewayNo || null, ewayAt: ewayDate, transportMode: mode || null } };
}

/** What the invoice prints about the e-invoice: the details when an IRN was entered, otherwise a plain line. */
export const EINVOICE_NOT_ENTERED = "E-invoice details: not entered";

// ---- How the details get in --------------------------------------------------------------------------------------------------------

/** One way of getting the e-invoice details into an invoice. */
export interface EinvoiceProvider {
  mode: string;
  /** What Settings > Invoicing calls it. */
  label: string;
  /** true: a person types the details in after raising. false (a connected provider): the details are fetched, and the form is not shown. */
  typedByHand: boolean;
  /** Turns what was typed (or fetched) into what is stored, or says in plain words what is wrong. */
  prepare(input: EinvoiceInput): EinvoiceResult;
}

/** "Manual entry": no outside call. Accounts gets the IRN outside ERPOne and types it in. */
export const MANUAL_EINVOICE: EinvoiceProvider = {
  mode: "manual",
  label: "Manual entry: Accounts types the IRN, acknowledgement number and date (and the QR text) in after raising",
  typedByHand: true,
  prepare: (input) => checkEinvoice(input),
};

export const EINVOICE_PROVIDERS: Record<string, EinvoiceProvider> = { manual: MANUAL_EINVOICE };
export const EINVOICE_MODES = Object.keys(EINVOICE_PROVIDERS);
export const isEinvoiceMode = (v: unknown): v is string => typeof v === "string" && Object.prototype.hasOwnProperty.call(EINVOICE_PROVIDERS, v);
/** The provider for a mode saved in Settings; an unknown mode falls back to manual entry, never to an outside call. */
export const einvoiceProviderFor = (mode: string | null | undefined): EinvoiceProvider => (isEinvoiceMode(mode) ? EINVOICE_PROVIDERS[mode] : MANUAL_EINVOICE);

export const UNREGISTERED_BUYER = "Unregistered buyer";
