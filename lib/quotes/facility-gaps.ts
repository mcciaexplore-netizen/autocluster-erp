/**
 * Settings > Quotations, "Facilities to complete" (read only): the facilities in use that still have no MSME rate and the ones that still have
 * no unit, each with the Rate Card line's MSME rate and unit as a suggestion when exactly one Rate Card line has the same department and name.
 * Nothing here changes anything: a person reads the suggestion and fills the boxes in the facility list themselves. Plain functions.
 */
export interface GapFacilityIn {
  id: string;
  deptCode: string;
  name: string;
  /** The facility's OEM rate (its older "rate per hour" column), in paise; null when empty. */
  rateOemPaise: number | null;
  rateMsmePaise: number | null;
  /** A code of lib/quotes/units.ts; empty means "not set", which reads per hour. */
  unitCode: string | null;
  active: boolean;
}

export interface RateCardLineIn {
  deptCode: string;
  name: string;
  rateMsmePaise: number;
  rateOemPaise: number;
  /** The Rate Card's unit; its codes are the quotation's unit codes. */
  unitType: string;
}

export interface GapSuggestion {
  rateMsmePaise: number;
  rateOemPaise: number;
  unitCode: string;
}

export interface FacilityGap {
  id: string;
  deptCode: string;
  name: string;
  /** The facility's own OEM rate, so the Rate Card line can be judged against it. */
  ownOemPaise: number | null;
  /** Set only when exactly one Rate Card line has this department and name (capitals and extra spaces ignored). */
  suggestion: GapSuggestion | null;
}

export interface FacilityGaps {
  noMsme: FacilityGap[];
  noUnit: FacilityGap[];
}

const keyOf = (deptCode: string, name: string) => `${deptCode}|${name.trim().toLowerCase()}`;

/** Only facilities marked "In use" count: the others are not offered on a quotation. Input order is kept. */
export function facilityGaps(facilities: readonly GapFacilityIn[], card: readonly RateCardLineIn[]): FacilityGaps {
  const lines = new Map<string, RateCardLineIn[]>();
  for (const l of card) lines.set(keyOf(l.deptCode, l.name), [...(lines.get(keyOf(l.deptCode, l.name)) ?? []), l]);
  const gap = (f: GapFacilityIn): FacilityGap => {
    const one = lines.get(keyOf(f.deptCode, f.name));
    const only = one && one.length === 1 ? one[0] : null;
    return {
      id: f.id,
      deptCode: f.deptCode,
      name: f.name,
      ownOemPaise: f.rateOemPaise,
      suggestion: only ? { rateMsmePaise: only.rateMsmePaise, rateOemPaise: only.rateOemPaise, unitCode: only.unitType } : null,
    };
  };
  const inUse = facilities.filter((f) => f.active);
  return {
    noMsme: inUse.filter((f) => (f.rateMsmePaise ?? 0) <= 0).map(gap),
    noUnit: inUse.filter((f) => !(f.unitCode ?? "").trim()).map(gap),
  };
}
