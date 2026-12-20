import { describe, expect, it } from "vitest";
import { changeProblem, describeChange, isBackdated, isSpecialSummary, RULE_OF_ROUTE, routeOf, SPECIAL_PREFIX, timeProblem } from "./plan";

describe("the plan of a department", () => {
  it("only the head changes an ordinary change straight away; the Execution team asks (row 6)", () => {
    expect(routeOf({ isHead: true, started: false, backdated: false })).toBe("DIRECT");
    expect(routeOf({ isHead: false, started: false, backdated: false })).toBe("NORMAL_REQUEST");
    expect(RULE_OF_ROUTE.NORMAL_REQUEST).toBe("planning_change");
  });

  it("after Start test, or on a day that has passed, even the head asks, as a special issue (row 7)", () => {
    expect(routeOf({ isHead: true, started: true, backdated: false })).toBe("SPECIAL_REQUEST");
    expect(routeOf({ isHead: true, started: false, backdated: true })).toBe("SPECIAL_REQUEST");
    expect(routeOf({ isHead: false, started: true, backdated: true })).toBe("SPECIAL_REQUEST");
    expect(RULE_OF_ROUTE.SPECIAL_REQUEST).toBe("backdated_change");
  });

  it("a change is backdated when it touches a day before today (where it is, or where it moves to)", () => {
    expect(isBackdated("2026-12-19", ["2026-12-18"])).toBe(true);
    expect(isBackdated("2026-12-19", ["2026-12-19", "2026-12-20"])).toBe(false);
    expect(isBackdated("2026-12-19", ["2026-12-25", "2026-12-01"])).toBe(true);
    expect(isBackdated("2026-12-19", [null, undefined])).toBe(false);
  });

  it("special issues are marked in the request's summary so Management sees them", () => {
    expect(isSpecialSummary(`${SPECIAL_PREFIX}Move a test`)).toBe(true);
    expect(isSpecialSummary("Move a test")).toBe(false);
  });

  it("checks times in plain words", () => {
    expect(timeProblem("09:30", "17:00")).toBeNull();
    expect(timeProblem(null, null)).toBeNull();
    expect(timeProblem("9.30", null)).toMatch(/start time/);
    expect(timeProblem("09:30", "25:00")).toMatch(/end time/);
    expect(timeProblem("17:00", "09:00")).toMatch(/after the start/);
  });

  it("checks a change before anything else", () => {
    expect(changeProblem({ op: "ADD", activity: "Salt spray test", planDate: "2026-12-22" })).toBeNull();
    expect(changeProblem({ op: "ADD", activity: "  ", planDate: "2026-12-22" })).toMatch(/what is planned/);
    expect(changeProblem({ op: "ADD", activity: "x" })).toMatch(/date/);
    expect(changeProblem({ op: "MOVE", planDate: "2026-12-22" })).toMatch(/choose the activity/);
    expect(changeProblem({ op: "MOVE", entryId: "e1", planDate: "22-12-2026" })).toMatch(/date/);
    expect(changeProblem({ op: "REMOVE", entryId: "e1" })).toBeNull();
  });

  it("describes a change in one line", () => {
    expect(describeChange({ op: "ADD", activity: "Vibration test", planDate: "2026-12-22" }, "Shaker")).toContain("Add “Vibration test” on Shaker on 2026-12-22");
    expect(describeChange({ op: "MOVE", entryId: "e", planDate: "2026-12-24" }, "", { activity: "Vibration test", planDate: "2026-12-22", facilityName: "" })).toBe("Move “Vibration test” from 2026-12-22 to 2026-12-24");
    expect(describeChange({ op: "REMOVE", entryId: "e" }, "", { activity: "Vibration test", planDate: "2026-12-22", facilityName: "" })).toBe("Remove “Vibration test” (2026-12-22)");
  });
});
