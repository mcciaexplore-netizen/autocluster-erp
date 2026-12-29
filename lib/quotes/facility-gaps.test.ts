import { describe, expect, it } from "vitest";
import { facilityGaps, type GapFacilityIn, type RateCardLineIn } from "./facility-gaps";

const fac = (id: string, name: string, over: Partial<GapFacilityIn> = {}): GapFacilityIn => ({ id, deptCode: "ENV", name, rateOemPaise: 14_700, rateMsmePaise: 11_100, unitCode: "PER_HOUR", active: true, ...over });
const line = (name: string, over: Partial<RateCardLineIn> = {}): RateCardLineIn => ({ deptCode: "ENV", name, rateMsmePaise: 12_000, rateOemPaise: 14_700, unitType: "PER_SAMPLE", ...over });

describe("Settings > Quotations: facilities that still need an MSME rate or a unit", () => {
  it("counts the facilities in use with no MSME rate (empty or zero) and the ones with no unit, each on its own list", () => {
    const g = facilityGaps(
      [fac("1", "Complete"), fac("2", "No msme", { rateMsmePaise: null }), fac("3", "Zero msme", { rateMsmePaise: 0 }), fac("4", "No unit", { unitCode: null }), fac("5", "Blank unit", { unitCode: "  " }), fac("6", "Neither", { rateMsmePaise: null, unitCode: "" })],
      [],
    );
    expect(g.noMsme.map((f) => f.name)).toEqual(["No msme", "Zero msme", "Neither"]);
    expect(g.noUnit.map((f) => f.name)).toEqual(["No unit", "Blank unit", "Neither"]);
    expect(g.noMsme.length + g.noUnit.length).toBe(6);
  });

  it("a facility that is not in use is not counted, and a facility with an MSME rate and a unit appears on neither list", () => {
    const g = facilityGaps([fac("1", "Retired", { active: false, rateMsmePaise: null, unitCode: null }), fac("2", "Complete")], []);
    expect(g).toEqual({ noMsme: [], noUnit: [] });
  });

  it("suggests the Rate Card line's MSME rate and unit only when exactly one line has the same department and name (capitals and extra spaces ignored)", () => {
    const facilities = [
      fac("1", "  Salt Spray  ", { rateMsmePaise: null, unitCode: null }), // one line: suggested
      fac("2", "Twin", { rateMsmePaise: null, unitCode: null }), // two lines: no suggestion
      fac("3", "Elsewhere", { rateMsmePaise: null, unitCode: null }), // the only line is in another department
      fac("4", "Nowhere", { rateMsmePaise: null, unitCode: null }), // no line
    ];
    const card = [line("salt spray", { rateMsmePaise: 11_100, rateOemPaise: 13_000, unitType: "PER_CC" }), line("Twin"), line("TWIN", { unitType: "PER_KG" }), line("Elsewhere", { deptCode: "RPL" })];
    const g = facilityGaps(facilities, card);
    expect(g.noMsme.map((f) => [f.name.trim(), f.suggestion])).toEqual([
      ["Salt Spray", { rateMsmePaise: 11_100, rateOemPaise: 13_000, unitCode: "PER_CC" }],
      ["Twin", null],
      ["Elsewhere", null],
      ["Nowhere", null],
    ]);
    expect(g.noUnit.map((f) => f.suggestion?.unitCode ?? null)).toEqual(["PER_CC", null, null, null]);
    // The facility's own OEM rate is carried so the line can be judged against it.
    expect(g.noMsme[0].ownOemPaise).toBe(14_700);
  });
});
