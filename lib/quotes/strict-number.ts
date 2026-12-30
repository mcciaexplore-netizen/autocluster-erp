/**
 * The one strict reader for a number or percentage that a person TYPES in the quotation area (Issue #112, Pratik's retest).
 * `Number("0x10")` is 16, `Number("1e1")` is 10 and `Number(" 5 ")` is 5, so Number() must never be the check on typed text.
 * Here a number is digits, then optionally a dot and one or two digits: no sign, no letters, no exponent, no hex, no commas, no spaces inside.
 * Plain functions with no imports: safe in the browser, the server and the tests.
 */

/** Digits, then optionally a dot and 1 to `maxDecimals` digits. Returns the value, or null when the text is anything else (empty included). */
export function strictDecimal(text: string | null | undefined, maxDecimals = 2): number | null {
  const t = String(text ?? "").trim();
  const re = new RegExp(`^\\d{1,15}(\\.\\d{1,${Math.max(1, Math.floor(maxDecimals))}})?$`);
  if (!re.test(t)) return null;
  return Number(t); // safe: the text is only digits and one dot
}

/**
 * A number typed in a box that is sent on as a number (days, hours, a percentage, a quantity): NaN when the text is not digits with at most
 * `maxDecimals` decimals, or is empty, so that every check after it refuses it (Issue #118). A value that already is a number passes as it is.
 */
export function typedNumber(v: unknown, maxDecimals = 0): number {
  if (typeof v === "number") return v;
  if (typeof v !== "string") return Number.NaN;
  return (maxDecimals > 0 ? strictDecimal(v, maxDecimals) : parseWholeStrict(v, 9)) ?? Number.NaN;
}

/**
 * Like typedNumber, for the few boxes that may be below zero (a leave adjustment, the lowest value of a reading): one minus sign straight before
 * the digits is allowed. NaN for anything else, empty included.
 */
export function typedSigned(v: unknown, maxDecimals = 2): number {
  if (typeof v === "number") return v;
  const m = /^(-?)(\d.*)$/.exec(typeof v === "string" ? v.trim() : "");
  const n = m ? strictDecimal(m[2], maxDecimals) : null;
  return n == null ? Number.NaN : m![1] && n !== 0 ? -n : n;
}

/** The plain sentence for a quantity box that is not acceptable; null when it is fine or empty (whether it may be empty is checked elsewhere). */
export function quantityProblem(text: string | null | undefined, what: string, maxDecimals = 3): string | null {
  if (String(text ?? "").trim() === "") return null;
  if (!Number.isNaN(typedNumber(text ?? "", maxDecimals))) return null;
  return maxDecimals > 0 ? `${what} must be digits with up to ${maxDecimals} decimals, for example 1.5. No commas, letters or signs.` : `${what} must be a whole number in digits, for example 3. No commas, letters or signs.`;
}

/** A percentage typed by a person: digits with up to two decimals, from 0 to 100. Null when it is not one (or empty). */
export function parsePercentStrict(text: string | null | undefined): number | null {
  const n = strictDecimal(text, 2);
  return n != null && n >= 0 && n <= 100 ? n : null;
}

/** The plain sentence for a percentage that is not acceptable; null when it is fine or empty (a field may be empty). */
export function percentProblem(text: string | null | undefined, what = "The percentage"): string | null {
  const t = String(text ?? "").trim();
  if (t === "") return null;
  return parsePercentStrict(t) == null ? `${what} must be digits with up to two decimals, from 0 to 100 (for example 10 or 12.5). No letters, signs or spaces.` : null;
}

/**
 * Takes the thousands commas out of a typed number ("1,25,000.50", "125,000"), or null when a comma is anywhere else: "9,5" is not 95 and "22,0,0"
 * is not 2200 (Issue #118). Spaces and the rupee sign are left out too. Text without a comma comes back as it is, for the reader to check.
 */
export function withoutGrouping(text: string | number | null | undefined): string | null {
  const t = String(text ?? "").replace(/[\s₹]/g, "");
  if (!t.includes(",")) return t;
  return /^\d{1,3}(,\d{2,3})*,\d{3}(\.\d*)?$/.test(t) ? t.replace(/,/g, "") : null;
}

/**
 * Rupees typed by a person ("1250", "1,250.5", "Rs" signs and spaces are left out) as whole paise: digits, then optionally a dot and decimals.
 * Null for anything else ("0x10", "1e3", "-5", "12abc", empty). More than two decimals round half up at the paisa. Whole numbers only: no float.
 */
export function parseRupeesStrict(text: string | null | undefined): number | null {
  const t = withoutGrouping(text);
  if (t == null) return null;
  const m = /^(\d{1,11})(?:\.(\d+))?$/.exec(t);
  if (!m) return null;
  const frac = (m[2] ?? "").padEnd(3, "0");
  const paise = Number(m[1]) * 100 + Number(frac.slice(0, 2));
  return frac[2] >= "5" ? paise + 1 : paise;
}

/** A whole number typed by a person (days, counts): digits only, up to `maxDigits`. Null for anything else. */
export function parseWholeStrict(text: string | null | undefined, maxDigits = 6): number | null {
  const t = String(text ?? "").trim();
  return new RegExp(`^\\d{1,${maxDigits}}$`).test(t) ? Number(t) : null;
}

/** A percentage as whole basis points (1% = 100): 1.15 -> 115. Exact for any percentage with up to two decimals. */
export const percentToBasisPoints = (pct: number): number => Math.round(pct * 100);

/**
 * `amountPaise` x `basisPoints` / 10,000, rounded half up, in whole numbers only (no decimals in the middle, so 1.15% of 30.00 is 0.35, not 0.34).
 * Works in BigInt so a very large amount cannot lose a paisa. Never negative: an amount below 0 gives 0.
 */
export function shareOfPaise(amountPaise: number, basisPoints: number): number {
  if (!(amountPaise > 0) || !(basisPoints > 0)) return 0;
  const num = BigInt(Math.round(amountPaise)) * BigInt(Math.round(basisPoints));
  return Number((num + BigInt(5000)) / BigInt(10000));
}
