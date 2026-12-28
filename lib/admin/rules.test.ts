import { describe, expect, it } from "vitest";
import { ADM_LIMIT, agreementState, cleanLine, cleanText, daysBetween, isIsoDay, parseArea, rangesOverlap, reminderDue } from "./rules";

describe("text, days and areas", () => {
  it("cleans a text and refuses one that is too long, in plain words", () => {
    expect(cleanText("  a  \r\n\r\n b ", 50, "the note")).toBe("a\n\n b");
    expect(cleanLine("  Demo   Shop \n 1 ", 50, "the name")).toBe("Demo Shop 1");
    expect(() => cleanText("x".repeat(ADM_LIMIT.reason + 1), ADM_LIMIT.reason, "the reason")).toThrow("Please keep the reason under 500 characters.");
    expect(cleanText("x".repeat(ADM_LIMIT.reason), ADM_LIMIT.reason, "the reason")).toHaveLength(500);
  });

  it("knows a real day, and counts the days between two", () => {
    expect(isIsoDay("2026-02-28")).toBe(true);
    expect(isIsoDay("2026-02-30")).toBe(false);
    expect(isIsoDay("28-02-2026")).toBe(false);
    expect(isIsoDay(null)).toBe(false);
    expect(daysBetween("2026-12-28", "2026-12-31")).toBe(3);
    expect(daysBetween("2026-12-31", "2026-12-28")).toBe(-3);
    expect(daysBetween("2026-02-28", "2026-03-01")).toBe(1);
  });

  it("reads an area with commas, two decimals at most, above zero; empty means not given", () => {
    expect(parseArea("")).toBeNull();
    expect(parseArea("  ")).toBeNull();
    expect(parseArea(undefined)).toBeNull();
    expect(parseArea("1,250")).toBe("1250.00");
    expect(parseArea("850.5")).toBe("850.50");
    for (const bad of ["0", "-5", "12.345", "abc", "1e3", "99999999999"]) expect(() => parseArea(bad), bad).toThrow(/area in square feet/);
  });

  it("two stretches overlap when they share a day, ends included", () => {
    expect(rangesOverlap("2026-01-01", "2026-06-30", "2026-06-30", "2026-12-31")).toBe(true);
    expect(rangesOverlap("2026-01-01", "2026-06-30", "2026-07-01", "2026-12-31")).toBe(false);
    expect(rangesOverlap("2026-03-01", "2026-03-31", "2026-01-01", "2026-12-31")).toBe(true);
  });
});

describe("where an agreement stands, and which reminder is due", () => {
  const a = { status: "ACTIVE", startsOn: "2026-01-01", endsOn: "2026-12-31" };
  it("reads Not started, Running, Ends in N days, Ends today, Past its end date, Ended", () => {
    expect(agreementState(a, "2025-12-31", 60)).toMatchObject({ key: "FUTURE", label: "Not started yet", daysLeft: null });
    expect(agreementState(a, "2026-06-01", 60)).toMatchObject({ key: "RUNNING", label: "Running", tone: "ok", daysLeft: 213 });
    expect(agreementState(a, "2026-11-01", 60)).toMatchObject({ key: "ENDING_SOON", label: "Ends in 60 days", tone: "soon", daysLeft: 60 });
    expect(agreementState(a, "2026-10-31", 60)).toMatchObject({ key: "RUNNING" });
    expect(agreementState(a, "2026-12-30", 60).label).toBe("Ends tomorrow");
    expect(agreementState(a, "2026-12-31", 60).label).toBe("Ends today");
    expect(agreementState(a, "2027-01-01", 60)).toMatchObject({ key: "PAST_DATE", tone: "late", daysLeft: -1 });
    expect(agreementState({ ...a, status: "ENDED" }, "2026-06-01", 60)).toMatchObject({ key: "ENDED", label: "Ended", tone: "cancelled", daysLeft: null });
  });

  it("each reminder is due once: the first inside 60 days, the second inside 30; a late find gets the second only; nothing for an ended or past agreement", () => {
    const x = { ...a, firstSent: false, secondSent: false };
    expect(reminderDue(x, "2026-10-31", 60, 30)).toBeNull();
    expect(reminderDue(x, "2026-11-01", 60, 30)).toBe("FIRST");
    expect(reminderDue({ ...x, firstSent: true }, "2026-11-20", 60, 30)).toBeNull();
    expect(reminderDue({ ...x, firstSent: true }, "2026-12-01", 60, 30)).toBe("SECOND");
    expect(reminderDue({ ...x, firstSent: true, secondSent: true }, "2026-12-20", 60, 30)).toBeNull();
    expect(reminderDue(x, "2026-12-15", 60, 30)).toBe("SECOND");
    expect(reminderDue(x, "2026-12-31", 60, 30)).toBe("SECOND");
    expect(reminderDue(x, "2027-01-01", 60, 30)).toBeNull();
    expect(reminderDue({ ...x, status: "ENDED" }, "2026-12-15", 60, 30)).toBeNull();
    expect(reminderDue(x, "2025-12-15", 60, 30)).toBeNull();
  });
});
