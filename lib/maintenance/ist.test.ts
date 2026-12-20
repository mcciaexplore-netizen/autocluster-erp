import { describe, expect, it } from "vitest";
import { fromIstLocal, istLocal, lasted } from "./ist";

describe("India time in the Maintenance forms", () => {
  it("reads a moment as it is in India, whatever the clock's own zone is", () => {
    expect(istLocal(new Date("2026-12-20T08:35:00Z"))).toBe("2026-12-20T14:05");
    expect(istLocal(new Date("2026-12-20T19:00:00Z"))).toBe("2026-12-21T00:30"); // after midnight in India is already the next day
  });
  it("turns a date-and-time box value back into the same moment", () => {
    expect(fromIstLocal("2026-12-20T14:05")).toBe("2026-12-20T08:35:00.000Z");
    expect(fromIstLocal(istLocal(new Date("2026-03-01T22:10:00Z")))).toBe("2026-03-01T22:10:00.000Z");
  });
  it("gives null for nothing or for something that is not a date and time", () => {
    for (const v of ["", "  ", null, undefined, "2026-12-20", "20-12-2026T10:00", "2026-13-40T10:00", "2026-12-20T25:99"]) expect(fromIstLocal(v), String(v)).toBeNull();
  });
  it("says how long a period lasted in plain words", () => {
    const at = "2026-12-20T00:00:00Z";
    expect(lasted(at, null)).toBe("still going");
    expect(lasted(at, "2026-12-20T00:45:00Z")).toBe("45 min");
    expect(lasted(at, "2026-12-20T03:20:00Z")).toBe("3 h 20 min");
    expect(lasted(at, "2026-12-20T05:00:00Z")).toBe("5 h");
    expect(lasted(at, "2026-12-22T04:00:00Z")).toBe("2 days 4 h");
    expect(lasted(at, "2026-12-21T00:00:00Z")).toBe("1 day");
    expect(lasted("2026-12-20T05:00:00Z", at)).toBe("0 min");
  });
});
