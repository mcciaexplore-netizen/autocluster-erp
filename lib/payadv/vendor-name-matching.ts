/**
 * Shared vendor-name fuzzy-matching primitives: one normalisation and scoring used by the invoice
 * auto-fill (strict, confident-only auto-select) and by the vendor-request duplicate-check warning
 * (lenient, shown to a person). Callers decide their own threshold and uniqueness gate.
 * Pure: the vendors to compare against are passed in (always the signed-in organisation's own).
 */

export type VendorNameCandidate = { id: string; companyName: string };

/**
 * Internal ledger tags that accounting systems append to a vendor's name (for example "...LLP-CR").
 * They are never part of a real invoice's printed company name, so they are stripped before
 * comparing. An organisation whose books use other tags (or none) passes its own list.
 */
export const DEFAULT_LEDGER_TAGS: readonly string[] = ["cr", "new", "jw"];

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function normalizedVendorName(value: string, ledgerTags: readonly string[] = DEFAULT_LEDGER_TAGS): string {
  let text = value.toLowerCase();
  const tags = ledgerTags.map((tag) => escapeRegExp(tag.trim().toLowerCase())).filter(Boolean);
  if (tags.length > 0) text = text.replace(new RegExp(`(-(${tags.join("|")}))+$`, "i"), "");
  return text
    .replace(/\b(private|pvt|limited|ltd|llp|incorporated|inc|co|company)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function levenshtein(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (left[i - 1] === right[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return previous[right.length];
}

/**
 * Normalised-name similarity score in [0, 1] for every candidate, sorted best-first. 1 = exact
 * normalised match.
 */
export function scoreVendorsByName<T extends VendorNameCandidate>(
  query: string,
  candidates: T[],
  ledgerTags: readonly string[] = DEFAULT_LEDGER_TAGS,
): { vendor: T; score: number }[] {
  const normalizedQuery = normalizedVendorName(query, ledgerTags);
  if (!normalizedQuery) return candidates.map((vendor) => ({ vendor, score: 0 }));
  return candidates
    .map((vendor) => {
      const name = normalizedVendorName(vendor.companyName, ledgerTags);
      if (!name) return { vendor, score: 0 };
      if (name === normalizedQuery) return { vendor, score: 1 };
      const distance = levenshtein(normalizedQuery, name);
      return { vendor, score: 1 - distance / Math.max(normalizedQuery.length, name.length) };
    })
    .sort((a, b) => b.score - a.score);
}
