/**
 * Vendor-name fuzzy matching, ported from the original lib/advice/vendor-name-matching.ts (same
 * algorithm and thresholds). Pure. Used to warn about a possible duplicate vendor, and available to
 * the invoice auto-fill and the vendor requests.
 *
 * One difference: the original stripped MCCIA's own internal ledger tags ("-CR", "-NEW", "-JW") from
 * names. That is one organisation's habit, so it is now a parameter: pass the tags an organisation
 * uses as `ignoreSuffixTags`; by default nothing is stripped.
 */

export type VendorNameCandidate = { id: string; companyName: string };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function normalizedVendorName(value: string, ignoreSuffixTags: string[] = []): string {
  let v = value.toLowerCase();
  const tags = ignoreSuffixTags.map((t) => t.trim().toLowerCase().replace(/^-/, "")).filter(Boolean);
  if (tags.length) v = v.replace(new RegExp(`(-(${tags.map(escapeRe).join("|")}))+$`, "i"), "");
  return v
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
 * Normalized-name similarity score in [0, 1] for every candidate, sorted best-first. 1 = exact
 * normalized match. Callers decide their own threshold / uniqueness gate.
 */
export function scoreVendorsByName<T extends VendorNameCandidate>(query: string, candidates: T[], ignoreSuffixTags: string[] = []): { vendor: T; score: number }[] {
  const normalizedQuery = normalizedVendorName(query, ignoreSuffixTags);
  if (!normalizedQuery) return candidates.map((vendor) => ({ vendor, score: 0 }));
  return candidates
    .map((vendor) => {
      const name = normalizedVendorName(vendor.companyName, ignoreSuffixTags);
      if (!name) return { vendor, score: 0 };
      if (name === normalizedQuery) return { vendor, score: 1 };
      const distance = levenshtein(normalizedQuery, name);
      return { vendor, score: 1 - distance / Math.max(normalizedQuery.length, name.length) };
    })
    .sort((a, b) => b.score - a.score);
}
