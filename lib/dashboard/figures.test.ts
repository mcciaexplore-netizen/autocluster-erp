import { describe, expect, it } from "vitest";
import { rangeFor } from "@/lib/date-ranges";
import { figureFor, fyStartOfMonth, monthLabel, rupeesToPaiseStrict, wholeFigureFor, wholeMonths, yearLabel, type FigureRow } from "./figures";

const year = (kind: FigureRow["kind"], deptCode: string | null, start: string, amountPaise: number): FigureRow => ({ kind, deptCode, periodKind: "YEAR", periodStart: start, amountPaise });
const month = (kind: FigureRow["kind"], deptCode: string | null, start: string, amountPaise: number): FigureRow => ({ kind, deptCode, periodKind: "MONTH", periodStart: start, amountPaise });

describe("whole months of a range", () => {
  it("a month, quarter, half-year and year are whole months; a day, a week and odd dates are not", () => {
    expect(wholeMonths(rangeFor("month", "2026-12-19"))).toEqual(["2026-12-01"]);
    expect(wholeMonths(rangeFor("quarter", "2026-12-19"))).toEqual(["2026-10-01", "2026-11-01", "2026-12-01"]);
    expect(wholeMonths(rangeFor("half", "2026-12-19"))).toHaveLength(6);
    expect(wholeMonths(rangeFor("year", "2026-12-19"))).toHaveLength(12);
    expect(wholeMonths(rangeFor("year", "2026-12-19"))![0]).toBe("2026-04-01");
    expect(wholeMonths(rangeFor("day", "2026-12-19"))).toBeNull();
    expect(wholeMonths(rangeFor("week", "2026-12-19"))).toBeNull();
    expect(wholeMonths({ from: "2026-12-02", to: "2026-12-31" })).toBeNull();
    expect(wholeMonths({ from: "2026-12-01", to: "2026-12-30" })).toBeNull();
    expect(wholeMonths({ from: "2026-12-31", to: "2026-12-01" })).toBeNull();
    // February of a leap year ends on the 29th.
    expect(wholeMonths({ from: "2028-02-01", to: "2028-02-29" })).toEqual(["2028-02-01"]);
  });

  it("the financial year of a month follows the month it starts in", () => {
    expect(fyStartOfMonth("2026-12-01", 4)).toBe("2026-04-01");
    expect(fyStartOfMonth("2027-03-01", 4)).toBe("2026-04-01");
    expect(fyStartOfMonth("2027-04-01", 4)).toBe("2027-04-01");
    expect(fyStartOfMonth("2026-12-01", 1)).toBe("2026-01-01");
    expect(fyStartOfMonth("2026-02-01", 7)).toBe("2025-07-01");
  });
});

describe("the figure for a range", () => {
  const rows = [year("REVENUE_TARGET", null, "2026-04-01", 12_000_000_00), month("REVENUE_TARGET", null, "2026-12-01", 3_000_000_00), year("BUDGET", "ENV", "2026-04-01", 600_000_00)];

  it("a year's figure is spread evenly over its months, a month's own figure replaces its share", () => {
    expect(figureFor(rows, "REVENUE_TARGET", null, rangeFor("year", "2026-12-19"), 4)).toMatchObject({ paise: 12_000_000_00 - 1_000_000_00 + 3_000_000_00, missingMonths: 0, spread: true });
    expect(figureFor(rows, "REVENUE_TARGET", null, rangeFor("month", "2026-11-02"), 4)).toMatchObject({ paise: 1_000_000_00, spread: true });
    expect(figureFor(rows, "REVENUE_TARGET", null, rangeFor("month", "2026-12-19"), 4)).toMatchObject({ paise: 3_000_000_00, spread: false });
    expect(figureFor(rows, "REVENUE_TARGET", null, rangeFor("quarter", "2026-12-19"), 4)).toMatchObject({ paise: 1_000_000_00 * 2 + 3_000_000_00 });
    expect(figureFor(rows, "BUDGET", "ENV", rangeFor("half", "2026-12-19"), 4)).toMatchObject({ paise: 300_000_00 });
  });

  it("nothing is invented: another kind, another department, another year, or odd dates give none", () => {
    expect(figureFor(rows, "EXPENDITURE_TARGET", null, rangeFor("year", "2026-12-19"), 4)).toBeNull();
    expect(figureFor(rows, "BUDGET", "RPL", rangeFor("year", "2026-12-19"), 4)).toBeNull();
    expect(figureFor(rows, "REVENUE_TARGET", null, rangeFor("year", "2027-06-19"), 4)).toBeNull();
    expect(figureFor(rows, "REVENUE_TARGET", null, rangeFor("day", "2026-12-19"), 4)).toBeNull();
    expect(figureFor([], "REVENUE_TARGET", null, rangeFor("year", "2026-12-19"), 4)).toBeNull();
  });

  it("a range only partly covered says how many months have no figure", () => {
    const f = figureFor(rows, "REVENUE_TARGET", null, { from: "2027-02-01", to: "2027-05-31" }, 4);
    expect(f).toMatchObject({ missingMonths: 2, months: 4 }); // Feb and Mar are in the 2026-27 year; Apr and May 2027 are not set
  });

  it("a figure that does not divide by 12 never loses a paisa over a whole year", () => {
    const odd = [year("BUDGET", null, "2026-04-01", 1_000_001)];
    expect(figureFor(odd, "BUDGET", null, rangeFor("year", "2026-12-19"), 4)!.paise).toBe(1_000_001);
  });

  it("ACDRI as a whole is its own figure, or the departments added up when it has none", () => {
    const depts = [year("REVENUE_TARGET", "ENV", "2026-04-01", 600_00), year("REVENUE_TARGET", "RPL", "2026-04-01", 1200_00)];
    const y = rangeFor("year", "2026-12-19");
    expect(wholeFigureFor(depts, "REVENUE_TARGET", y, 4, ["ENV", "RPL", "PPF"])).toMatchObject({ paise: 1800_00, fromDepartments: true });
    expect(wholeFigureFor([...depts, year("REVENUE_TARGET", null, "2026-04-01", 5000_00)], "REVENUE_TARGET", y, 4, ["ENV", "RPL"])).toMatchObject({ paise: 5000_00, fromDepartments: false });
    expect(wholeFigureFor(depts, "BUDGET", y, 4, ["ENV"])).toBeNull();
  });
});

describe("typed amounts and labels", () => {
  it("accepts rupees with up to two decimals, commas allowed, nothing else", () => {
    expect(rupeesToPaiseStrict("1,00,000")).toBe(100_000_00);
    expect(rupeesToPaiseStrict("12.5")).toBe(1250);
    expect(rupeesToPaiseStrict(0)).toBe(0);
    for (const bad of ["", "abc", "-5", "1.234", "1e5", "10000000000000", " ", "1,,0.0.0"]) expect(rupeesToPaiseStrict(bad), bad).toBeNull();
    expect(rupeesToPaiseStrict("1000000000000")).toBeNull(); // more than 1,000 crore
    expect(rupeesToPaiseStrict("10000000000")).toBe(10_000_000_000 * 100); // exactly 1,000 crore is allowed
  });

  it("writes months and years in words", () => {
    expect(monthLabel("2026-04-01")).toBe("April 2026");
    expect(yearLabel("2026-04-01")).toBe("2026-27");
    expect(yearLabel("2026-01-01")).toBe("2026");
    expect(yearLabel("2099-04-01")).toBe("2099-00");
  });
});
