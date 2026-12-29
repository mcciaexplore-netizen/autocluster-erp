import { describe, expect, it } from "vitest";
import { rupeesToPaise } from "./lines";
import { parsePercentStrict, parseRupeesStrict, parseWholeStrict, percentProblem, strictDecimal } from "./strict-number";
import { witnessPctProblem } from "./witness";

// The one strict reader for typed numbers in the quotation area (Issue #112, Pratik's retest). Every figure here is made up.
describe("a typed percentage", () => {
  it("accepts digits with up to two decimals, from 0 to 100", () => {
    for (const [text, n] of [["10", 10], ["12.5", 12.5], ["0.35", 0.35], ["100", 100], ["100.00", 100], ["0", 0], ["007", 7], [" 5 ", 5]] as const) expect(parsePercentStrict(text), text).toBe(n);
  });

  it("refuses hex, exponent, signs, letters, commas, percent signs, three decimals, and anything over 100", () => {
    for (const text of ["0x10", "0X1F", "1e1", "1E1", "1e-1", "+5", "-5", "−5", "5%", "abc", "10a", "a10", "1,5", "5.", ".5", "1.234", "101", "100.01", "1 0", "NaN", "Infinity", "٣", "", "  "]) {
      expect(parsePercentStrict(text), JSON.stringify(text)).toBeNull();
    }
  });

  it("says why in plain words, and is quiet for an empty box", () => {
    expect(percentProblem("", "The special discount")).toBeNull();
    expect(percentProblem("12.5", "The special discount")).toBeNull();
    expect(percentProblem("1e1", "The special discount")).toMatch(/special discount must be digits with up to two decimals, from 0 to 100/);
  });

  it("the witness percentage uses the same reader, and keeps its rule of above 0 (empty switches it off)", () => {
    for (const ok of ["10", "12.5", "0.01", "100", ""]) expect(witnessPctProblem(ok), ok).toBeNull();
    for (const bad of ["0", "0.00", "0x10", "1e1", "+5", "-5", "5%", "abc", "100.01", "1.234", "5."]) expect(witnessPctProblem(bad), bad).toMatch(/digits with up to two decimals/);
  });
});

describe("typed rupees", () => {
  it("reads digits with commas and decimals as whole paise, exactly", () => {
    for (const [text, p] of [["1250", 125_000], ["1,250.50", 125_050], ["₹ 1,250.5", 125_050], ["0.29", 29], ["0.1", 10], ["19.99", 1999], ["1.005", 101], ["1.004", 100], ["0", 0]] as const) {
      expect(parseRupeesStrict(text), text).toBe(p);
      expect(rupeesToPaise(text), text).toBe(p);
    }
  });

  it("refuses hex, exponent, signs and letters (the old Number() let them through)", () => {
    for (const text of ["0x10", "1e3", "1E3", "-5", "+5", "12abc", "abc", "1.2.3", "Infinity", "NaN", "", "   "]) {
      expect(parseRupeesStrict(text), JSON.stringify(text)).toBeNull();
      expect(rupeesToPaise(text), JSON.stringify(text)).toBeNull();
    }
  });

  it("keeps the number path as it was", () => {
    expect(rupeesToPaise(12.5)).toBe(1250);
    expect(rupeesToPaise(-1)).toBeNull();
    expect(rupeesToPaise(null)).toBeNull();
  });
});

describe("other typed numbers", () => {
  it("a quantity takes digits with up to three decimals; a whole number takes digits only", () => {
    expect(strictDecimal("2.5", 3)).toBe(2.5);
    expect(strictDecimal("2.125", 3)).toBe(2.125);
    expect(strictDecimal("2.1256", 3)).toBeNull();
    expect(strictDecimal("0x10", 3)).toBeNull();
    expect(strictDecimal("1e1", 3)).toBeNull();
    expect(parseWholeStrict("30")).toBe(30);
    for (const bad of ["1e2", "0x10", "-1", "1.5", "", "abc", "1234567"]) expect(parseWholeStrict(bad), bad).toBeNull();
  });
});
