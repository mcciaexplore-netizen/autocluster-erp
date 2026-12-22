import { describe, expect, it } from "vitest";
import { addDays } from "../tickets";
import { AMC_ORDER, amcStatus } from "./amc";

const today = "2026-12-20";
const a = (over: Partial<{ status: string; startsOn: string; endsOn: string }> = {}) => ({ status: "ACTIVE", startsOn: "2026-01-01", endsOn: "2027-12-31", ...over });

describe("AMC contract states", () => {
  it("is Active well before the end, Ending soon within the lead days (the last day too), Ended the day after", () => {
    expect(amcStatus(a(), today, 30)).toMatchObject({ state: "ACTIVE", label: "Active", tone: "ok" });
    expect(amcStatus(a({ endsOn: addDays(today, 31) }), today, 30).state).toBe("ACTIVE");
    expect(amcStatus(a({ endsOn: addDays(today, 30) }), today, 30)).toMatchObject({ state: "ENDING_SOON", label: "Ends in 30 days", tone: "soon" });
    expect(amcStatus(a({ endsOn: addDays(today, 1) }), today, 30).label).toBe("Ends in 1 day");
    expect(amcStatus(a({ endsOn: today }), today, 30)).toMatchObject({ state: "ENDING_SOON", label: "Ends today" });
    expect(amcStatus(a({ endsOn: addDays(today, -1) }), today, 30)).toMatchObject({ state: "ENDED", label: "Ended", tone: "late" });
  });
  it("is Not started before its first day, and Cancelled whatever its dates say", () => {
    expect(amcStatus(a({ startsOn: "2027-01-05" }), today, 30)).toMatchObject({ state: "NOT_STARTED", label: "Starts 5 Jan 2027" });
    expect(amcStatus(a({ status: "CANCELLED" }), today, 30)).toMatchObject({ state: "CANCELLED", tone: "cancelled" });
    expect(amcStatus(a({ status: "CANCELLED", endsOn: addDays(today, -400) }), today, 30).state).toBe("CANCELLED");
  });
  it("with no lead days only the last day counts as ending", () => {
    expect(amcStatus(a({ endsOn: addDays(today, 1) }), today, 0).state).toBe("ACTIVE");
    expect(amcStatus(a({ endsOn: today }), today, 0).state).toBe("ENDING_SOON");
  });
  it("lists the ones that need attention first", () => {
    expect(Object.entries(AMC_ORDER).sort((x, y) => x[1] - y[1]).map(([k]) => k)).toEqual(["ENDING_SOON", "ACTIVE", "NOT_STARTED", "ENDED", "CANCELLED"]);
  });
});
