import { describe, expect, it } from "vitest";
import { facilityHistoryLine, type FacilityRow } from "./facility-history";

const row = (over: Partial<FacilityRow> = {}): FacilityRow => ({ name: "Demo chamber", ratePerHour: "600.00", rateMsme: "500.00", unitCode: null, isActive: true, ...over });

describe("the History line of a facility save (Issue #113 retest)", () => {
  it("says what each rate is now and what it was", () => {
    expect(facilityHistoryLine("ENV", row(), row({ ratePerHour: "650.00", rateMsme: "520.50" }))).toBe(
      "Facility list of ENV: Demo chamber. MSME rate Rs 520.50 (was Rs 500.00). OEM rate Rs 650.00 (was Rs 600.00). Unit per hour (was per hour).",
    );
  });
  it("a rate that was empty reads 'not set', and a rate that is emptied says what it was", () => {
    expect(facilityHistoryLine("ENV", row({ rateMsme: null }), row({ rateMsme: "45" }))).toContain("MSME rate Rs 45.00 (was not set).");
    expect(facilityHistoryLine("ENV", row(), row({ ratePerHour: null }))).toContain("OEM rate not set (was Rs 600.00).");
    expect(facilityHistoryLine("ENV", row({ ratePerHour: "" }), row({ ratePerHour: "" }))).toContain("OEM rate not set (was not set).");
  });
  it("an unchanged rate still shows both: the old value is always kept", () => {
    expect(facilityHistoryLine("ENV", row(), row())).toContain("MSME rate Rs 500.00 (was Rs 500.00).");
  });
  it("the unit, a new name and switching on or off are in it", () => {
    const l = facilityHistoryLine("RPT", row({ unitCode: "PER_SAMPLE" }), row({ name: "Demo chamber 2", unitCode: "PER_KG", isActive: false }));
    expect(l).toContain("Facility list of RPT: Demo chamber 2 (renamed from Demo chamber).");
    expect(l).toContain("Unit per kg (was per sample).");
    expect(l.endsWith("Switched off.")).toBe(true);
    expect(facilityHistoryLine("RPT", row({ isActive: false }), row())).toContain("Switched on.");
  });
  it("a facility that was just added says so, with its rates and unit", () => {
    expect(facilityHistoryLine("ENV", null, row({ unitCode: "PER_DAY" }))).toBe("Facility list of ENV: added Demo chamber. MSME rate Rs 500.00. OEM rate Rs 600.00. Unit per day. On the list.");
    expect(facilityHistoryLine("ENV", null, row({ rateMsme: null, ratePerHour: null, isActive: false }))).toContain("MSME rate not set. OEM rate not set.");
  });
});
