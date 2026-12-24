/**
 * Venue insights wrote every rupee amount a hundredth of what it was (₹1,000 showed as ₹10): the page's own helper divided the paise by 100 and
 * formatINRShort divided them again. The helper now lives in lib/venues/insight-charts.ts, and the page must use it.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { rupees } from "@/lib/venues/insight-charts";

const page = readFileSync("app/(app)/venues/insights/page.tsx", "utf8");

describe("Venue insights money", () => {
  it("writes paise as rupees, once: 100000 paise is ₹1,000, and the paise stay", () => {
    expect(rupees(100_000)).toBe("₹1,000");
    expect(rupees(12_345_650)).toBe("₹1,23,456.50");
  });

  it("the page uses that helper for every amount, and has no helper of its own that divides the paise again", () => {
    expect(page).toContain('import { outcomeRows, receivedLine, rupees } from "@/lib/venues/insight-charts"');
    expect(page).not.toMatch(/const rupees\s*=/);
    expect(page).not.toMatch(/formatINRShort\(\s*Math\.round\([^)]*\/\s*100\s*\)\s*\)/);
    expect(page).not.toContain("formatINRShort");
  });
});
