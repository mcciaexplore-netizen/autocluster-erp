import { describe, expect, it } from "vitest";
import { addMonthsIso, calibrationStatus, CAL_ORDER, dueAfter, dueOnTestDate, isIsoDate, nextRepeat, wantedStatus } from "./calibration";

describe("due date maths", () => {
  it("adds months on the same day, and to the last day of a shorter month", () => {
    expect(dueAfter("2026-03-15", 12)).toBe("2027-03-15");
    expect(addMonthsIso("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsIso("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsIso("2028-02-29", 12)).toBe("2029-02-28");
    expect(addMonthsIso("2026-11-30", 3)).toBe("2027-02-28");
    expect(addMonthsIso("2026-12-20", 6)).toBe("2027-06-20");
    expect(addMonthsIso("2026-12-20", 0)).toBe("2026-12-20");
  });

  it("repeats a preventive task by days or months", () => {
    expect(nextRepeat("2026-12-20", 10, "DAYS")).toBe("2026-12-30");
    expect(nextRepeat("2026-12-20", 3, "MONTHS")).toBe("2027-03-20");
    expect(nextRepeat("2026-12-25", 10, "DAYS")).toBe("2027-01-04");
  });

  it("knows a real calendar date", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("28-02-2026")).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });
});

describe("calibration status (due soon, overdue, back to OK)", () => {
  const m = (nextDueOn: string | null, extra: Partial<{ needsCalibration: boolean; status: string }> = {}) => ({ needsCalibration: true, status: "IN_SERVICE", nextDueOn, ...extra });
  const today = "2026-12-20";

  it("is due soon inside the lead days, and OK outside them", () => {
    expect(calibrationStatus(m("2027-01-19"), today, 30)).toMatchObject({ state: "DUE_SOON", daysLeft: 30, label: "Due in 30 days" });
    expect(calibrationStatus(m("2027-01-20"), today, 30)).toMatchObject({ state: "OK", daysLeft: 31 });
    expect(calibrationStatus(m("2026-12-21"), today, 30)).toMatchObject({ state: "DUE_SOON", label: "Due in 1 day" });
  });

  it("is still fine on the due date itself and overdue the day after", () => {
    expect(calibrationStatus(m("2026-12-20"), today, 30)).toMatchObject({ state: "DUE_SOON", daysLeft: 0, label: "Due today" });
    expect(calibrationStatus(m("2026-12-19"), today, 30)).toMatchObject({ state: "OVERDUE", daysLeft: -1, label: "Overdue by 1 day" });
    expect(calibrationStatus(m("2026-11-20"), today, 30)).toMatchObject({ state: "OVERDUE", daysLeft: -30, label: "Overdue by 30 days" });
  });

  it("a new due date brings an overdue machine back to OK", () => {
    expect(calibrationStatus(m("2026-12-01"), today, 30).state).toBe("OVERDUE");
    expect(calibrationStatus(m("2027-12-01"), today, 30).state).toBe("OK");
  });

  it("has no date, or needs none", () => {
    expect(calibrationStatus(m(null), today, 30).state).toBe("NO_DATE");
    expect(calibrationStatus(m("2020-01-01", { needsCalibration: false }), today, 30).state).toBe("NOT_REQUIRED");
    expect(calibrationStatus(m("2020-01-01", { status: "RETIRED" }), today, 30)).toMatchObject({ state: "NOT_REQUIRED", label: "Retired" });
  });

  it("sorts the worst first", () => {
    expect([...(["OK", "OVERDUE", "NOT_REQUIRED", "DUE_SOON", "NO_DATE"] as const)].sort((a, b) => CAL_ORDER[a] - CAL_ORDER[b])).toEqual(["OVERDUE", "DUE_SOON", "NO_DATE", "OK", "NOT_REQUIRED"]);
  });
});

describe("the status a machine should have", () => {
  const today = "2026-12-20";
  it("goes out of calibration when overdue, and back when the date is renewed", () => {
    expect(wantedStatus({ status: "IN_SERVICE", needsCalibration: true, nextDueOn: "2026-12-19" }, today, false)).toBe("OUT_OF_CALIBRATION");
    expect(wantedStatus({ status: "OUT_OF_CALIBRATION", needsCalibration: true, nextDueOn: "2027-12-19" }, today, false)).toBe("IN_SERVICE");
    expect(wantedStatus({ status: "IN_SERVICE", needsCalibration: true, nextDueOn: "2026-12-20" }, today, false)).toBe("IN_SERVICE");
  });
  it("is under maintenance during downtime, and a retired machine never changes", () => {
    expect(wantedStatus({ status: "IN_SERVICE", needsCalibration: true, nextDueOn: "2027-01-01" }, today, true)).toBe("UNDER_MAINTENANCE");
    expect(wantedStatus({ status: "UNDER_MAINTENANCE", needsCalibration: true, nextDueOn: "2027-01-01" }, today, false)).toBe("IN_SERVICE");
    expect(wantedStatus({ status: "RETIRED", needsCalibration: true, nextDueOn: "2020-01-01" }, today, true)).toBe("RETIRED");
    expect(wantedStatus({ status: "IN_SERVICE", needsCalibration: false, nextDueOn: "2020-01-01" }, today, false)).toBe("IN_SERVICE");
  });
});

describe("the due date in force on a test date (what a report prints)", () => {
  const cals = [
    { calibratedOn: "2025-03-10", nextDueOn: "2026-03-10", voided: false },
    { calibratedOn: "2026-03-05", nextDueOn: "2027-03-05", voided: false },
  ];
  it("takes the calibration done on or before the test, so a later one never rewrites an older test", () => {
    expect(dueOnTestDate(cals, "2025-12-01", "2027-03-05")).toBe("2026-03-10");
    expect(dueOnTestDate(cals, "2026-03-04", "2027-03-05")).toBe("2026-03-10");
    expect(dueOnTestDate(cals, "2026-03-05", "2027-03-05")).toBe("2027-03-05");
    expect(dueOnTestDate(cals, "2026-12-20", "2027-03-05")).toBe("2027-03-05");
  });
  it("ignores a voided calibration", () => {
    expect(dueOnTestDate([...cals.slice(0, 1), { calibratedOn: "2026-03-05", nextDueOn: "2027-03-05", voided: true }], "2026-06-01", null)).toBe("2026-03-10");
  });
  it("shows nothing for a test before the first calibration on record, and uses the machine's own date when there is no history", () => {
    expect(dueOnTestDate(cals, "2024-01-01", "2027-03-05")).toBeNull();
    expect(dueOnTestDate([], "2024-01-01", "2027-03-05")).toBe("2027-03-05");
    expect(dueOnTestDate([], "2024-01-01", null)).toBeNull();
  });
});
