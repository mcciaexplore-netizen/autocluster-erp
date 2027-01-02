import { describe, expect, it } from "vitest";
import { expensePeriod, periodChoices } from "./expenses";
import { DEFAULT_FY_START_MONTH, fyLabel, fyMonthName, fyMonths, fyRange, fyRangeText, fyStartYearOf, isFyStartMonth } from "./financial-year";

describe("the financial year of a day (April to March unless the setting says otherwise)", () => {
  it("31 March belongs to the year that began the April before; 1 April starts the new one", () => {
    expect(fyStartYearOf("2027-03-31", 4)).toBe(2026);
    expect(fyStartYearOf("2027-04-01", 4)).toBe(2027);
    expect(fyStartYearOf("2026-04-01", 4)).toBe(2026);
    expect(fyStartYearOf("2026-03-31", 4)).toBe(2025);
    expect(fyStartYearOf("2026-12-31", 4)).toBe(2026);
    expect(fyStartYearOf("2027-01-01", 4)).toBe(2026);
  });

  it("with the setting at January it is the calendar year: 31 December and 1 January are in different years", () => {
    expect(fyStartYearOf("2026-12-31", 1)).toBe(2026);
    expect(fyStartYearOf("2027-01-01", 1)).toBe(2027);
    expect(fyStartYearOf("2027-03-31", 1)).toBe(2027);
    expect(fyStartYearOf("2027-04-01", 1)).toBe(2027);
  });

  it("follows any other month the setting names: a year that starts in June, or in December", () => {
    expect(fyStartYearOf("2027-05-31", 6)).toBe(2026);
    expect(fyStartYearOf("2027-06-01", 6)).toBe(2027);
    expect(fyStartYearOf("2026-11-30", 12)).toBe(2025);
    expect(fyStartYearOf("2026-12-01", 12)).toBe(2026);
  });

  it("the default month is April, and only a whole month from 1 to 12 is a month", () => {
    expect(DEFAULT_FY_START_MONTH).toBe(4);
    for (const ok of [1, 4, 12]) expect(isFyStartMonth(ok)).toBe(true);
    for (const bad of [0, 13, -1, 4.5, "4", null, undefined, Number.NaN]) expect(isFyStartMonth(bad)).toBe(false);
  });
});

describe("how a financial year is named and covered", () => {
  it('is "Financial year 2026-27" for a year that starts in April 2026, and the bare year when it starts in January', () => {
    expect(fyLabel(2026, 4)).toBe("Financial year 2026-27");
    expect(fyLabel(2025, 4)).toBe("Financial year 2025-26");
    expect(fyLabel(2099, 4)).toBe("Financial year 2099-00");
    expect(fyLabel(2026, 6)).toBe("Financial year 2026-27");
    expect(fyLabel(2026, 1)).toBe("Financial year 2026");
  });

  it("covers 1 April to 31 March: the range ends on the first day AFTER the year", () => {
    expect(fyRange(2026, 4)).toEqual({ start: "2026-04-01", end: "2027-04-01" });
    expect(fyRange(2026, 1)).toEqual({ start: "2026-01-01", end: "2027-01-01" });
    expect(fyRange(2026, 12)).toEqual({ start: "2026-12-01", end: "2027-12-01" });
  });

  it("lists its twelve months in order, crossing the new year (April 2026 to March 2027)", () => {
    const m = fyMonths(2026, 4);
    expect(m).toHaveLength(12);
    expect(m[0]).toBe("2026-04-01");
    expect(m[8]).toBe("2026-12-01");
    expect(m[9]).toBe("2027-01-01");
    expect(m[11]).toBe("2027-03-01");
    expect(fyMonths(2026, 1)[0]).toBe("2026-01-01");
    expect(fyMonths(2026, 1)[11]).toBe("2026-12-01");
    expect(fyMonths(2026, 11)[2]).toBe("2027-01-01");
  });

  it("says it in words", () => {
    expect(fyRangeText(2026, 4)).toBe("April 2026 to March 2027");
    expect(fyRangeText(2026, 1)).toBe("January 2026 to December 2026");
    expect(fyMonthName(4)).toBe("April");
    expect(fyMonthName(1)).toBe("January");
  });
});

describe("the period a page shows follows the financial year", () => {
  it("?year=2026 is Financial year 2026-27: 1 April 2026 up to (not including) 1 April 2027, whatever day it is now", () => {
    for (const today of ["2026-04-01", "2026-12-31", "2027-03-31"]) {
      expect(expensePeriod({ year: "2026" }, today)).toEqual({ kind: "year", value: "2026", label: "Financial year 2026-27", detail: "April 2026 to March 2027", start: "2026-04-01", end: "2027-04-01" });
    }
  });

  it("a year whose first day has not come is not offered: on 31 March 2027 the year 2027 has not started, on 1 April it has", () => {
    expect(expensePeriod({ year: "2027" }, "2027-03-31")).toMatchObject({ kind: "month", value: "2027-03-01" });
    expect(expensePeriod({ year: "2027" }, "2027-04-01")).toMatchObject({ kind: "year", label: "Financial year 2027-28", start: "2027-04-01" });
  });

  it("with the setting at January it is the calendar year: ?year=2026 is Financial year 2026, January to December", () => {
    expect(expensePeriod({ year: "2026" }, "2026-12-31", 1)).toEqual({ kind: "year", value: "2026", label: "Financial year 2026", detail: "January 2026 to December 2026", start: "2026-01-01", end: "2027-01-01" });
    expect(expensePeriod({ year: "2027" }, "2026-12-31", 1)).toMatchObject({ kind: "month" });
    expect(expensePeriod({ year: "2027" }, "2027-01-01", 1)).toMatchObject({ kind: "year", start: "2027-01-01" });
  });

  it("the choices list the financial years from the first entry to the one that holds today, newest first, each named", () => {
    const c = periodChoices("2026-12-31", "2024-06-15");
    expect(c.years).toEqual([
      { value: "2026", label: "Financial year 2026-27" },
      { value: "2025", label: "Financial year 2025-26" },
      { value: "2024", label: "Financial year 2024-25" },
    ]);
    // an entry of 31 March 2024 is in the year that began in 2023; 1 April 2024 in the one that began in 2024
    expect(periodChoices("2026-12-31", "2024-03-31").years.map((y) => y.value)).toEqual(["2026", "2025", "2024", "2023"]);
    expect(periodChoices("2026-12-31", "2024-04-01").years.map((y) => y.value)).toEqual(["2026", "2025", "2024"]);
    // in February the year that holds today began the April before
    expect(periodChoices("2027-02-10", null).years).toEqual([{ value: "2026", label: "Financial year 2026-27" }]);
    // January setting: calendar years
    expect(periodChoices("2026-12-31", "2025-03-01", 1).years).toEqual([
      { value: "2026", label: "Financial year 2026" },
      { value: "2025", label: "Financial year 2025" },
    ]);
  });
});
