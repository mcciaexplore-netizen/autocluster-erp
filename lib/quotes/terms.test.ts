import { describe, expect, it } from "vitest";
import { DEFAULT_TERMS_TEMPLATE, fillTerms, templateFor } from "./terms";

const fill = { leadTimeDays: 12, taxRate: "18", paymentTerm: "30 days from the invoice date", chequePayee: "the Institute" };

describe("terms and conditions", () => {
  it("fills lead time, tax, the chosen payment term and the cheque payee into the wording", () => {
    const t = fillTerms("{lead_time} | {tax} | {payment_terms} | {cheque_payee}", fill);
    expect(t).toBe("12 days | Tax at 18% extra | Payment terms: 30 days from the invoice date | the Institute");
  });

  it("does not print 'Payment terms:' twice when the wording already says it in front of the placeholder (Issue #117)", () => {
    expect(fillTerms("4) Payment terms: {payment_terms}.", fill)).toBe("4) Payment terms: 30 days from the invoice date.");
    expect(fillTerms("4) Payment terms: {payment_terms}.", { ...fill, paymentTerm: "" })).toBe("4) Payment terms: to be confirmed.");
    expect(fillTerms("4) payment terms : {payment_terms}", fill)).toBe("4) payment terms : 30 days from the invoice date");
    // A dash, nothing at all, or the other ways of naming it: once too (Pratham's retest).
    for (const label of ["Payment terms - ", "Payment terms \u2013 ", "Payment terms ", "PAYMENT TERM-", "Terms of payment: ", "Terms of payment ", "Payment: "]) {
      expect(fillTerms(`4) ${label}{payment_terms}.`, fill), label).toBe(`4) ${label}30 days from the invoice date.`);
    }
    expect(fillTerms("4) Payment terms{payment_terms}.", fill)).toBe("4) Payment terms 30 days from the invoice date.");
    // "payment" as an ordinary word is not a label.
    expect(fillTerms("Please make the payment {payment_terms}", fill)).toBe("Please make the payment Payment terms: 30 days from the invoice date");
    // Without the words in the wording they are still added, as before, also when the placeholder is used twice.
    expect(fillTerms("2) {tax}. {payment_terms}.", fill)).toBe("2) Tax at 18% extra. Payment terms: 30 days from the invoice date.");
    expect(fillTerms("{payment_terms} / Payment terms: {payment_terms}", fill)).toBe("Payment terms: 30 days from the invoice date / Payment terms: 30 days from the invoice date");
    // A term with a dollar sign is put in as written.
    expect(fillTerms("{payment_terms}", { ...fill, paymentTerm: "50% advance, balance $& later" })).toBe("Payment terms: 50% advance, balance $& later");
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
