import { describe, expect, it } from "vitest";
import { depositStatus, monthsLater } from "./rules";

describe("Incubation rules", () => {
  it("adds whole months to an end date, and keeps the end of a month the end of a month", () => {
    expect(monthsLater("2026-12-31", 3)).toBe("2027-03-31");
    expect(monthsLater("2026-12-31", 2)).toBe("2027-02-28");
    expect(monthsLater("2027-02-28", 1)).toBe("2027-03-31");
    expect(monthsLater("2027-12-31", 2)).toBe("2028-02-29");
    expect(monthsLater("2027-01-30", 1)).toBe("2027-02-28");
    expect(monthsLater("2026-06-14", 12)).toBe("2027-06-14");
    expect(monthsLater("2026-11-15", 1)).toBe("2026-12-15");
    expect(monthsLater("2026-12-15", 60)).toBe("2031-12-15");
  });
  it("says where a deposit stands", () => {
    expect(depositStatus({ receivedOn: null, refundedOn: null })).toBe("DUE");
    expect(depositStatus({ receivedOn: "2026-12-01", refundedOn: null })).toBe("HELD");
    expect(depositStatus({ receivedOn: "2026-12-01", refundedOn: "2027-12-01" })).toBe("SETTLED");
  });
});
