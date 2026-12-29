/**
 * Authorised rates and discounts for ACDRI's quotations.
 *  - A facility's list rate comes from Settings > Quotations: the MSME rate for an MSME customer, else the OEM rate, per the facility's unit
 *    (Issues #113, #114); empty until ACDRI fills it in: staff then type the rate.
 *  - A customer's rate card says what is authorised for that customer, for a period. An approved special rate does too.
 *  - Any rate that differs from what is authorised is a deviation and needs the approval table's row 1. So does a rate typed for a facility
 *    on the list that has no list rate (Pratik, 29 Dec 2026).
 *  - Discounts are tick boxes. MCCIA and MSME ones need a certificate on the company that has not expired.
 * Plain functions: safe in the browser, the server and the tests.
 */
export interface RateRow {
  kind: "CARD" | "SPECIAL";
  facility: string;
  deptCode: string | null;
  ratePaise: number;
  validFrom: string;
  validTo: string | null;
  /** Only ACTIVE rows count. */
  status: string;
}

export type RateSource = "SPECIAL" | "CARD" | "LIST" | "TYPED";
export interface Authorised {
  ratePaise: number;
  source: Exclude<RateSource, "TYPED">;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
export const sameFacility = (a: string, b: string): boolean => norm(a) === norm(b);

/** A rate row is in force on a date when it is active and the date falls in its period (no end date = no end). */
export const inForce = (r: Pick<RateRow, "validFrom" | "validTo" | "status">, on: string): boolean => r.status === "ACTIVE" && r.validFrom <= on && (!r.validTo || r.validTo >= on);

/** What is authorised for this customer and facility on this date: an approved special rate, else the customer's rate card, else the facility list. */
export function authorisedRate(facility: string, deptCode: string | null, on: string, rows: readonly RateRow[], listRatePaise: number | null): Authorised | null {
  const mine = rows.filter((r) => sameFacility(r.facility, facility) && (!r.deptCode || !deptCode || r.deptCode === deptCode) && inForce(r, on));
  // The newest period wins when two overlap.
  const pick = (kind: RateRow["kind"]) => mine.filter((r) => r.kind === kind).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0];
  const special = pick("SPECIAL");
  if (special) return { ratePaise: special.ratePaise, source: "SPECIAL" };
  const card = pick("CARD");
  if (card) return { ratePaise: card.ratePaise, source: "CARD" };
  if (listRatePaise != null && listRatePaise > 0) return { ratePaise: listRatePaise, source: "LIST" };
  return null;
}

/** Does this typed rate depart from what is authorised? With nothing authorised there is nothing to depart from. */
export const isDeviation = (ratePaise: number, auth: Authorised | null): boolean => !!auth && ratePaise !== auth.ratePaise;

/** Is a rate below what is authorised? (A revision needs approval only then, or when the payment terms change.) */
export const isBelow = (ratePaise: number, auth: Authorised | null): boolean => !!auth && ratePaise < auth.ratePaise;

// ---- Discounts --------------------------------------------------------------------------------------------------------

export interface DiscountKindDef {
  key: string;
  label: string;
  /** Which certificate on the company must be current: "MCCIA", "MSME", or none. */
  certificate: "MCCIA" | "MSME" | null;
}

/** The four tick boxes. Their percentages are settings and are empty until ACDRI gives them. */
export const DISCOUNT_KINDS: DiscountKindDef[] = [
  { key: "MCCIA", label: "MCCIA member", certificate: "MCCIA" },
  { key: "MSME", label: "MSME", certificate: "MSME" },
  { key: "STARTUP", label: "Startup", certificate: null },
  { key: "INCUBATEE", label: "Incubatee", certificate: null },
];

export interface CertificateRow {
  kind: string;
  expiresOn: string | null;
}

const long = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Why a discount box cannot be ticked (no current certificate), or null when it can. A certificate with no end date does not run out. */
export function certificateProblem(kind: DiscountKindDef, certs: readonly CertificateRow[], today: string): string | null {
  if (!kind.certificate) return null;
  const mine = certs.filter((c) => c.kind === kind.certificate);
  if (!mine.length) return `This company has no ${kind.certificate} certificate on file. Add it on the company page first.`;
  if (mine.some((c) => !c.expiresOn || c.expiresOn >= today)) return null;
  const latest = mine.map((c) => c.expiresOn as string).sort().at(-1) as string;
  return `The ${kind.certificate} certificate ran out on ${long(latest)}. Update it on the company page first.`;
}

/** A current certificate that runs out within the alert days: the box can be ticked, with a warning. */
export function certificateWarning(kind: DiscountKindDef, certs: readonly CertificateRow[], today: string, alertDays: number): string | null {
  if (!kind.certificate || certificateProblem(kind, certs, today)) return null;
  const dates = certs.filter((c) => c.kind === kind.certificate && c.expiresOn).map((c) => c.expiresOn as string);
  if (!dates.length || certs.some((c) => c.kind === kind.certificate && !c.expiresOn)) return null;
  const latest = dates.sort().at(-1) as string;
  const days = Math.round((new Date(`${latest}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86400000);
  return days <= alertDays ? `The ${kind.certificate} certificate runs out on ${long(latest)} (${days} day${days === 1 ? "" : "s"}).` : null;
}
