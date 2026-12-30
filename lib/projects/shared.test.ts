import { describe, expect, it } from "vitest";
import { sharedState } from "./shared";

describe("sent to the customer (Issue #129)", () => {
  const at = new Date("2026-12-30T05:00:00Z");
  it("says Sent only when an email was really sent; a done step alone never does", () => {
    expect(sharedState([], false)).toEqual({ kind: "NOT_YET", at: null });
    expect(sharedState([], true)).toEqual({ kind: "STEP_DONE", at: null });
    expect(sharedState([{ status: "WAITING", sentAt: null }], true).kind).toBe("WAITING");
    expect(sharedState([{ status: "FAILED", sentAt: null }], true).kind).toBe("WAITING");
    expect(sharedState([{ status: "WAITING", sentAt: null }, { status: "SENT", sentAt: at }], false)).toEqual({ kind: "SENT", at: at.toISOString() });
    // A version a later amendment replaced was never sent.
    expect(sharedState([{ status: "SUPERSEDED", sentAt: null }], false).kind).toBe("NOT_YET");
  });
});
