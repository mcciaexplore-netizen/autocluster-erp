import { describe, expect, it } from "vitest";
import { amountForUnits, describeTerm, parseReading, parseUnitRate, readingLines, sameTerm, termOn, unitRateText, unitsBetween, type ElectricityTerm } from "./electricity";

describe("parseUnitRate", () => {
  it("reads rupees for one unit, up to four decimals, as paise with two decimals", () => {
    expect(parseUnitRate("9.5")).toBe("950.00");
    expect(parseUnitRate("₹ 9.50")).toBe("950.00");
    expect(parseUnitRate("9.375")).toBe("937.50");
    expect(parseUnitRate("12")).toBe("1200.00");
    expect(parseUnitRate("0.0001")).toBe("0.01");
    expect(parseUnitRate("1,000")).toBe("100000.00");
  });
  it("refuses zero, text, too many decimals and a price that looks like a slip", () => {
    for (const bad of ["", "0", "0.0000", "abc", "-5", "9.12345", "1000.01", "9500", "1,00,000"]) expect(() => parseUnitRate(bad), bad).toThrow(/price of one unit/);
  });
});

describe("parseReading", () => {
  it("reads a meter reading with at most two decimals", () => {
    expect(parseReading("12,345.5")).toBe("12345.50");
    expect(parseReading("0")).toBe("0.00");
    expect(parseReading("99999999.99")).toBe("99999999.99");
  });
  it("refuses text, negatives and too many decimals or digits", () => {
    for (const bad of ["", "abc", "-1", "1.234", "123456789", "1e5"]) expect(() => parseReading(bad), bad).toThrow(/meter reading/);
  });
});

describe("units and amounts", () => {
  it("the units between two readings, and null when the number went down", () => {
    expect(unitsBetween("100.00", "112.50")).toBe("12.50");
    expect(unitsBetween("100.00", "100.00")).toBe("0.00");
    expect(unitsBetween("100.00", "99.99")).toBeNull();
  });
  it("the amount is worked in whole numbers and rounded once, half up, to the paisa", () => {
    expect(amountForUnits("12.50", "950.00")).toBe(11_875); // 12.5 units at Rs 9.50 = Rs 118.75
    expect(amountForUnits("1.00", "937.50")).toBe(938); // Rs 9.375 rounds up to 9.38
    expect(amountForUnits("0.00", "950.00")).toBe(0);
    expect(amountForUnits("99999999.99", "100000.00")).toBe(9_999_999_999_000); // Rs 99,99,99,999.99 units at the dearest price: no floating-point slip at the top of the range
    expect(amountForUnits("0.01", "50.00")).toBe(1); // half a paisa rounds up
  });
});

const term = (o: Partial<ElectricityTerm>): ElectricityTerm => ({ fromDate: "2027-01-01", toDate: "2027-12-31", mode: "METER", fixedMonthlyPaise: null, unitRatePaise: "950.00", ...o });

describe("terms", () => {
  it("finds the arrangement in force on a day, both ends included", () => {
    const a = term({ toDate: "2027-06-30" });
    const b = term({ fromDate: "2027-07-01", unitRatePaise: "1000.00" });
    expect(termOn([a, b], "2027-01-01")).toBe(a);
    expect(termOn([a, b], "2027-06-30")).toBe(a);
    expect(termOn([a, b], "2027-07-01")).toBe(b);
    expect(termOn([a, b], "2026-12-31")).toBeNull();
    expect(termOn([a, b], "2028-01-01")).toBeNull();
  });
  it("describes and compares them", () => {
    expect(describeTerm(term({}))).toBe("₹9.50 a unit, by the meter");
    expect(describeTerm(term({ unitRatePaise: "937.50" }))).toBe("₹9.375 a unit, by the meter");
    expect(describeTerm(term({ mode: "FIXED", fixedMonthlyPaise: 200_000, unitRatePaise: null }))).toBe("₹2,000.00 a month, fixed");
    expect(unitRateText("950.00")).toBe("₹9.50");
    expect(sameTerm(term({}), term({ unitRatePaise: "950.00" }))).toBe(true);
    expect(sameTerm(term({}), term({ unitRatePaise: "951.00" }))).toBe(false);
    expect(sameTerm(term({}), term({ mode: "FIXED", fixedMonthlyPaise: 950, unitRatePaise: null }))).toBe(false);
    expect(sameTerm(term({ mode: "FIXED", fixedMonthlyPaise: 5, unitRatePaise: null }), term({ mode: "FIXED", fixedMonthlyPaise: 5, unitRatePaise: null }))).toBe(true);
  });
});

describe("readingLines", () => {
  const r = (id: string, readOn: string, reading: string) => ({ id, readOn, reading, note: "", byName: "Demo" });
  it("gives units and the cost at the price in force on each reading's day, oldest first; the first is the starting reading", () => {
    const terms = [term({ toDate: "2027-02-28" }), term({ fromDate: "2027-03-01", unitRatePaise: "1000.00" })];
    const lines = readingLines([r("c", "2027-03-15", "130.00"), r("a", "2027-01-15", "100.00"), r("b", "2027-02-15", "110.50")], terms);
    expect(lines.map((l) => l.id)).toEqual(["a", "b", "c"]);
    expect(lines[0]).toMatchObject({ previous: null, units: null, amountPaise: null });
    expect(lines[1]).toMatchObject({ previous: "100.00", units: "10.50", amountPaise: 9975, rateText: "₹9.50" });
    expect(lines[2]).toMatchObject({ units: "19.50", amountPaise: 19_500, rateText: "₹10.00" });
  });
  it("a fixed arrangement gives no amount, and a number that went down is flagged", () => {
    const lines = readingLines([r("a", "2027-01-15", "100.00"), r("b", "2027-02-15", "90.00")], [term({ mode: "FIXED", fixedMonthlyPaise: 5000, unitRatePaise: null })]);
    expect(lines[1]).toMatchObject({ units: null, amountPaise: null, rateText: null, wentDown: true });
    expect(lines[0].wentDown).toBe(false);
  });
});
