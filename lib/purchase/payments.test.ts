import { describe, expect, it } from "vitest";
import { cleanSerial, PAYMENT_STATE_LABEL, paymentState } from "./payments";

describe("where a linked payment is (Pratik's answer 3)", () => {
  it("turns Payment Desk's status into a word; a recorded payment is Paid whatever the status says", () => {
    expect(paymentState({ status: "SUBMITTED", paymentDoneAt: null })).toBe("WAITING");
    expect(paymentState({ status: "APPROVED", paymentDoneAt: null })).toBe("APPROVED");
    expect(paymentState({ status: "APPROVED", paymentDoneAt: new Date("2030-01-01") })).toBe("PAID");
    expect(paymentState({ status: "SENT_BACK", paymentDoneAt: null })).toBe("SENT_BACK");
    expect(paymentState({ status: "REJECTED", paymentDoneAt: null })).toBe("REJECTED");
    expect(paymentState({ status: "SOMETHING_NEW", paymentDoneAt: null })).toBe("WAITING");
    for (const k of ["WAITING", "APPROVED", "PAID", "SENT_BACK", "REJECTED"] as const) expect(PAYMENT_STATE_LABEL[k]).toBeTruthy();
  });

  it("tidies the number as typed and refuses an empty or very long one", () => {
    expect(cleanSerial("  DEMO/2026-27/0001 ")).toBe("DEMO/2026-27/0001");
    expect(cleanSerial("DEMO /  2026-27")).toBe("DEMO / 2026-27");
    expect(() => cleanSerial("   ")).toThrow(/payment advice number/);
    expect(() => cleanSerial(null)).toThrow(/payment advice number/);
    expect(() => cleanSerial("x".repeat(61))).toThrow(/too long/);
  });
});
