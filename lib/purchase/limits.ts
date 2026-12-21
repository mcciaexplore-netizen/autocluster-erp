/**
 * How much each kind of text may hold in Purchase: every save path checks these, the screens show a counter or wrap long words.
 * Plain data and plain functions, safe in the browser, the server and the tests.
 */
export const LIMIT = {
  /** A name, a number, a short answer. */
  short: 200,
  /** A line of an address, a term, a remark. */
  line: 500,
  /** A paragraph: customer details, machinery, observations. */
  text: 2000,
  /** A reason (kept in History). */
  reason: 500,
  /** One services or item-group label. */
  label: 120,
  /** How many services one vendor may list. */
  services: 40,
  /** How many lines one request, order or receipt may hold. */
  lines: 200,
  /** How many files one request or receipt may keep. */
  files: 10,
  /** How many preferred vendors one request may name. */
  preferredVendors: 10,
} as const;

export const tooLong = (what: string, max: number) => `Please keep ${what} under ${max.toLocaleString("en-IN")} characters.`;

/** Trims, squeezes blank lines and checks the length. Throws a plain message (the callers wrap it in a UserFacingError). */
export function cleanText(v: unknown, max: number, what: string): string {
  const s = String(v ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  if (s.length > max) throw new Error(tooLong(what, max));
  return s;
}

/** The same for a one-line value: every run of spaces and line breaks becomes one space. */
export function cleanLine(v: unknown, max: number, what: string): string {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  if (s.length > max) throw new Error(tooLong(what, max));
  return s;
}

/** Keeps only the first `max` entries, so one save cannot hold thousands of rows. */
export const capList = <T,>(list: readonly T[], max: number): T[] => list.slice(0, max);
