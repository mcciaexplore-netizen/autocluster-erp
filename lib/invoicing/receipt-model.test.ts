import { describe, expect, it } from "vitest";
import type { InvoiceDoc, Payment } from "@/db/schema";
import { buildReceiptModel, inReceivedOrder, receiptSuffix } from "./receipt-model";
import type { PdfOrg } from "./pdf-model";

// Made-up values only.
const org = { name: "Demo Institute", address: "1 Demo Road", gstin: "27AAAAA0000A1Z5", phone: "9000100001", email: "accounts@demo.example", pan: "ABCDE1234F", cin: "", isoLine: "", letterhead: "", website: "", registeredOffice: "", homeStateName: "Maharashtra" } as PdfOrg;
const pictures = { logo: null, seal: null, signature: null, qr: null };
const doc = { id: "d", number: "ENV/202600001", docDate: "2026-12-01", billTo: { name: "Demo Buyer", addressLines: [], city: "Pune", pincode: "411019", stateCode: "27", stateName: "Maharashtra", gstin: "", pan: "", gstRegistered: true } } as unknown as InvoiceDoc;
const pay = (id: string, paidOn: string, amount: string, tds = "0.00", at = 0, over: Partial<Payment> = {}): Payment => ({ id, invoiceId: "i", amount, tdsAmount: tds, paidOn, mode: "BANK", reference: null, notes: null, createdAt: new Date(1_700_000_000_000 + at), ...over }) as Payment;
const st = { signatoryLabel: "Authorised Signatory", footerLine: "", computerGeneratedText: "Computer generated", wordsOnly: true };

describe("the payment receipt", () => {
  const all = [pay("p2", "2026-12-15", "3000.00", "0.00", 2), pay("p1", "2026-12-10", "4000.00", "100.00", 1), pay("p3", "2026-12-15", "1000.00", "0.00", 3)];

  it("numbers the payments of an invoice in the order they came in: by date, then by when they were recorded", () => {
    expect(inReceivedOrder(all).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(receiptSuffix(all, "p1")).toBe("R1");
    expect(receiptSuffix(all, "p3")).toBe("R3");
    expect(receiptSuffix(all, "nope")).toBe("");
  });

  it("prints who paid, which invoice, the amount in words, the TDS and what is still owed after this payment", () => {
    const m = buildReceiptModel({ doc, payment: all[1], all, invoicePaise: 1_000_000, org, st, pictures });
    expect(m).toMatchObject({ title: "Payment Receipt", number: "ENV/202600001/R1", date: "10-12-2026", invoiceNumber: "ENV/202600001", invoiceDate: "01-12-2026", amountPaise: 400000, tdsPaise: 10000, settledPaise: 410000, mode: "Bank transfer (NEFT / RTGS / IMPS)" });
    expect(m.words).toBe("Rupees Four Thousand Only");
    expect(m.receivedFrom.name).toBe("Demo Buyer");
    // The invoice came to 10,000.00: after the first payment (4,000.00 + 100.00 TDS) 5,900.00 is owed; after all three, 1,900.00 - 0.
    expect(m.balanceAfterPaise).toBe(590000);
    expect(buildReceiptModel({ doc, payment: all[0], all, invoicePaise: 1_000_000, org, st, pictures }).balanceAfterPaise).toBe(290000);
    expect(buildReceiptModel({ doc, payment: all[2], all, invoicePaise: 1_000_000, org, st, pictures }).balanceAfterPaise).toBe(190000);
  });

  it("a payment above what the invoice came to shows as a negative balance (the page prints it as a credit)", () => {
    const m = buildReceiptModel({ doc, payment: all[2], all, invoicePaise: 800_000, org, st, pictures });
    expect(m.balanceAfterPaise).toBe(-10000);
  });
});
