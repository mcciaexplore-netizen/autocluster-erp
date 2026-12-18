import { describe, expect, it } from "vitest";
import { CHOOSE_AUTHORITY_MESSAGE, NOT_WAITING_FOR_CORRECTIONS, NOT_WAITING_FOR_DECISION, REFUND_AUDIT_ACTION, REFUND_DECISION_FOR, formatAmount, formatRupees, refundDecisionSchema, sumRupees } from "./decision";

describe("refundDecisionSchema", () => {
  it("lets the authority recommend without remarks", () => {
    expect(refundDecisionSchema.safeParse({ decision: "RECOMMEND" }).success).toBe(true);
  });

  it("needs remarks to send back, with the original's message", () => {
    const r = refundDecisionSchema.safeParse({ decision: "SEND_BACK", remarks: "   " });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("Remarks are required to send a third party refund back.");
  });

  it("needs a reason to reject, with the original's message", () => {
    const r = refundDecisionSchema.safeParse({ decision: "REJECT" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("A reason is required to reject a third party refund.");
  });

  it("trims the remarks and caps them at 1000 characters", () => {
    expect(refundDecisionSchema.parse({ decision: "SEND_BACK", remarks: "  fix the GST  " }).remarks).toBe("fix the GST");
    expect(refundDecisionSchema.safeParse({ decision: "REJECT", remarks: "x".repeat(1001) }).success).toBe(false);
    expect(refundDecisionSchema.safeParse({ decision: "REJECT", remarks: "x".repeat(1000) }).success).toBe(true);
  });

  it("refuses anything that is not one of the three decisions", () => {
    expect(refundDecisionSchema.safeParse({ decision: "APPROVE" }).success).toBe(false);
    expect(refundDecisionSchema.safeParse({}).success).toBe(false);
  });
});

describe("what a decision is stored as, and the original's wording", () => {
  it("maps the button to the stored decision", () => {
    expect(REFUND_DECISION_FOR).toEqual({ RECOMMEND: "RECOMMENDED", SEND_BACK: "SENT_BACK", REJECT: "REJECTED" });
  });

  it("keeps the original's audit actions", () => {
    expect(REFUND_AUDIT_ACTION).toMatchObject({
      SUBMITTED: "REFUND_REQUEST_SUBMITTED",
      RESUBMITTED: "REFUND_REQUEST_RESUBMITTED",
      RECOMMENDED: "REFUND_REQUEST_RECOMMENDED",
      SENT_BACK: "REFUND_REQUEST_SENT_BACK",
      REJECTED: "REFUND_REQUEST_REJECTED",
      PDF_GENERATED: "REFUND_REQUEST_PDF_GENERATED",
    });
  });

  it("keeps the original's refusals", () => {
    expect(NOT_WAITING_FOR_DECISION).toBe("This third party refund request is not waiting for your decision.");
    expect(NOT_WAITING_FOR_CORRECTIONS).toBe("This third party refund request is not waiting for your corrections.");
    expect(CHOOSE_AUTHORITY_MESSAGE).toBe("Choose a recommending authority from the list.");
  });

  it("formats amounts the Indian way with two decimals", () => {
    expect(formatAmount("4720")).toBe("4,720.00");
    expect(formatAmount(1234567.5)).toBe("12,34,567.50");
    expect(formatRupees("100")).toBe("₹ 100.00");
  });

  it("adds amounts in paise", () => {
    expect(sumRupees(["0.10", "0.20"])).toBe("0.30");
    expect(sumRupees(["4720.00", 1000.5])).toBe("5720.50");
    expect(sumRupees([])).toBe("0.00");
  });
});
