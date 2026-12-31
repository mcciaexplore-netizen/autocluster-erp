/**
 * The HSN / SAC code of a quotation's lines (Issue #164). Plain functions for the form, the server and the printed sheet.
 *  - a facility on the department's list: its own code (Settings > Invoicing). One without a code never takes the usual code: the code is typed on
 *    the line, and until then the line says it is needed;
 *  - outsourced work, and a facility that is not on the list: the quotation's code.
 */

export const CODE_NEEDED = "HSN/SAC code needed";

/** A typed code, tidied; null when it is not a code (4 to 8 digits). An empty one is "". */
export function readCode(text: string | null | undefined): string | null {
  const code = (text ?? "").replace(/\s+/g, "");
  return code === "" || /^\d{4,8}$/.test(code) ? code : null;
}
export const CODE_WRONG = "An HSN/SAC code is 4 to 8 digits.";

/** What is kept with the line: its code, "" while it is needed, or null when the quotation's own code applies. `facilityCode` is undefined for a facility not on the list. */
export const codeOfLine = (facilityCode: string | undefined, typed: string | null | undefined): string | null => (facilityCode === undefined ? null : facilityCode.trim() || (readCode(typed) ?? ""));

/**
 * The quotation's own code on a new quotation: when every listed facility on it has the same code, that one (parts made in Rapid Prototyping are
 * goods, not a testing service); else the usual code of Settings > Quotations.
 */
export function startingCode(lineCodes: readonly (string | null)[], usual: string): string {
  const all = new Set(lineCodes.filter((c): c is string => c !== null));
  const [only] = all;
  return all.size === 1 && only ? only : usual;
}

/** What the sheet prints: every code its lines use, once. A line whose code is still needed adds nothing, and never the usual code. */
export function printedCodes(lines: readonly { hsnSac?: string | null }[], quotationCode: string): string {
  return [...new Set(lines.map((l) => l.hsnSac ?? quotationCode.trim()))].filter(Boolean).join(", ");
}

/** The first line of an order or invoice without its code, in plain words; null when every line has one. */
export function missingCodeProblem(lines: readonly { hsnSac: string; description: string }[], what: string): string | null {
  const i = lines.findIndex((l) => !l.hsnSac.trim());
  if (i < 0) return null;
  const d = lines[i].description.trim();
  return `Line ${i + 1}${d ? ` (${d.length > 60 ? `${d.slice(0, 57)}...` : d})` : ""}: HSN/SAC code needed. Please type the code on the line. ${what} needs it on every line.`;
}
