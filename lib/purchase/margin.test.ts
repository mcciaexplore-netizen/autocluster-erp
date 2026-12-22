import { describe, expect, it } from "vitest";
import { chargeWithMargin, cleanMargin, marginLabel, MAX_MARGIN_PCT } from "./margin";

describe("margin on outsourced work (Pratik's answer 2)", () => {
  it("reads a percentage with or without the % sign and keeps two decimals", () => {
    expect(cleanMargin("15")).toBe("15.00");
    expect(cleanMargin("12.5%")).toBe("12.50");
    expect(cleanMargin(" 0 ")).toBe("0.00");
    expect(cleanMargin(String(MAX_MARGIN_PCT))).toBe("1000.00");
  });

  it("refuses words, negatives, too many decimals and anything above the limit, with a plain message", () => {
    for (const bad of ["abc", "-5", "12.555", "1001", "1,5", "12 5"]) expect(() => cleanMargin(bad, "the margin of Testing")).toThrow(/Please write the margin of Testing as a percentage from 0 to 1000/);
  });

  it("charges the vendor's cost plus the margin, rounded to the paisa", () => {
    expect(chargeWithMargin(100_000, "15.00")).toBe(115_000);
    expect(chargeWithMargin(100_000, 12.5)).toBe(112_500);
    expect(chargeWithMargin(333, "10")).toBe(366); // 366.3 rounds to the paisa
    expect(chargeWithMargin(100_000, "0")).toBe(100_000);
  });

  it("leaves the cost alone when the margin is not a usable number", () => {
    expect(chargeWithMargin(100_000, "abc")).toBe(100_000);
    expect(chargeWithMargin(100_000, -5)).toBe(100_000);
  });

  it("shows the margin without a trailing .00", () => {
    expect(marginLabel("15.00")).toBe("15%");
    expect(marginLabel("12.50")).toBe("12.5%");
  });
});
