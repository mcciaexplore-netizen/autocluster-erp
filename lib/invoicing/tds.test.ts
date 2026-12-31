import { describe, expect, it } from "vitest";
import { parseQuarter, quarterOfDay, recentQuarters } from "./tds";

describe("TDS quarters", () => {
  it("counts from April, and January to March belongs to the year before", () => {
    expect(quarterOfDay("2026-04-01").key).toBe("2026-Q1");
    expect(quarterOfDay("2026-09-30").key).toBe("2026-Q2");
    expect(quarterOfDay("2026-12-31")).toMatchObject({ key: "2026-Q3", from: "2026-10-01", to: "2026-12-31" });
    expect(quarterOfDay("2027-01-01")).toMatchObject({ key: "2026-Q4", from: "2027-01-01", to: "2027-03-31" });
  });
  it("lists the quarters backwards over the year's end, and reads only a real key", () => {
    expect(recentQuarters("2026-05-05", 3).map((q) => q.key)).toEqual(["2026-Q1", "2025-Q4", "2025-Q3"]);
    expect(parseQuarter("2026-Q4")?.to).toBe("2027-03-31");
    expect(parseQuarter("2026-Q5")).toBeNull();
    expect(parseQuarter("x")).toBeNull();
  });
});
