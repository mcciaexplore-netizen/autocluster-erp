import { describe, expect, it } from "vitest";
import { periodOf } from "@/lib/training/period";

const at = (q: Parameters<typeof periodOf>[0], today = "2026-12-31") => { const p = periodOf(q, today); return [p.from, p.to]; };
describe("the period of a training report", () => {
  it("runs a week from Monday to Sunday, also over a new year", () => {
    expect(at({ by: "week" })).toEqual(["2026-12-28", "2027-01-03"]);
    expect(at({ by: "week", on: "2026-12-27" })).toEqual(["2026-12-21", "2026-12-27"]);
  });
  it("takes the whole month and the financial year", () => {
    expect(at({ by: "month", on: "2028-02-10" })).toEqual(["2028-02-01", "2028-02-29"]);
    expect(at({ by: "year", on: "2027-03-31" })).toEqual(["2026-04-01", "2027-03-31"]);
    expect(at({ by: "year", on: "2027-04-01" })).toEqual(["2027-04-01", "2028-03-31"]);
  });
  it("puts two dates in order, and falls back to this month for anything odd", () => {
    expect(at({ by: "dates", from: "2026-05-09", to: "2026-05-01" })).toEqual(["2026-05-01", "2026-05-09"]);
    expect(at({ by: "toString", on: "2026-02-30" })).toEqual(["2026-12-01", "2026-12-31"]);
  });
});
