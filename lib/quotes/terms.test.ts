import { describe, expect, it } from "vitest";
import { DEFAULT_TERMS_TEMPLATE, fillTerms, templateFor } from "./terms";

const fill = { leadTimeDays: 12, taxRate: "18", paymentTerm: "30 days from the invoice date", chequePayee: "the Institute" };

describe("terms and conditions", () => {
  it("fills lead time, tax, the chosen payment term and the cheque payee into the wording", () => {
    const t = fillTerms("{lead_time} | {tax} | {payment_terms} | {cheque_payee}", fill);
    expect(t).toBe("12 days | Tax at 18% extra | Payment terms: 30 days from the invoice date | the Institute");
  });

  it("never picks a payment term: none chosen reads 'to be confirmed'", () => {
    expect(fillTerms("{payment_terms}", { ...fill, paymentTerm: "" })).toBe("Payment terms: to be confirmed");
  });

  it("values ACDRI has not given stay plain: no lead time, no tax rate", () => {
    const t = fillTerms("{lead_time}; {tax}", { ...fill, leadTimeDays: null, taxRate: null });
    expect(t).toBe("to be confirmed; Tax as applicable");
    expect(fillTerms("{lead_time}", { ...fill, leadTimeDays: 1 })).toBe("1 day");
  });

  it("starts from the department's wording, else the general one, else the built-in", () => {
    expect(templateFor("ENV terms", "general")).toBe("ENV terms");
    expect(templateFor("  ", "general")).toBe("general");
    expect(templateFor(null, "")).toBe(DEFAULT_TERMS_TEMPLATE);
    expect(fillTerms("", fill)).toContain("12 days");
  });
});
