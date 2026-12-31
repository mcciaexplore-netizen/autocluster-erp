/**
 * The two sides of a sales order or invoice (bill-to and ship-to), copied from the CRM company on the day so that a later change in the
 * CRM never changes a raised invoice; and the GST check that decides whether an invoice can be raised to this buyer.
 */
import { GSTIN_REGEX, PAN_REGEX, PINCODE_REGEX, parseGstin, stateByCode } from "@/lib/india";
import { emptyParty, type InvoiceParty } from "./types";

export const PARTY_LIMIT = { name: 200, addressLine: 200, addressLines: 4, city: 80 } as const;

export interface CompanyRow {
  name: string;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
  gstRegistered: boolean | null;
  gstin: string | null;
  pan: string | null;
}

/** A party from a CRM company. */
export function partyFromCompany(c: CompanyRow): InvoiceParty {
  const gstin = (c.gstin ?? "").trim().toUpperCase();
  const code = (c.stateCode ?? "").trim() || (GSTIN_REGEX.test(gstin) ? gstin.slice(0, 2) : "");
  return {
    name: c.name.trim(),
    addressLines: [c.addressLine1, c.addressLine2].map((x) => (x ?? "").trim()).filter(Boolean),
    city: (c.city ?? "").trim(),
    pincode: (c.pincode ?? "").trim(),
    stateCode: code,
    stateName: stateByCode(code)?.name ?? "",
    gstin,
    pan: (c.pan ?? "").trim().toUpperCase(),
    gstRegistered: c.gstRegistered,
  };
}

/** What a person typed for a party, cleaned: trimmed, upper-case numbers, the state name from its code, empty address lines dropped. */
export function cleanParty(p: InvoiceParty): InvoiceParty {
  const gstin = (p.gstin ?? "").replace(/\s+/g, "").toUpperCase();
  const stateCode = (p.stateCode ?? "").trim();
  return {
    name: (p.name ?? "").trim(),
    addressLines: (p.addressLines ?? []).map((x) => (x ?? "").trim()).filter(Boolean),
    city: (p.city ?? "").trim(),
    pincode: (p.pincode ?? "").trim(),
    stateCode,
    stateName: stateByCode(stateCode)?.name ?? "",
    gstin,
    pan: (p.pan ?? "").replace(/\s+/g, "").toUpperCase(),
    gstRegistered: p.gstRegistered ?? null,
  };
}

/** Problems with a party that stop it being saved, in plain words (empty = fine). `label` is "Bill to" or "Ship to". */
export function partyProblem(p: InvoiceParty, label: string): string | null {
  if (!p.name) return `${label}: please write the company name.`;
  if (p.name.length > PARTY_LIMIT.name) return `${label}: the company name can have up to ${PARTY_LIMIT.name} letters.`;
  if (p.addressLines.length > PARTY_LIMIT.addressLines) return `${label}: the address can have up to ${PARTY_LIMIT.addressLines} lines.`;
  if (p.addressLines.some((l) => l.length > PARTY_LIMIT.addressLine)) return `${label}: an address line can have up to ${PARTY_LIMIT.addressLine} letters.`;
  if (p.city.length > PARTY_LIMIT.city) return `${label}: the city can have up to ${PARTY_LIMIT.city} letters.`;
  if (p.pincode && !PINCODE_REGEX.test(p.pincode)) return `${label}: the pincode must be 6 digits.`;
  if (p.stateCode && !stateByCode(p.stateCode)) return `${label}: please choose the state from the list.`;
  if (p.gstin && !GSTIN_REGEX.test(p.gstin)) return `${label}: the GST number must be 15 letters and digits, like 27ABCDE1234F1Z5 (check each character).`;
  if (p.pan && !PAN_REGEX.test(p.pan)) return `${label}: the PAN must be 10 characters, like ABCDE1234F.`;
  return null;
}

export type BuyerGate = { ok: true; unregistered: boolean } | { ok: false; message: string };

/**
 * Can a tax invoice be raised to this buyer?
 *   - a GST number that is valid: yes, a registered buyer (the IRN is added later by Accounts);
 *   - the company is marked "not registered for GST" and has no GST number: yes, as an "Unregistered buyer" (GST is still charged by the
 *     place of supply, and no IRN is needed), as long as the buyer's state is known;
 *   - the company is marked registered, or nobody has recorded it, and there is no GST number: NO, with a plain notice. The invoice
 *     would otherwise go out without the number the buyer needs to claim the tax.
 * `stateNotNeeded`: the tax of this document does not come from the buyer's state (a rent bill: rent is on a property, so the tax follows the property's
 *   state, which is the invoice's own place of supply), so an unregistered buyer is allowed without a state. Everything else in the gate stays.
 */
export function buyerGate(p: InvoiceParty, opts: { stateNotNeeded?: boolean } = {}): BuyerGate {
  const gstin = p.gstin.trim().toUpperCase();
  if (gstin) {
    if (!GSTIN_REGEX.test(gstin)) return { ok: false, message: "The buyer's GST number is not valid. Please correct it in the company's details, then try again." };
    if (p.gstRegistered === false) return { ok: false, message: "The company is marked as not registered for GST, but it has a GST number. Please correct the company's details, then try again." };
    return { ok: true, unregistered: false };
  }
  if (p.gstRegistered === false) {
    // The state decides CGST and SGST or IGST, and an unregistered buyer has no GST number to take it from.
    if (!opts.stateNotNeeded && !stateOfParty(p)) return { ok: false, message: "This buyer is not registered for GST, so the invoice needs the buyer's state. Please choose the state in the company's details, then raise the invoice." };
    return { ok: true, unregistered: true };
  }
  if (p.gstRegistered === true) return { ok: false, message: "This company is registered for GST but its GST number is not filled in. Please add it in the company's details, then raise the invoice." };
  return { ok: false, message: "It is not known whether this company is registered for GST, and it has no GST number. Please fill in the GST number (or mark it as not registered) in the company's details, then raise the invoice." };
}

/** The state a party is in: its own code, else the state in its GST number. */
export function stateOfParty(p: InvoiceParty): string {
  if (p.stateCode) return p.stateCode;
  return parseGstin(p.gstin).stateCode ?? "";
}

export { emptyParty };
