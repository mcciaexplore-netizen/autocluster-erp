import { describe, expect, it } from "vitest";
import { rupees } from "./format";

describe("rupees", () => {
  it("shows whole paise in the Indian style, and a dash when there is no rent", () => {
    expect(rupees(null)).toBe("—");
    expect(rupees(2_500_000)).toMatch(/25,000\.00$/);
    expect(rupees(12_345_600)).toMatch(/1,23,456\.00$/);
    expect(rupees(5)).toMatch(/0\.05$/);
  });
});
