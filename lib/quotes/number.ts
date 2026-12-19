/**
 * Quotation numbers: a pattern in Settings > Quotations, e.g. "{prefix}/{dept}/{mm}{yy}/{seq}" gives ACDRI/ENV/1220/72 (the prefix is
 * a setting too). Tokens: {prefix} {dept} {mm} {yy} {fy} {seq} {seq3}. The running number comes from the quotation counter
 * (db/quote-writer.ts nextQuoteSeq): it never goes backwards, so a number is never reused, even after a quotation is cancelled.
 * Plain functions: safe in the browser, the server and the tests.
 */
export const NUMBER_TOKENS = ["{prefix}", "{dept}", "{mm}", "{yy}", "{fy}", "{seq}", "{seq3}"] as const;
export const DEFAULT_NUMBER_PATTERN = "{prefix}/{dept}/{mm}{yy}/{seq}";
const ALLOWED = /^[A-Za-z0-9{}\-/._ ]+$/;

/** What is wrong with the pattern, in plain words; null when it is fine. */
export function patternProblem(pattern: string): string | null {
  const p = pattern.trim();
  if (!p) return "Please write the number pattern.";
  if (p.length > 80) return "Please keep the pattern under 80 characters.";
  if (!ALLOWED.test(p)) return "The pattern may only hold letters, numbers, - / . _ and the {tokens}.";
  const tokens = p.match(/\{[^}]*\}/g) ?? [];
  const bad = tokens.find((t) => !(NUMBER_TOKENS as readonly string[]).includes(t));
  if (bad) return `${bad} is not a token. Use ${NUMBER_TOKENS.join(" ")}.`;
  if (/[{}]/.test(p.replace(/\{[^}]*\}/g, ""))) return "A { or } is not closed.";
  if (!tokens.includes("{seq}") && !tokens.includes("{seq3}")) return "The pattern needs {seq}: the running number that keeps every number different.";
  return null;
}

export interface NumberParts {
  prefix: string;
  dept: string;
  /** The quotation date, YYYY-MM-DD. */
  date: string;
  /** The financial year, e.g. "2026-27". */
  fy: string;
  seq: number;
}

/** The number as written on the sheet. Empty pieces (no prefix set) leave no stray slash. */
export function formatQuoteNumber(pattern: string, p: NumberParts): string {
  const [y, m] = p.date.split("-");
  const out = pattern
    .replace(/\{prefix\}/g, p.prefix.trim())
    .replace(/\{dept\}/g, p.dept)
    .replace(/\{mm\}/g, m ?? "")
    .replace(/\{yy\}/g, (y ?? "").slice(-2))
    .replace(/\{fy\}/g, p.fy)
    .replace(/\{seq3\}/g, String(p.seq).padStart(3, "0"))
    .replace(/\{seq\}/g, String(p.seq));
  return out.replace(/\/{2,}/g, "/").replace(/^\/+|\/+$/g, "").trim();
}

/** "R1", "R2" for revisions and amendments; "S1", "S2" for supplementary quotations. */
export const revisionLabel = (kind: "REVISION" | "AMENDMENT" | "SUPPLEMENTARY", no: number): string => `${kind === "SUPPLEMENTARY" ? "S" : "R"}${no}`;

/** The number with its revision: ACDRI/ENV/1220/72 R1. */
export const withRevision = (quoteNo: string, label: string): string => (label ? `${quoteNo} ${label}` : quoteNo);
