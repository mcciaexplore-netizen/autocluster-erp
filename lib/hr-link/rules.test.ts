import { describe, expect, it } from "vitest";
import { externalIdOf, hrLeaveType, isGlobalReason, isItemReason, isIsoDay, isWholeDays, joiningDateFor, leaveExternalIdOf, matchDepartment, normEmail, quietHours, runSummary, samePeriod, skipText, todayIST, validPeriod, type SkipReason } from "./rules";

const at = (iso: string) => new Date(iso);
const NOW = Date.parse("2026-12-17T12:00:00Z");

describe("external ids", () => {
  it("derive from the Attendance row, so a second run finds the first", () => {
    expect(externalIdOf("abc")).toBe("att:abc");
    expect(leaveExternalIdOf("abc")).toBe("attleave:abc");
    expect(externalIdOf("abc")).not.toBe(leaveExternalIdOf("abc"));
  });
});

describe("normEmail", () => {
  it("trims and lower-cases, and tolerates nothing", () => {
    expect(normEmail("  Sunita.Joshi@Demo.ERPONE.example ")).toBe("sunita.joshi@demo.erpone.example");
    expect(normEmail(null)).toBe("");
    expect(normEmail(undefined)).toBe("");
  });
});

describe("validPeriod (HR Studio's rule for a period that arrives from outside)", () => {
  it("accepts a completed period that has ended", () => {
    const p = validPeriod(at("2026-12-17T03:30:00Z"), at("2026-12-17T11:30:00Z"), NOW);
    expect(p?.start.toISOString()).toBe("2026-12-17T03:30:00.000Z");
    expect(p?.end.toISOString()).toBe("2026-12-17T11:30:00.000Z");
  });
  it("refuses an open period", () => {
    expect(validPeriod(at("2026-12-17T03:30:00Z"), null, NOW)).toBeNull();
    expect(validPeriod(null, at("2026-12-17T03:30:00Z"), NOW)).toBeNull();
  });
  it("refuses an end that is not after the start", () => {
    expect(validPeriod(at("2026-12-17T03:30:00Z"), at("2026-12-17T03:30:00Z"), NOW)).toBeNull();
    expect(validPeriod(at("2026-12-17T05:00:00Z"), at("2026-12-17T03:30:00Z"), NOW)).toBeNull();
  });
  it("refuses more than 24 hours, accepts exactly 24", () => {
    expect(validPeriod(at("2026-12-15T10:00:00Z"), at("2026-12-16T10:00:01Z"), NOW)).toBeNull();
    expect(validPeriod(at("2026-12-15T10:00:00Z"), at("2026-12-16T10:00:00Z"), NOW)).not.toBeNull();
  });
  it("refuses an end in the future", () => {
    expect(validPeriod(at("2026-12-17T10:00:00Z"), at("2026-12-17T12:00:01Z"), NOW)).toBeNull();
  });
  it("refuses a date that is not a date", () => {
    expect(validPeriod(new Date("nope"), at("2026-12-17T11:30:00Z"), NOW)).toBeNull();
  });
});

describe("samePeriod", () => {
  const start = at("2026-12-17T03:30:00.000Z");
  const end = at("2026-12-17T11:30:00.000Z");
  it("is true only for the exact same two instants", () => {
    expect(samePeriod({ checkInAt: "2026-12-17T03:30:00.000Z", checkOutAt: "2026-12-17T11:30:00.000Z" }, start, end)).toBe(true);
    expect(samePeriod({ checkInAt: "2026-12-17T03:30:00.000Z", checkOutAt: "2026-12-17T11:31:00.000Z" }, start, end)).toBe(false);
    expect(samePeriod({ checkInAt: "2026-12-17T03:29:00.000Z", checkOutAt: "2026-12-17T11:30:00.000Z" }, start, end)).toBe(false);
    expect(samePeriod({}, start, end)).toBe(false);
  });
});

describe("hrLeaveType (nothing is invented)", () => {
  const hr = ["Casual", "Sick", "Earned", "Unpaid"];
  it("matches by name, ignoring case and end spaces", () => {
    expect(hrLeaveType("casual", hr)).toBe("Casual");
    expect(hrLeaveType("  Sick ", hr)).toBe("Sick");
  });
  it("does not match a different name, even a similar one", () => {
    expect(hrLeaveType("Casual Leave", hr)).toBeNull();
    expect(hrLeaveType("Privileged Leave", hr)).toBeNull();
    expect(hrLeaveType("Comp-off", hr)).toBeNull();
  });
  it("returns HR Studio's own spelling", () => {
    expect(hrLeaveType("casual leave", ["Casual Leave", "Sick Leave"])).toBe("Casual Leave");
  });
});

describe("isWholeDays", () => {
  it("is true only for a full-day leave with a whole number of days", () => {
    expect(isWholeDays("none", 3)).toBe(true);
    expect(isWholeDays("none", "2")).toBe(true);
    expect(isWholeDays("first", 0.5)).toBe(false);
    expect(isWholeDays("second", 1)).toBe(false);
    expect(isWholeDays("none", 1.5)).toBe(false);
  });
});

describe("quiet periods and the kinds of skip", () => {
  it("logs a standing person problem once a week and the rest once a day", () => {
    expect(quietHours("no-employee")).toBe(168);
    expect(quietHours("no-email")).toBe(168);
    expect(quietHours("inactive-employee")).toBe(168);
    expect(quietHours("overlap")).toBe(24);
    expect(quietHours("error")).toBe(24);
    expect(quietHours("no-workspace")).toBe(24);
  });
  it("tells global reasons from item reasons, and a reason is never both", () => {
    const all: SkipReason[] = ["no-email", "no-employee", "inactive-employee", "other-employee", "overlap", "invalid-period", "half-day", "no-leave-type", "refused", "no-workspace", "module-off", "store-unavailable", "error"];
    for (const r of all) expect(isGlobalReason(r) && isItemReason(r)).toBe(false);
    expect(isGlobalReason("no-workspace")).toBe(true);
    expect(isGlobalReason("module-off")).toBe(true);
    expect(isGlobalReason("store-unavailable")).toBe(true);
    expect(isItemReason("overlap")).toBe(true);
    expect(isItemReason("no-employee")).toBe(false);
  });
});

describe("skipText", () => {
  it("always starts with the words the Activity log is searched by, names the person, and has no stack trace", () => {
    const person: SkipReason[] = ["no-email", "no-employee", "inactive-employee", "other-employee", "overlap", "invalid-period", "half-day", "no-leave-type", "refused", "error"];
    for (const r of person) {
      const t = skipText(r, "Amit Patil", "x");
      expect(t).toMatch(/^HR Studio sync (skipped|failed)/);
      expect(t).toContain("Amit Patil");
    }
    expect(skipText("no-workspace", "")).toMatch(/^HR Studio sync skipped/);
    expect(skipText("module-off", "")).toMatch(/switched off/);
    expect(skipText("store-unavailable", "")).toMatch(/could not be opened/);
  });
  it("says what to do for a missing employee, and names the leave type that has no counterpart", () => {
    expect(skipText("no-employee", "Amit Patil")).toMatch(/same email/);
    expect(skipText("no-leave-type", "Amit Patil", "Privileged Leave")).toContain('"Privileged Leave"');
  });
});

describe("runSummary", () => {
  it("counts what was sent, what was already there and what was skipped", () => {
    expect(runSummary({ created: 4, updated: 1, unchanged: 7, "no-employee": 3, overlap: 1 })).toBe("5 sent (1 changed), 7 already there, 4 skipped (3 no employee, 1 overlap)");
  });
  it("is short when nothing happened", () => {
    expect(runSummary({})).toBe("0 sent, 0 already there");
  });
  it("mentions what was taken out", () => {
    expect(runSummary({ removed: 2, unchanged: 1 })).toBe("0 sent, 2 removed, 1 already there");
  });
  it("does not count a day that was not complete as skipped", () => {
    expect(runSummary({ created: 1, "not-complete": 5 })).toBe("1 sent, 0 already there");
  });
});

describe("Add to HR Studio: the department that is picked", () => {
  const HR = ["Operations", "Sales", "Finance", "HR", "Member Services"];
  it("is the HR Studio department with the same name, ignoring case and spaces", () => {
    expect(matchDepartment("operations", HR)).toBe("Operations");
    expect(matchDepartment("  SALES ", HR)).toBe("Sales");
    expect(matchDepartment("member   services", HR)).toBe("Member Services");
  });
  it("returns HR Studio's own spelling, never the candidate's", () => {
    expect(matchDepartment("hr", HR)).toBe("HR");
  });
  it("is none when no name is equal: nothing is guessed, nothing is added", () => {
    expect(matchDepartment("Production", HR)).toBeNull();
    expect(matchDepartment("Operation", HR)).toBeNull();
    expect(matchDepartment("", HR)).toBeNull();
    expect(matchDepartment("   ", HR)).toBeNull();
    expect(matchDepartment("Production", [])).toBeNull();
  });
});

describe("Add to HR Studio: the joining date", () => {
  const NOON_UTC = Date.parse("2026-12-17T12:00:00Z"); // 17:30 in India
  const LATE_UTC = Date.parse("2026-12-17T20:00:00Z"); // 01:30 on the 18th in India
  it("today is India's day", () => {
    expect(todayIST(NOON_UTC)).toBe("2026-12-17");
    expect(todayIST(LATE_UTC)).toBe("2026-12-18");
  });
  it("is the accepted offer's date, else today", () => {
    expect(joiningDateFor("2027-01-05", NOON_UTC)).toBe("2027-01-05");
    expect(joiningDateFor(null, NOON_UTC)).toBe("2026-12-17");
    expect(joiningDateFor(undefined, LATE_UTC)).toBe("2026-12-18");
    expect(joiningDateFor("not a date", NOON_UTC)).toBe("2026-12-17");
  });
  it("accepts real calendar days only", () => {
    expect(isIsoDay("2026-02-28")).toBe(true);
    expect(isIsoDay("2026-02-30")).toBe(false);
    expect(isIsoDay("17/12/2026")).toBe(false);
    expect(isIsoDay(20261217)).toBe(false);
  });
});
