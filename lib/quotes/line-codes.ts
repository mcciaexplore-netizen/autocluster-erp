/**
 * The HSN / SAC code of a quotation's lines, as the sales order will take it (db/invoicing-so-writer.ts): the facility's own code (Settings >
 * Invoicing), else the quotation's. Plain functions for the form.
 */

/** What a line shows. */
export const lineCode = (facilityCode: string | null | undefined, quotationCode: string): string => facilityCode?.trim() || quotationCode.trim();

/**
 * The code a new quotation starts with: when every facility on it has the same code, that one (parts made in Rapid Prototyping are goods, not a
 * testing service); else the usual code of Settings > Quotations. `facilityCodes` has "" for a facility without a code.
 */
export function startingCode(facilityCodes: readonly string[], usual: string): string {
  const all = new Set(facilityCodes.map((c) => c.trim()));
  const [only] = all;
  return all.size === 1 && only ? only : usual;
}
