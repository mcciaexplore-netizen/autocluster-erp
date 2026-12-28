/**
 * The line Settings > History keeps when a facility on the quotation list is saved (Issue #113 retest): what each rate and the unit are NOW and what they WERE,
 * so a change of a rate can be traced back. Plain words, no database: safe in the browser, the server and the tests.
 */
import { unitOf } from "./units";

export interface FacilityRow {
  name: string;
  /** The OEM rate (OEM, Tier 1, Tier 2), rupees as saved ("60.00"), or empty. */
  ratePerHour: string | null;
  /** The MSME rate, rupees as saved, or empty. */
  rateMsme: string | null;
  unitCode: string | null;
  isActive: boolean;
}

const rs = (x: string | null | undefined): string => (x == null || x.trim() === "" || !Number.isFinite(Number(x)) ? "not set" : `Rs ${Number(x).toFixed(2)}`);
const per = (f: FacilityRow): string => unitOf(f.unitCode).per;

/** `before` is null for a facility that was just added. */
export function facilityHistoryLine(dept: string, before: FacilityRow | null, now: FacilityRow): string {
  if (!before) {
    return [`Facility list of ${dept}: added ${now.name}.`, `MSME rate ${rs(now.rateMsme)}.`, `OEM rate ${rs(now.ratePerHour)}.`, `Unit ${per(now)}.`, now.isActive ? "On the list." : "Switched off."].join(" ");
  }
  const sentences = [
    `Facility list of ${dept}: ${now.name}${before.name !== now.name ? ` (renamed from ${before.name})` : ""}.`,
    `MSME rate ${rs(now.rateMsme)} (was ${rs(before.rateMsme)}).`,
    `OEM rate ${rs(now.ratePerHour)} (was ${rs(before.ratePerHour)}).`,
    `Unit ${per(now)} (was ${per(before)}).`,
  ];
  if (before.isActive !== now.isActive) sentences.push(now.isActive ? "Switched on." : "Switched off.");
  return sentences.join(" ");
}
