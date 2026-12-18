/**
 * Matching the recommending authority typed (or picked) on the refund form to an authority of the
 * organisation (pure). The original stored the name as typed and matched it ignoring case and extra
 * spaces (its authority list had names such as "RAJNIKANT  GAIKWAD" with a double space). Here the
 * name is resolved to a real authority of the organisation when the refund is submitted.
 */

/** Lower case, trimmed, runs of spaces collapsed: "  Aniruddha   BRAHMA " -> "aniruddha brahma". */
export function normalizeAuthorityName(name: string | null | undefined): string {
  return (name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export interface NamedAuthority {
  id: string;
  name: string;
}

/** The authorities whose name equals the typed one (ignoring case and extra spaces). Empty text matches nothing. */
export function authoritiesNamed<T extends NamedAuthority>(authorities: readonly T[], typed: string): T[] {
  const wanted = normalizeAuthorityName(typed);
  return wanted ? authorities.filter((a) => normalizeAuthorityName(a.name) === wanted) : [];
}

/** The one authority a typed name means, or null when it is unknown or ambiguous (two authorities share the name). */
export function resolveAuthorityByName<T extends NamedAuthority>(authorities: readonly T[], typed: string): T | null {
  const found = authoritiesNamed(authorities, typed);
  return found.length === 1 ? found[0] : null;
}
