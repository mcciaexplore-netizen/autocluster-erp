/**
 * Which of a facility's two list rates a quotation is made at (Issue #113): an MSME customer gets the MSME rate, an OEM, Tier 1 or Tier 2
 * customer the OEM rate. It comes from the customer type the enquiry (or the company) has in the CRM, and from the company's customer tags:
 * in ACDRI's CRM "OEM", "Tier 1" and "Tier 2" are tags (Settings > CRM > Customer tags), so a tag with one of those names counts as OEM too.
 * Names are matched whole and exactly (see isMsmeName / isOemName).
 * When there is none, or it does not say which, nothing is guessed: the sentence says what to set. Plain functions: safe in the browser, the server and the tests.
 */
export type ListRateKind = "MSME" | "OEM";

export const RATE_KIND_LABEL: Record<ListRateKind, string> = { MSME: "MSME rate", OEM: "OEM rate" };

export interface RateKindResult {
  kind: ListRateKind | null;
  /** Plain words about why no list rate can be chosen; empty when `kind` is set. */
  problem: string;
  /** The types read, as the CRM names them. */
  types: string[];
  /** The customer tags that said OEM (OEM, Tier 1, Tier 2); empty when the answer came from the types, or no kind was chosen. */
  tags: string[];
}

/**
 * The names that decide the list rate, matched WHOLE and exactly (spaces at the ends and capital letters are ignored, nothing else): "MSME" for the MSME
 * rate; "OEM", "Tier 1" and "Tier 2" for the OEM rate. A name that only contains one of them ("Non-OEM", "Non-MSME", "Supplier to OEM", "Tier 10") is
 * another type and never counts.
 */
const nameOf = (s: string) => s.trim().toLowerCase();
export const isMsmeName = (s: string): boolean => nameOf(s) === "msme";
export const isOemName = (s: string): boolean => ["oem", "tier 1", "tier 2"].includes(nameOf(s));

/** A name that chooses the list rate: MSME, OEM, Tier 1 or Tier 2. */
export const decidesRate = (s: string): boolean => isMsmeName(s) || isOemName(s);

/** A new enquiry must carry at least one customer type that chooses the list rate; any others may be added. */
export const NEED_CUSTOMER_TYPE = "Please choose the customer type: MSME, OEM, Tier 1 or Tier 2. You can add others too.";
/** Said while both are chosen (never blocks the enquiry): a quotation refuses such a customer, because the list rate is not guessed. */
export const BOTH_CUSTOMER_TYPES = "Both MSME and OEM / Tier are chosen. The enquiry can be saved, but a quotation can't pick its list rate until only one of them is left.";

const clean = (names: readonly string[]) => [...new Set(names.map((t) => t.trim()).filter(Boolean))];

/**
 * The kind from the names of the customer types (the CRM's list is editable, so the names are read, as the certificate rule already does) and, for
 * OEM, Tier 1 and Tier 2, from the names of the company's customer tags. Only the types can say MSME. A company that is MSME and also tagged OEM,
 * Tier 1 or Tier 2 is not guessed (both), and neither is one tagged only Tier 3 or the like: the sentence says what to set.
 */
export function rateKindOf(typeNames: readonly string[], who: string, tagNames: readonly string[] = []): RateKindResult {
  const types = clean(typeNames);
  const allTags = clean(tagNames);
  const oemTags = allTags.filter(isOemName);
  const msme = types.some(isMsmeName);
  const oem = types.some(isOemName) || oemTags.length > 0;
  const set = "Please set the customer type on the company page (or on the enquiry), then try again.";
  if (msme && !oem) return { kind: "MSME", problem: "", types, tags: [] };
  if (oem && !msme) return { kind: "OEM", problem: "", types, tags: oemTags };
  if (msme && oem) return { kind: null, problem: `${who} is both an MSME and an OEM / Tier customer, so the list rate (MSME or OEM) cannot be chosen. Please keep one of them. ${set}`, types, tags: oemTags };
  // Every new company already carries a tag or two (such as "New Customer"), so the sentences do not list the tags: they stay as they were.
  if (!types.length) return { kind: null, problem: `${who} has no customer type, so the list rate (MSME or OEM) cannot be chosen. ${set}`, types, tags: [] };
  return { kind: null, problem: `The customer type of ${who} (${types.join(", ")}) does not say MSME, OEM, Tier 1 or Tier 2, so the list rate cannot be chosen. ${set}`, types, tags: [] };
}

/**
 * Which list rate a quotation gets, from the enquiry's and the company's customer types (Issue #113). Only the types named MSME, OEM, Tier 1 and
 * Tier 2 decide; every other type (MCCIA member, MNC, Startup, PSU ...) is read past: it neither decides nor blocks.
 *   1. The enquiry's own types that decide come FIRST and decide alone: a company that is OEM on its page but MSME on this enquiry gets the MSME rate.
 *   2. When the enquiry has none that decides, the company's types (and its customer tags, as before) decide.
 *   3. Both an MSME and an OEM / Tier on the side that decides: refused with the plain sentence (which rate such a company gets is not guessed).
 * Nothing deciding on either side: the sentence says what to set, as before.
 */
export function rateKindFor(s: { enquiryTypes: readonly string[]; companyTypes: readonly string[]; tags?: readonly string[] }, who: string): RateKindResult {
  const enquiry = clean(s.enquiryTypes);
  const deciding = enquiry.filter(decidesRate);
  if (deciding.length) return rateKindOf(deciding, who);
  return rateKindOf(clean([...enquiry, ...s.companyTypes]), who, s.tags ?? []);
}

export interface LineRate {
  rateSource: string;
  rateKind?: ListRateKind | null;
}

/** "line 1", "lines 1 and 3", "lines 1, 2 and 4". */
export function lineNumbersText(nos: readonly number[]): string {
  if (nos.length === 1) return `line ${nos[0]}`;
  return `lines ${nos.slice(0, -1).join(", ")} and ${nos[nos.length - 1]}`;
}

/**
 * The note on the sheet about the list rates (Issue #113 retest), from what each LINE used. A line counts as a list-rate line only when it was priced at
 * the facility's list rate (rateSource LIST); a line with a special rate, a customer rate card rate or a typed rate is never described as an MSME or OEM
 * rate. A quotation whose lines used both kinds says it is a mix. `quotationKind` is the kind saved on the quotation itself: it is what a list-rate line
 * saved before lines carried their own kind used. Empty when no line used a list rate.
 */
export function rateNoteOf(lines: readonly LineRate[], quotationKind: ListRateKind | null | undefined): string {
  const byKind: Record<ListRateKind, number[]> = { MSME: [], OEM: [] };
  lines.forEach((l, i) => {
    if (l.rateSource !== "LIST") return;
    const kind = l.rateKind ?? quotationKind ?? null;
    if (kind) byKind[kind].push(i + 1);
  });
  const used = (Object.keys(byKind) as ListRateKind[]).filter((k) => byKind[k].length);
  if (!used.length) return "";
  const others = lines.length - used.reduce((n, k) => n + byKind[k].length, 0);
  const otherWords = others === 0 ? "" : others === 1 ? " The other line has a special, customer or typed rate." : " The other lines have special, customer or typed rates.";
  if (used.length === 1) {
    const k = used[0];
    return others === 0 ? `Facility list rates used: ${RATE_KIND_LABEL[k]}.` : `Facility list rates used: ${RATE_KIND_LABEL[k]} on ${lineNumbersText(byKind[k])}.${otherWords}`;
  }
  return `Facility list rates used: a mix of the two (${used.map((k) => `${RATE_KIND_LABEL[k]} on ${lineNumbersText(byKind[k])}`).join(", ")}).${otherWords}`;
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
