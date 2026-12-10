import { describe, expect, it } from "vitest";
import { BULK_ACTION_TABS, BULK_CHUNK_SIZE, bulkActionForTab, bulkRequestSchema, validatePaymentRow, type BulkLoadedRow } from "./bulk";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const BATCH = "33333333-3333-4333-8333-333333333333";

const neft = (over: Partial<BulkLoadedRow> = {}): BulkLoadedRow => ({
  paymentMode: "NEFT",
  amount: "1000.00",
  basicAmount: "1000.00",
  payableAmount: "900.00",
  billPassedFor: null,
  totalPaid: "0.00",
  ...over,
});

describe("bulk actions and tabs", () => {
  it("each action belongs to exactly one stage tab", () => {
    expect(BULK_ACTION_TABS).toEqual({ receive: ["awaiting_finance"], verify: ["received_in_process"], payment: ["verified_ready_payment"] });
    expect(bulkActionForTab("awaiting_finance")).toBe("receive");
    expect(bulkActionForTab("received_in_process")).toBe("verify");
    expect(bulkActionForTab("verified_ready_payment")).toBe("payment");
  });

  it("other tabs have no bulk action", () => {
    for (const tab of ["waiting_authority", "approval_1", "partial_payment_done", "payment_done", "sent_back", "rejected", "all"] as const) {
      expect(bulkActionForTab(tab as never)).toBeNull();
    }
  });

  it("the browser sends five at a time, as the original did", () => {
    expect(BULK_CHUNK_SIZE).toBe(5);
  });
});

describe("bulkRequestSchema", () => {
  const schema = bulkRequestSchema(3);
  const ok = { action: "receive", items: [{ id: ID_A }], batchId: BATCH };

  it("accepts a normal request and defaults dryRun to false", () => {
    const parsed = schema.parse(ok);
    expect(parsed.dryRun).toBe(false);
    expect(parsed.items).toHaveLength(1);
  });

  it("refuses an unknown action, a bad id, a bad batch id, and no items", () => {
    expect(schema.safeParse({ ...ok, action: "delete" }).success).toBe(false);
    expect(schema.safeParse({ ...ok, items: [{ id: "nope" }] }).success).toBe(false);
    expect(schema.safeParse({ ...ok, batchId: "nope" }).success).toBe(false);
    const empty = schema.safeParse({ ...ok, items: [] });
    expect(empty.success).toBe(false);
    if (!empty.success) expect(empty.error.issues[0].message).toBe("Select at least one submission.");
  });

  it("enforces the organisation's limit", () => {
    const items = [ID_A, ID_B, "44444444-4444-4444-8444-444444444444", "55555555-5555-4555-8555-555555555555"].map((id) => ({ id }));
    const result = schema.safeParse({ ...ok, items });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0].message).toBe("Select at most 3 submissions at a time.");
    expect(bulkRequestSchema(4).safeParse({ ...ok, items }).success).toBe(true);
  });

  it("refuses the same submission twice", () => {
    const result = schema.safeParse({ ...ok, items: [{ id: ID_A }, { id: ID_A }] });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0].message).toBe("The same submission is listed twice.");
  });

  it("checks the NEFT row inputs' shape: expectedTotalPaid is money with at most two decimals, reference is short", () => {
    const row = (extra: object) => schema.safeParse({ ...ok, action: "payment", items: [{ id: ID_A, amount: 10, ...extra }] }).success;
    expect(row({ expectedTotalPaid: "0.00" })).toBe(true);
    expect(row({ expectedTotalPaid: "12" })).toBe(true);
    expect(row({ expectedTotalPaid: "12.345" })).toBe(false);
    expect(row({ expectedTotalPaid: "-1" })).toBe(false);
    expect(row({ reference: "x".repeat(201) })).toBe(false);
    expect(row({ reference: "UTR123" })).toBe(true);
  });
});

describe("validatePaymentRow", () => {
  const item = (amount: number | undefined, expectedTotalPaid: string | undefined = "0.00") => ({ amount, expectedTotalPaid });

  it("accepts a partial and the full remaining amount", () => {
    expect(validatePaymentRow(neft(), item(400))).toBeNull();
    expect(validatePaymentRow(neft(), item(900))).toBeNull();
    expect(validatePaymentRow(neft({ totalPaid: "400.00" }), item(500, "400.00"))).toBeNull();
  });

  it("a Cash Voucher has no row input to check", () => {
    expect(validatePaymentRow(neft({ paymentMode: "CASH" }), item(undefined, undefined))).toBeNull();
  });

  it("needs a positive amount, with at most two decimals", () => {
    expect(validatePaymentRow(neft(), item(undefined))).toBe("Enter an amount paid greater than 0.");
    expect(validatePaymentRow(neft(), item(0))).toBe("Enter an amount paid greater than 0.");
    expect(validatePaymentRow(neft(), item(-5))).toBe("Enter an amount paid greater than 0.");
    expect(validatePaymentRow(neft(), item(Number.NaN))).toBe("Enter an amount paid greater than 0.");
    expect(validatePaymentRow(neft(), item(10.005))).toBe("The amount can have at most 2 decimal places.");
    expect(validatePaymentRow(neft(), item(10.25))).toBeNull();
  });

  it("refuses more than the remaining balance of the saved payable, naming the balance", () => {
    expect(validatePaymentRow(neft(), item(900.01))).toBe("The amount is more than the remaining ₹ 900.00.");
    expect(validatePaymentRow(neft({ totalPaid: "400.00" }), item(600, "400.00"))).toBe("The amount is more than the remaining ₹ 500.00.");
  });

  it("with no saved payable the cap is the Basic amount", () => {
    expect(validatePaymentRow(neft({ payableAmount: null }), item(1000))).toBeNull();
    expect(validatePaymentRow(neft({ payableAmount: null }), item(1000.01))).toBe("The amount is more than the Basic amount of ₹ 1,000.00.");
  });

  it("refuses a row with no payable and no Basic amount", () => {
    expect(validatePaymentRow(neft({ payableAmount: null, basicAmount: null }), item(10))).toBe("Basic Amount is unavailable for this submission; contact Accounts before paying it.");
  });

  it("needs the total paid the person saw, so a payment recorded meanwhile is never paid twice", () => {
    expect(validatePaymentRow(neft(), { amount: 100 })).toBe("Reload the page and try again.");
  });
});
