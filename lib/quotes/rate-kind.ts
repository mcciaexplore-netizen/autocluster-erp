/**
 * Which of a facility's two list rates a quotation is made at (Issue #113): an MSME customer gets the MSME rate, an OEM, Tier 1 or Tier 2
 * customer the OEM rate. It comes from the customer type the enquiry (or the company) has in the CRM. When there is none, or it does not
 * say which, nothing is guessed: the sentence says what to set. Plain functions: safe in the browser, the server and the tests.
 */
export type ListRateKind = "MSME" | "OEM";

export const RATE_KIND_LABEL: Record<ListRateKind, string> = { MSME: "MSME rate", OEM: "OEM rate" };

export interface RateKindResult {
  kind: ListRateKind | null;
  /** Plain words about why no list rate can be chosen; empty when `kind` is set. */
  problem: string;
  /** The types read, as the CRM names them. */
  types: string[];
}

const IS_MSME = /\bmsme\b/i;
const IS_OEM = /\b(oem|tier[\s-]*[12])\b/i;

/** The kind from the names of the customer types (the CRM's list is editable, so the names are read, as the certificate rule already does). */
export function rateKindOf(typeNames: readonly string[], who: string): RateKindResult {
  const types = [...new Set(typeNames.map((t) => t.trim()).filter(Boolean))];
  const msme = types.some((t) => IS_MSME.test(t));
  const oem = types.some((t) => IS_OEM.test(t));
  const set = "Please set the customer type on the company page (or on the enquiry), then try again.";
  if (msme && !oem) return { kind: "MSME", problem: "", types };
  if (oem && !msme) return { kind: "OEM", problem: "", types };
  if (msme && oem) return { kind: null, problem: `${who} is both an MSME and an OEM / Tier customer, so the list rate (MSME or OEM) cannot be chosen. Please keep one of them. ${set}`, types };
  if (!types.length) return { kind: null, problem: `${who} has no customer type, so the list rate (MSME or OEM) cannot be chosen. ${set}`, types };
  return { kind: null, problem: `The customer type of ${who} (${types.join(", ")}) does not say MSME, OEM, Tier 1 or Tier 2, so the list rate cannot be chosen. ${set}`, types };
}

/** The facility's list rate for this kind, in paise; null when it has none for that kind (staff then type the rate). */
export function listRateFor(kind: ListRateKind | null, f: { rateMsmePaise: number | null; rateOemPaise: number | null }): number | null {
  if (!kind) return null;
  const p = kind === "MSME" ? f.rateMsmePaise : f.rateOemPaise;
  return p != null && p > 0 ? p : null;
}

/**
 * The facility has list rates, but none for this customer's kind (an MSME customer and a facility with only an OEM rate, or the other way
 * round): the list rate cannot be used and nothing is borrowed from the other kind. Plain words for the quotation page and for the refusal on
 * save; empty when the kind is not known, the facility has no list rates at all (staff type the rate), or it has the rate for this kind.
 */
export function missingKindRateProblem(kind: ListRateKind | null, facility: string, f: { rateMsmePaise: number | null; rateOemPaise: number | null }): string {
  if (!kind || !hasAnyListRate(f) || listRateFor(kind, f) != null) return "";
  const label = RATE_KIND_LABEL[kind];
  return `The facility "${facility.trim()}" has no ${label} yet, so its list rate cannot be used for this ${kind} customer. Please fill in the ${label} in Settings > Quotations, or use a special rate or the customer's rate card.`;
}

/** Does the facility have a list rate of either kind? (Then an unclear customer type matters: its rate cannot be checked.) */
export const hasAnyListRate = (f: { rateMsmePaise: number | null; rateOemPaise: number | null }): boolean => (f.rateMsmePaise ?? 0) > 0 || (f.rateOemPaise ?? 0) > 0;
