/** How much each kind of text may hold in Maintenance: every save path checks these, the screens wrap long words. */
export const LIMIT = {
  /** An equipment ID, a request number, a certificate number. */
  id: 40,
  /** A machine's name, a make and model, an agency. */
  name: 120,
  /** A location, a serial number, a short answer. */
  short: 200,
  /** A paragraph: the problem, the action taken, notes. */
  text: 2000,
  /** A reason (kept in History). */
  reason: 500,
  /** The most rows one import takes. */
  importRows: 500,
} as const;

export const tooLong = (what: string, max: number) => `Please keep ${what} under ${max.toLocaleString("en-IN")} characters.`;

/** Trims, squeezes blank lines and checks the length. Throws a plain message (the writers wrap it in a UserFacingError). */
export function cleanText(v: unknown, max: number, what: string): string {
  const s = String(v ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  if (s.length > max) throw new Error(tooLong(what, max));
  return s;
}
