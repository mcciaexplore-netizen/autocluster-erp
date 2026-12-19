import { describe, expect, it } from "vitest";
import { BLOCKING_ASKS, CONFIRMATION_KINDS, CONFIRMATION_NOTE_MIN, STAGE_ASK_KEYS, cleanAsks, isConfirmationKind, isStageAsk } from "./stage-asks";

describe("what a stage asks for", () => {
  it("knows the four questions", () => {
    expect(STAGE_ASK_KEYS).toEqual(["gst", "pending", "nda", "confirmation"]);
    expect(isStageAsk("gst")).toBe(true);
    expect(isStageAsk("toString")).toBe(false);
    expect(isStageAsk("__proto__")).toBe(false);
  });

  it("an NDA is offered, never required", () => {
    expect(BLOCKING_ASKS).not.toContain("nda");
    expect(BLOCKING_ASKS).toEqual(expect.arrayContaining(["gst", "pending", "confirmation"]));
  });

  it("cleans a list: only known questions, each once, in the usual order", () => {
    expect(cleanAsks(["confirmation", "gst", "gst", "bogus", 3])).toEqual(["gst", "confirmation"]);
    expect(cleanAsks(null)).toEqual([]);
    expect(cleanAsks(undefined)).toEqual([]);
  });

  it("a customer confirms by PO, email confirmation or advance payment, with a note", () => {
    expect(Object.keys(CONFIRMATION_KINDS)).toEqual(["PO", "EMAIL", "ADVANCE"]);
    expect(isConfirmationKind("PO")).toBe(true);
    expect(isConfirmationKind("PHONE")).toBe(false);
    expect(CONFIRMATION_NOTE_MIN).toBeGreaterThanOrEqual(3);
  });
});
