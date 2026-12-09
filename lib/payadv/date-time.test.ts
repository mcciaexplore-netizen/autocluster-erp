import { describe, expect, it } from "vitest";
import { addCalendarDays, calendarDayOfWeek, calendarDaysBetween, formatDateOnly, formatDateOnlyShort, formatIstDate, formatIstDateTime, istCalendarParts, todayInIst } from "./date-time";

describe("IST date helpers", () => {
  const earlyMorningIst = new Date("2026-03-31T19:00:00.000Z"); // 1 Apr, 00:30 IST

  it("uses the next IST calendar day while UTC is still on the previous day", () => {
    expect(todayInIst(earlyMorningIst)).toBe("2026-04-01");
    expect(formatIstDate(earlyMorningIst)).toBe("01/04/2026");
    expect(formatIstDateTime(earlyMorningIst)).toContain("01/04/2026");
    expect(istCalendarParts(earlyMorningIst)).toEqual({ year: 2026, month: 4, day: 1 });
  });

  it("takes the clock as a parameter: the same instant always gives the same day", () => {
    expect(todayInIst(new Date("2026-12-09T18:29:59.000Z"))).toBe("2026-12-09");
    expect(todayInIst(new Date("2026-12-09T18:30:00.000Z"))).toBe("2026-12-10");
  });

  it("formats date-only values without a time zone shift", () => {
    expect(formatDateOnly("2026-10-08")).toBe("08/10/2026");
    expect(formatDateOnly(null)).toBe("-");
    expect(formatDateOnly("not a date")).toBe("not a date");
    expect(formatDateOnlyShort("2026-10-06")).toMatch(/06 Oct/);
    expect(formatIstDate(null)).toBe("-");
  });

  it("does calendar arithmetic on YYYY-MM-DD strings", () => {
    expect(addCalendarDays("2026-01-28", 7)).toBe("2026-02-04");
    expect(addCalendarDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(calendarDaysBetween("2026-10-01", "2026-10-08")).toBe(7);
    expect(calendarDayOfWeek("2026-10-04")).toBe(0);
  });
});
