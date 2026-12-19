import { describe, expect, it } from "vitest";
import { lastWorkingDays, workingDayOnOrAfter } from "@/db/demo-hr";
import { weekday } from "@/lib/attendance/time";

describe("demo dates for the Attendance demo data", () => {
  it("the last five working days are Monday to Friday, oldest first, and all before today", () => {
    for (const today of ["2026-12-17", "2026-12-14", "2026-12-19", "2026-12-20", "2026-01-01"]) {
      const days = lastWorkingDays(today, 5);
      expect(days).toHaveLength(5);
      expect([...days].sort()).toEqual(days);
      for (const d of days) {
        expect(d < today).toBe(true);
        expect(weekday(d)).toBeGreaterThanOrEqual(1);
        expect(weekday(d)).toBeLessThanOrEqual(5);
      }
    }
  });
  it("a Thursday's last five working days are the Thursday before to the Wednesday", () => {
    expect(lastWorkingDays("2026-12-17", 5)).toEqual(["2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"]);
  });
  it("the first working day on or after a weekend is the Monday", () => {
    expect(workingDayOnOrAfter("2026-12-19")).toBe("2026-12-21");
    expect(workingDayOnOrAfter("2026-12-20")).toBe("2026-12-21");
    expect(workingDayOnOrAfter("2026-12-17")).toBe("2026-12-17");
  });
});
