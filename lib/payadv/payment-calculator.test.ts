import { describe, expect, it } from "vitest";
import { DEFAULT_TDS_PERCENTAGES, calculatePayable, isAllowedTdsRate, parseTdsRates, tdsAmount } from "./payment-calculator";

describe("Arrears/TDS payable calculator", () => {
  it("matches the required worked example: Basic 10,000 at 10% gives TDS 1,000 and Payable 9,000", () => {
    expect(calculatePayable({ basicAmount: 10_000, arrearsAmount: null, currentTdsPercent: 10 })).toEqual({
      arrearsTdsAmount: 0,
      currentTdsAmount: 1_000,
      totalTdsAmount: 1_000,
      payableAmount: 9_000,
    });
  });

  it("uses one shared rate for arrears and current TDS and matches the required worked example", () => {
    expect(calculatePayable({ basicAmount: 10_000, arrearsAmount: 20_000, currentTdsPercent: 10 })).toEqual({
      arrearsTdsAmount: 2_000,
      currentTdsAmount: 1_000,
      totalTdsAmount: 3_000,
      payableAmount: 7_000,
    });
  });

  it("keeps 31.2% calculations accurate to paise", () => {
    expect(tdsAmount(1234.56, 31.2)).toBe(385.18);
  });

  it("does not add arrears to the payable base, and ignores a zero or missing arrears amount", () => {
    expect(calculatePayable({ basicAmount: 5_000, arrearsAmount: 0, currentTdsPercent: 2 }).payableAmount).toBe(4_900);
    expect(calculatePayable({ basicAmount: 5_000, currentTdsPercent: 0 }).payableAmount).toBe(5_000);
  });

  it("rounds half a paisa up, in integer paise", () => {
    expect(tdsAmount(0.05, 10)).toBe(0.01);
    expect(tdsAmount(1.005, 10)).toBe(0.1);
  });
});

describe("the organisation's TDS list", () => {
  it("reads the TDS_RATE option values into sorted numbers, dropping nonsense and duplicates", () => {
    expect(parseTdsRates(["10", "0", "31.2", "5", "1", "2"])).toEqual([0, 1, 2, 5, 10, 31.2]);
    expect(parseTdsRates(["7.5", "abc", "-1", "150", "7.5", " 2 ", ""])).toEqual([2, 7.5]);
    expect(DEFAULT_TDS_PERCENTAGES).toEqual([0, 1, 2, 5, 10, 31.2]);
  });

  it("refuses a rate that is not in the list passed in, and allows an organisation's own rate", () => {
    expect(isAllowedTdsRate(10, [0, 7.5])).toBe(false);
    expect(() => calculatePayable({ basicAmount: 1000, currentTdsPercent: 10 }, [0, 7.5])).toThrow(/not one of the allowed rates/);
    expect(calculatePayable({ basicAmount: 1000, currentTdsPercent: 7.5 }, [0, 7.5])).toMatchObject({ currentTdsAmount: 75, payableAmount: 925 });
  });
});
