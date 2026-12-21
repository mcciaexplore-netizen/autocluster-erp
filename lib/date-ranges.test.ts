import { describe, expect, it } from "vitest";
import { customRange, inRange, isIsoDate, PERIOD_KINDS, rangeFor, rangeFromParams, rangeToParams, shiftRange } from "./date-ranges";

describe("date ranges", () => {
  it("a day is one day", () => {
    const r = rangeFor("day", "2026-12-19");
    expect([r.from, r.to]).toEqual(["2026-12-19", "2026-12-19"]);
    expect(r.label).toContain("19 Dec 2026");
  });

  it("a week runs Monday to Sunday", () => {
    // 19 Dec 2026 is a Saturday.
    const r = rangeFor("week", "2026-12-19");
    expect([r.from, r.to]).toEqual(["2026-12-14", "2026-12-20"]);
    // A Monday stays in its own week, a Sunday too.
    expect(rangeFor("week", "2026-12-14").from).toBe("2026-12-14");
    expect(rangeFor("week", "2026-12-20").from).toBe("2026-12-14");
  });

  it("a month covers its first to last day, leap years included", () => {
    expect(rangeFor("month", "2026-12-19")).toMatchObject({ from: "2026-12-01", to: "2026-12-31", label: "December 2026" });
    expect(rangeFor("month", "2028-02-10").to).toBe("2028-02-29");
    expect(rangeFor("month", "2027-02-10").to).toBe("2027-02-28");
  });

  it("quarters, half-years and the year follow the financial year, April to March", () => {
    expect(rangeFor("quarter", "2026-12-19")).toMatchObject({ from: "2026-10-01", to: "2026-12-31" });
    expect(rangeFor("quarter", "2027-02-01")).toMatchObject({ from: "2027-01-01", to: "2027-03-31" });
    expect(rangeFor("quarter", "2026-04-01")).toMatchObject({ from: "2026-04-01", to: "2026-06-30" });
    expect(rangeFor("half", "2026-12-19")).toMatchObject({ from: "2026-10-01", to: "2027-03-31" });
    expect(rangeFor("half", "2026-05-02")).toMatchObject({ from: "2026-04-01", to: "2026-09-30" });
    expect(rangeFor("year", "2026-12-19")).toMatchObject({ from: "2026-04-01", to: "2027-03-31" });
    // January to March belong to the financial year that began the April before.
    expect(rangeFor("year", "2027-01-15")).toMatchObject({ from: "2026-04-01", to: "2027-03-31" });
    expect(rangeFor("year", "2027-01-15").label).toContain("2026-27");
  });

  it("a financial year that starts in another month moves the quarters, half-years and the year with it", () => {
    // January start: the financial year is the calendar year.
    expect(rangeFor("year", "2026-12-19", 1)).toMatchObject({ from: "2026-01-01", to: "2026-12-31", label: "Financial year 2026" });
    expect(rangeFor("quarter", "2026-12-19", 1)).toMatchObject({ from: "2026-10-01", to: "2026-12-31" });
    expect(rangeFor("quarter", "2026-02-01", 1)).toMatchObject({ from: "2026-01-01", to: "2026-03-31" });
    expect(rangeFor("half", "2026-08-02", 1)).toMatchObject({ from: "2026-07-01", to: "2026-12-31" });
    // July start: 19 Dec 2026 is in the year that began on 1 July 2026, third month of the second quarter.
    expect(rangeFor("year", "2026-12-19", 7)).toMatchObject({ from: "2026-07-01", to: "2027-06-30", label: "Financial year 2026-27" });
    expect(rangeFor("year", "2026-03-05", 7)).toMatchObject({ from: "2025-07-01", to: "2026-06-30" });
    expect(rangeFor("quarter", "2026-12-19", 7)).toMatchObject({ from: "2026-10-01", to: "2026-12-31" });
    expect(rangeFor("quarter", "2026-08-19", 7)).toMatchObject({ from: "2026-07-01", to: "2026-09-30" });
    expect(rangeFor("half", "2027-02-10", 7)).toMatchObject({ from: "2027-01-01", to: "2027-06-30" });
    // The default is still April.
    expect(rangeFor("year", "2026-12-19")).toEqual(rangeFor("year", "2026-12-19", 4));
    // Moving by a period keeps the start month, and back again returns to the same range.
    for (const start of [1, 4, 7, 10]) {
      for (const kind of PERIOD_KINDS) {
        const r = rangeFor(kind, "2026-12-19", start);
        const back = shiftRange(shiftRange(r, 1, start), -1, start);
        expect([back.from, back.to]).toEqual([r.from, r.to]);
        expect(r.from <= "2026-12-19" && "2026-12-19" <= r.to).toBe(true);
      }
    }
    // A page address with a year in it is read with the same start month.
    expect(rangeFromParams({ range: "year", on: "2026-12-19" }, "2026-12-21", 1)).toMatchObject({ from: "2026-01-01", to: "2026-12-31" });
  });

  it("moving to the previous or next period keeps the kind", () => {
    for (const kind of PERIOD_KINDS) {
      const r = rangeFor(kind, "2026-12-19");
      const next = shiftRange(r, 1);
      const back = shiftRange(next, -1);
      expect(next.kind).toBe(kind);
      expect(next.from > r.to).toBe(true);
      expect([back.from, back.to]).toEqual([r.from, r.to]);
    }
    expect(shiftRange(rangeFor("month", "2026-12-19"), 1)).toMatchObject({ from: "2027-01-01", to: "2027-01-31" });
    expect(shiftRange(rangeFor("quarter", "2026-12-19"), -1)).toMatchObject({ from: "2026-07-01", to: "2026-09-30" });
    expect(shiftRange(rangeFor("year", "2026-12-19"), -1)).toMatchObject({ from: "2025-04-01", to: "2026-03-31" });
  });

  it("a custom range fixes dates given the wrong way round and refuses made-up dates", () => {
    expect(customRange("2026-12-10", "2026-12-01")).toMatchObject({ kind: "custom", from: "2026-12-01", to: "2026-12-10" });
    expect(customRange("2026-02-30", "2026-03-01")).toBeNull();
    expect(customRange("tomorrow", "2026-03-01")).toBeNull();
    const same = customRange("2026-12-05", "2026-12-05")!;
    expect(same.from).toBe(same.to);
    // A custom range does not move.
    expect(shiftRange(same, 1)).toBe(same);
  });

  it("goes into the page address and comes back out the same", () => {
    const month = rangeFor("month", "2026-12-19");
    expect(rangeFromParams(rangeToParams(month), "2026-12-19")).toEqual(month);
    const custom = customRange("2026-11-01", "2026-11-15")!;
    expect(rangeFromParams(rangeToParams(custom), "2026-12-19")).toEqual(custom);
    expect(rangeToParams(null)).toEqual({ range: null, on: null, from: null, to: null });
  });

  it("an address that makes no sense means all dates", () => {
    expect(rangeFromParams({}, "2026-12-19")).toBeNull();
    expect(rangeFromParams({ range: "fortnight" }, "2026-12-19")).toBeNull();
    expect(rangeFromParams({ range: "custom", from: "2026-01-01" }, "2026-12-19")).toBeNull();
    // A period without a date starts from today.
    expect(rangeFromParams({ range: "month" }, "2026-12-19")?.from).toBe("2026-12-01");
    expect(rangeFromParams({ range: "month", on: "nonsense" }, "2026-12-19")?.from).toBe("2026-12-01");
  });

  it("checks a date or a timestamp against a range; no range lets everything in", () => {
    const r = rangeFor("month", "2026-12-19");
    expect(inRange("2026-12-01", r)).toBe(true);
    expect(inRange("2026-12-31T23:59:59Z", r)).toBe(true);
    expect(inRange("2026-11-30", r)).toBe(false);
    expect(inRange("2027-01-01", r)).toBe(false);
    expect(inRange(null, r)).toBe(false);
    expect(inRange(null, null)).toBe(true);
  });

  it("knows a real date from a made-up one", () => {
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2027-02-29")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("19-12-2026")).toBe(false);
    expect(isIsoDate(20261219)).toBe(false);
  });
});
