import { describe, expect, it } from "vitest";
import { calibrationState, calibrationWarning, calibrationWarnings } from "./calibration";

const testDate = "2026-12-10";

describe("equipment calibration on the day of the test", () => {
  it("is valid on the due date itself and after it, expired the day after, missing when there is no date", () => {
    expect(calibrationState("2026-12-10", testDate)).toBe("OK");
    expect(calibrationState("2027-06-01", testDate)).toBe("OK");
    expect(calibrationState("2026-12-09", testDate)).toBe("EXPIRED");
    expect(calibrationState(null, testDate)).toBe("MISSING");
    expect(calibrationState("", testDate)).toBe("MISSING");
    expect(calibrationState(undefined, testDate)).toBe("MISSING");
  });

  it("warns in plain words, naming the machine and its ID, and says nothing when the calibration is fine", () => {
    expect(calibrationWarning({ name: "Salt spray chamber", machineCode: "SSC-01", calibrationDueOn: "2027-01-01" }, testDate)).toBeNull();
    expect(calibrationWarning({ name: "Salt spray chamber", machineCode: "SSC-01", calibrationDueOn: null }, testDate)).toBe("Salt spray chamber (SSC-01) has no calibration due date, so its calibration cannot be shown as valid.");
    expect(calibrationWarning({ name: "Thermal shock chamber", machineCode: null, calibrationDueOn: "2026-11-28" }, testDate)).toBe("Thermal shock chamber was due for calibration on 2026-11-28, before the test date 2026-12-10.");
  });

  it("writes dates the way the caller wants them", () => {
    const f = (d: string) => d.split("-").reverse().join("/");
    expect(calibrationWarning({ name: "Oven", calibrationDueOn: "2026-11-28" }, testDate, f)).toBe("Oven was due for calibration on 28/11/2026, before the test date 10/12/2026.");
  });

  it("lists every machine that needs a look, in order, and an empty list has no warnings", () => {
    const list = [
      { name: "A", calibrationDueOn: "2027-01-01" },
      { name: "B", machineCode: "B-2", calibrationDueOn: null },
      { name: "C", calibrationDueOn: "2026-01-01" },
    ];
    const w = calibrationWarnings(list, testDate);
    expect(w).toHaveLength(2);
    expect(w[0]).toMatch(/^B \(B-2\) has no calibration due date/);
    expect(w[1]).toMatch(/^C was due for calibration/);
    expect(calibrationWarnings([], testDate)).toEqual([]);
  });
});
