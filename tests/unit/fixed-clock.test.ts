import { afterEach, describe, expect, it } from "vitest";
import { startClockAt } from "@/tests/fixed-clock";
import { checkInOpen } from "@/lib/attendance/checkin-rules";
import { istDay, istMinutes, weekday } from "@/lib/attendance/time";

/** The helper the Attendance database test uses, so that it does not depend on the day or the hour it runs on (Issue #43). */
describe("the fixed clock for tests", () => {
  const RealDate = globalThis.Date;
  let stop: (() => void) | undefined;
  const start = (moment: string) => (stop = startClockAt(moment));
  afterEach(() => {
    stop?.();
    stop = undefined;
  });

  it("starts at the moment given, in India time: a Wednesday, 10:00", () => {
    start("2026-12-16T10:00:00+05:30");
    expect(istDay()).toBe("2026-12-16");
    expect(weekday(istDay())).toBe(3);
    expect(istMinutes()).toBeGreaterThanOrEqual(600);
    expect(istMinutes()).toBeLessThan(610);
    expect(new Date().getTime()).toBeGreaterThanOrEqual(Date.parse("2026-12-16T04:30:00Z"));
    expect(new Date().getTime()).toBeLessThan(Date.parse("2026-12-16T04:40:00Z"));
  });

  it("keeps running at the normal speed, so two moments are never the same key", async () => {
    start("2026-12-16T10:00:00+05:30");
    const a = Date.now();
    await new Promise((r) => setTimeout(r, 30));
    const b = Date.now();
    expect(b - a).toBeGreaterThanOrEqual(20);
    expect(b - a).toBeLessThan(2000);
  });

  it("a day off and an early hour can be set on purpose: Sunday 11:00, and Wednesday 6:30 before check-in opens", () => {
    start("2026-12-20T11:00:00+05:30");
    expect(weekday(istDay())).toBe(0);
    stop?.();
    start("2026-12-16T06:30:00+05:30");
    expect(checkInOpen(istMinutes())).toBe(false);
    stop?.();
    start("2026-12-16T10:00:00+05:30");
    expect(checkInOpen(istMinutes())).toBe(true);
  });

  it("dates still behave as dates inside it", () => {
    start("2026-12-16T10:00:00+05:30");
    expect(new Date(0).toISOString()).toBe("1970-01-01T00:00:00.000Z");
    expect(new Date("2026-01-01T00:00:00Z").getTime()).toBe(Date.UTC(2026, 0, 1));
    expect(new Date(2026, 0, 1).getFullYear()).toBe(2026);
    expect(new Date() instanceof Date).toBe(true);
    expect(new RealDate(0) instanceof Date).toBe(true);
    expect(new Date() instanceof RealDate).toBe(true);
    expect(Object.prototype.toString.call(new Date())).toBe("[object Date]");
    expect(JSON.stringify({ at: new Date(0) })).toBe('{"at":"1970-01-01T00:00:00.000Z"}');
    expect(typeof Date()).toBe("string");
    class Later extends Date {}
    expect(new Later().getTime()).toBeGreaterThanOrEqual(Date.parse("2026-12-16T04:30:00Z"));
  });

  it("puts the real Date back, and refuses something that is not a date", () => {
    start("2026-12-16T10:00:00+05:30");
    expect(globalThis.Date).not.toBe(RealDate);
    stop?.();
    stop = undefined;
    expect(globalThis.Date).toBe(RealDate);
    expect(() => startClockAt("not a date")).toThrow(/not a date and time/);
    expect(globalThis.Date).toBe(RealDate);
  });
});
