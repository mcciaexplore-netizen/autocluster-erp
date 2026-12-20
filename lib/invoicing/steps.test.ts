import { describe, expect, it } from "vitest";
import { INVOICING_STEP_KEYS, isInvoicingStepKey, stepConfirmText, stepReadiness } from "./steps";

describe("the Projects steps Invoicing can help to tick", () => {
  it("are exactly Sales Order, Invoice and Payment Follow-up", () => {
    expect([...INVOICING_STEP_KEYS]).toEqual(["sales_order", "invoice", "payment_followup"]);
    expect(isInvoicingStepKey("invoice")).toBe(true);
    expect(isInvoicingStepKey("material_in")).toBe(false);
    expect(isInvoicingStepKey("toString")).toBe(false);
  });

  it("Sales Order is ready once an order is confirmed", () => {
    expect(stepReadiness("sales_order", { confirmedOrders: 0, taxRaised: 0, owedPaise: 0 }).ready).toBe(false);
    expect(stepReadiness("sales_order", { confirmedOrders: 1, taxRaised: 0, owedPaise: 0 })).toEqual({ ready: true, why: "The sales order is confirmed." });
    expect(stepReadiness("sales_order", { confirmedOrders: 2, taxRaised: 0, owedPaise: 0 }).why).toBe("2 sales orders are confirmed.");
  });

  it("Invoice is ready once a tax invoice is raised (a proforma or a draft is not enough)", () => {
    expect(stepReadiness("invoice", { confirmedOrders: 1, taxRaised: 0, owedPaise: 0 })).toEqual({ ready: false, why: "No tax invoice has been raised for this project yet." });
    expect(stepReadiness("invoice", { confirmedOrders: 1, taxRaised: 1, owedPaise: 500 }).ready).toBe(true);
  });

  it("Payment follow-up is ready only when there is an invoice and nothing is owed on any of them", () => {
    expect(stepReadiness("payment_followup", { confirmedOrders: 1, taxRaised: 0, owedPaise: 0 }).ready).toBe(false);
    expect(stepReadiness("payment_followup", { confirmedOrders: 1, taxRaised: 2, owedPaise: 1 })).toEqual({ ready: false, why: "Something is still owed on the invoices of this project." });
    expect(stepReadiness("payment_followup", { confirmedOrders: 1, taxRaised: 2, owedPaise: 0 }).ready).toBe(true);
    expect(stepReadiness("payment_followup", { confirmedOrders: 1, taxRaised: 1, owedPaise: -300 }).ready).toBe(true); // a credit note left the customer in credit
  });

  it("the confirmation says what will happen", () => {
    expect(stepConfirmText("Invoice")).toContain('"Invoice" done');
    expect(stepConfirmText("Invoice")).toContain("moves on to its next step");
  });
});
