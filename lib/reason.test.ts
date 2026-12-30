import { describe, expect, it } from "vitest";
import { CHANGE_QUESTION, cleanReason, REASON_ASK, REASON_MAX, REASON_MIN, reasonQuestion, withReason } from "./reason";

describe("the question over the reason box (Issue #134)", () => {
  it("suits what the person is doing; a real change keeps the usual question", () => {
    expect(reasonQuestion("Approve")).toBe("Why are you approving this?");
    expect(reasonQuestion("Reject")).toBe("Why are you rejecting this?");
    for (const b of ["Withdraw", "Withdraw the request"]) expect(reasonQuestion(b)).toBe("Why are you withdrawing this?");
    for (const b of ["Send for approval", "Ask for approval", "Ask again"]) expect(reasonQuestion(b)).toBe("Why are you asking for this?");
    expect(reasonQuestion("Send back")).toBe("What is wrong with it?");
    for (const b of ["Save changes", "Change the date", undefined, null, ""]) expect(reasonQuestion(b)).toBe(CHANGE_QUESTION);
  });
});

describe("a reason on every change", () => {
  it("needs at least 5 letters, once spaces are tidied", () => {
    expect(REASON_MIN).toBe(5);
    for (const bad of ["", "   ", "no", "ab  c", undefined, null, 12345, {}]) expect(cleanReason(bad), String(bad)).toEqual({ ok: false, message: REASON_ASK });
    expect(cleanReason("  Customer   asked for it  ")).toEqual({ ok: true, reason: "Customer asked for it" });
    expect(cleanReason("12345")).toEqual({ ok: true, reason: "12345" });
  });

  it("has a top limit, with a message that names it", () => {
    expect(cleanReason("x".repeat(REASON_MAX))).toMatchObject({ ok: true });
    const r = cleanReason("x".repeat(REASON_MAX + 1));
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.message).toContain(String(REASON_MAX));
  });

  it("goes after what changed, in the Activity log", () => {
    expect(withReason("Changed the limit. ", "Audit asked")).toBe("Changed the limit. Reason: Audit asked");
  });
});
