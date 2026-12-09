/**
 * Which saved vendor bank accounts a submitter may be offered. Pure; ported from the original
 * lib/advice/vendor-bank-accounts.ts (isBankAccountVisibleToEmail).
 */

/**
 * True if a bank account with the given `restrictedToEmails` (the raw column value: null or empty
 * means unrestricted) may be shown to the person with `submitterEmail`. Case-insensitive.
 *
 * The route app/api/payment-desk/vendors/[id]/bank-accounts applies the same rule INSIDE its
 * database query (so a restricted account never leaves the server); this function is the reference
 * for that rule and is used by the tests to compare the two.
 */
export function isBankAccountVisibleToEmail(restrictedToEmails: string[] | null, submitterEmail: string): boolean {
  if (!restrictedToEmails || restrictedToEmails.length === 0) return true;
  const normalized = submitterEmail.trim().toLowerCase();
  return restrictedToEmails.some((allowed) => allowed.toLowerCase() === normalized);
}
