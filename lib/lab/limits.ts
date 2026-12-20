/** How much each kind of text may hold in Lab work: every save path checks these, the screens show a counter or wrap long words. */
export const LIMIT = {
  /** A name, number, short answer. */
  short: 200,
  /** A line of an address, a standard, a remark. */
  line: 500,
  /** A paragraph: requirements, observations, conclusion. */
  text: 4000,
  /** A reason (kept in History). */
  reason: 500,
  /** One cell of a table, or one typed value of a data sheet. */
  cell: 300,
  rows: 200,
  samples: 26,
} as const;

export const tooLong = (what: string, max: number) => `Please keep ${what} under ${max.toLocaleString("en-IN")} characters.`;

/** Trims, squeezes blank lines and checks the length. Throws a plain message (the callers wrap it in a UserFacingError). */
export function cleanText(v: unknown, max: number, what: string): string {
  const s = String(v ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  if (s.length > max) throw new Error(tooLong(what, max));
  return s;
}

/** Test setups etc. keep only the first `max` entries so one save cannot hold thousands of rows. */
export const capList = <T,>(list: readonly T[], max: number): T[] => list.slice(0, max);
