import { describe, expect, it } from "vitest";
import type { InvoiceDoc, InvoiceDocLine, InvoiceSettings, SalesOrder, SalesOrderLine } from "@/db/schema";
import { buildInvoiceModel, buildSalesOrderModel, copiesOf, einvoiceBlock, pdfDate, pdfDateTime, qtyText, totalQtyOf, type PdfOrg } from "./pdf-model";
import type { InvoiceParty } from "./types";

// Made-up values only.
const party = (name: string, stateCode = "27"): InvoiceParty => ({ name, addressLines: ["Plot 1, Demo Estate"], city: "Pune", pincode: "411019", stateCode, stateName: stateCode === "27" ? "Maharashtra" : "Karnataka", gstin: "27AAAAA0000A1Z5", pan: "", gstRegistered: true });
const org: PdfOrg = { name: "Demo Institute", address: "1 Demo Road", gstin: "27AAAAA0000A1Z5", phone: "9000100001", email: "accounts@demo.example", pan: "ABCDE1234F", cin: "", isoLine: "", letterhead: "", website: "", registeredOffice: "", homeStateName: "Maharashtra" };
const st = { copies: ["Original for Recipient", "Duplicate for Transporter"], wordsOnly: true, showPlaceOfSupply: true, showEway: false, showTransport: false, taxNote: "Tax is added on top.", declarationText: "Declaration", certificateText: "", computerGeneratedText: "Computer generated", footerLine: "", signatoryLabel: "Authorised Signatory", bankAccountName: "Demo", bankName: "Demo Bank", bankBranch: "Demo Branch", bankAccountNo: "000011112222", bankIfsc: "ABCD0123456" } as unknown as InvoiceSettings;
const stateName = (c: string) => (c === "27" ? "Maharashtra" : c === "29" ? "Karnataka" : null);
const pictures = { logo: null, seal: null, signature: null, qr: null };

const line = (no: number, over: Partial<InvoiceDocLine> = {}): InvoiceDocLine => ({ id: `l${no}`, docId: "d", lineNo: no, salesOrderLineId: null, description: `Demo test ${no}`, hsnSac: "998346", uom: "Hours", qty: "10.000", unitPrice: "1000.00", discountPct: "10.00", gstPct: "18.00", taxable: "9000.00", tax: "1620.00", total: "10620.00", ...over });
const doc = (over: Partial<InvoiceDoc> = {}): InvoiceDoc =>
  ({
    id: "d", kind: "TAX", number: "ENV/202600001", status: "RAISED", docDate: "2026-12-20", salesOrderId: null, billTo: party("Demo Buyer"), shipTo: party("Demo Buyer"), placeOfSupplyCode: "27", taxMode: "CGST_SGST", unregisteredBuyer: false,
    kindAttention: "", buyerRef: "PO-1", buyerRefDate: "2026-12-01", internalRef: "", internalRefDate: null, paymentTerms: "30 days", deliveryTerms: "", notes: "", creditDays: 30, dueDate: "2027-01-19",
    subtotal: "10000.00", discountTotal: "1000.00", taxableTotal: "9000.00", cgst: "810.00", sgst: "810.00", igst: "0.00", roundOff: "0.00", grandTotal: "10620.00",
    irn: null, ackNo: null, ackAt: null, signedQr: null, ewayNo: null, ewayAt: null, transportMode: null, ...over,
  }) as unknown as InvoiceDoc;
const build = (d: InvoiceDoc, lines = [line(1)], over: Partial<InvoiceSettings> = {}) => buildInvoiceModel({ doc: d, lines, org, st: { ...st, ...over } as InvoiceSettings, salesOrderNumber: "SOD202600001", stateName, pictures });

describe("the invoice PDF model", () => {
  it("prints every copy from the settings on a raised tax invoice, with the amount in words and the tax summary", () => {
    const m = build(doc());
    expect(m.title).toBe("Tax Invoice");
    expect(m.copies).toEqual(["Original for Recipient", "Duplicate for Transporter"]);
    expect(m.mark).toBeNull();
    expect(m.words).toBe("Rupees Ten Thousand Six Hundred Twenty Only");
    expect(m.summary).toEqual([{ hsnSac: "998346", gstPct: 18, taxablePaise: 900000, cgstPaise: 81000, sgstPaise: 81000, igstPaise: 0 }]);
    expect(m.lines[0]).toMatchObject({ no: 1, qty: "10", ratePaise: 100000, discountPct: "10", gstPct: "18", taxablePaise: 900000 });
    expect(m.placeOfSupply).toBe("Maharashtra (27)");
  });

  it("the buyer's order is the PO number and date, or NA when there is none (a date is never printed without a number)", () => {
    expect(build(doc()).buyerRef).toBe("PO-1");
    expect(build(doc()).buyerRefDate).toBe("2026-12-01");
    expect(build(doc({ buyerRef: "", buyerRefDate: null }))).toMatchObject({ buyerRef: "NA", buyerRefDate: null });
    expect(build(doc({ buyerRef: "  ", buyerRefDate: "2026-12-01" }))).toMatchObject({ buyerRef: "NA", buyerRefDate: null });
  });

  it("drops empty copy names; with none left it prints one plain sheet", () => {
    expect(copiesOf({ copies: ["", "  ", "Original"] })).toEqual(["Original"]);
    expect(copiesOf({ copies: [] })).toEqual([""]);
  });

  it("the four kinds print the same layout under their own title and number label", () => {
    const by = Object.fromEntries((["TAX", "PROFORMA", "CREDIT", "DEBIT"] as const).map((kind) => [kind, build(doc({ kind }))]));
    expect(by.TAX).toMatchObject({ title: "Tax Invoice", numberLabel: "Invoice no" });
    expect(by.PROFORMA).toMatchObject({ title: "Proforma Invoice", numberLabel: "Proforma no" });
    expect(by.CREDIT).toMatchObject({ title: "Credit Note", numberLabel: "Credit note no" });
    expect(by.DEBIT).toMatchObject({ title: "Debit Note", numberLabel: "Debit note no" });
  });

  it("a draft, a cancelled invoice and a proforma are single sheets; a draft and a cancelled one are marked", () => {
    expect(build(doc({ status: "DRAFT", number: null }))).toMatchObject({ mark: "DRAFT", copies: [""], number: "" });
    expect(build(doc({ status: "CANCELLED" }))).toMatchObject({ mark: "CANCELLED", copies: [""] });
    expect(build(doc({ kind: "PROFORMA" }))).toMatchObject({ title: "Proforma Invoice", mark: null, copies: [""], einvoice: { state: "NOT_APPLICABLE" } });
  });

  it("the tax summary table is printed only when Settings > Invoicing switches it on (off by default)", () => {
    expect(build(doc()).showSummary).toBe(false);
    expect(build(doc(), [line(1)], { showTaxSummary: true }).showSummary).toBe(true);
  });

  it("IGST is printed as one tax column", () => {
    const m = build(doc({ taxMode: "IGST", cgst: "0.00", sgst: "0.00", igst: "1620.00", grandTotal: "10620.00", placeOfSupplyCode: "29" }));
    expect(m.summary[0]).toMatchObject({ cgstPaise: 0, sgstPaise: 0, igstPaise: 162000 });
    expect(m.placeOfSupply).toBe("Karnataka (29)");
  });

  it("the place of supply, e-way bill and transport mode print only when the settings say so", () => {
    const d = doc({ ewayNo: "123456789012", ewayAt: new Date("2026-12-21T03:30:00Z"), transportMode: "Road" });
    const off = build(d, [line(1)], { showPlaceOfSupply: false });
    expect(off).toMatchObject({ placeOfSupply: null, ewayNo: null, ewayDate: null, transportMode: null });
    const on = build(d, [line(1)], { showEway: true, showTransport: true });
    expect(on).toMatchObject({ ewayNo: "123456789012", ewayDate: "21-12-2026 09:00" });
    expect(on.transportMode).toBe("Road");
  });

  it("the e-invoice block prints nothing until an IRN is typed in; an unregistered buyer is printed as such; a proforma has none", () => {
    expect(einvoiceBlock(doc(), null)).toEqual({ state: "NOT_ENTERED" });
    expect(einvoiceBlock(doc({ unregisteredBuyer: true }), null)).toEqual({ state: "UNREGISTERED", text: "Unregistered buyer" });
    expect(einvoiceBlock(doc({ kind: "PROFORMA" }), null)).toEqual({ state: "NOT_APPLICABLE" });
    const irn = "ab12".repeat(16);
    expect(einvoiceBlock(doc({ irn, ackNo: "112010000123456", ackAt: new Date("2026-12-20T08:35:00Z") }), "data:image/png;base64,AAAA")).toEqual({ state: "ENTERED", irn, ackNo: "112010000123456", ackAt: "20-12-2026 14:05", qr: "data:image/png;base64,AAAA", barcodeText: irn });
  });

  it("the quantity prints without trailing zeros", () => {
    expect(qtyText("10.000")).toBe("10");
    expect(qtyText("2.500")).toBe("2.5");
  });

  it("dates print as dd-mm-yyyy, with the time as hh:mm; anything that is not a date is left as it is", () => {
    expect(pdfDate("2026-12-20")).toBe("20-12-2026");
    expect(pdfDate("2027-01-05")).toBe("05-01-2027");
    expect(pdfDate("2026-12-20T14:05")).toBe("20-12-2026");
    expect(pdfDateTime("2026-12-20T14:05")).toBe("20-12-2026 14:05");
    expect(pdfDateTime("2026-12-20 14:05")).toBe("20-12-2026 14:05");
    expect(pdfDateTime("2026-12-20")).toBe("20-12-2026");
    expect(pdfDate("")).toBe("");
    expect(pdfDate(null)).toBe("");
    expect(pdfDate("not a date")).toBe("not a date");
  });

  it("the TOTAL row adds the quantities when every line has the same unit, and leaves the total empty when the units differ", () => {
    expect(totalQtyOf([{ qty: "10.000", uom: "Hours" }, { qty: "4.000", uom: "hours " }])).toBe("14");
    expect(totalQtyOf([{ qty: "0.100", uom: "Nos" }, { qty: "0.200", uom: "Nos" }])).toBe("0.3");
    expect(totalQtyOf([{ qty: "2.500", uom: "Nos" }])).toBe("2.5");
    expect(totalQtyOf([{ qty: "10.000", uom: "Hours" }, { qty: "2.000", uom: "Nos" }])).toBeNull();
    expect(totalQtyOf([])).toBeNull();
    expect(build(doc(), [line(1), line(2, { qty: "4.000" })]).totalQty).toBe("14");
    expect(build(doc(), [line(1), line(2, { uom: "Nos" })]).totalQty).toBeNull();
  });
});

describe("the sales order PDF model", () => {
  const so = { id: "s", number: "SOD202600001", status: "CONFIRMED", soDate: "2026-12-20", billTo: party("Demo Buyer"), shipTo: party("Demo Buyer"), placeOfSupplyCode: "27", taxMode: "CGST_SGST", kindAttention: "Asha Demo", paymentTerms: "30 days", deliveryTerms: "", otherReference: "", dispatchThrough: "", destination: "", narration: "Quotation DEMO/QT/0001", poNumber: "PO-1", poDate: "2026-12-01", poAmount: "20000.00", subtotal: "10000.00", discountTotal: "1000.00", taxableTotal: "9000.00", cgst: "810.00", sgst: "810.00", igst: "0.00", roundOff: "0.00", grandTotal: "10620.00" } as unknown as SalesOrder;
  const sl = { id: "x", salesOrderId: "s", lineNo: 1, description: "Demo test", hsnSac: "998346", dueOn: "2026-12-30", qty: "10.000", uom: "Hours", unitPrice: "1000.00", discountPct: "10.00", gstPct: "18.00", taxable: "9000.00", tax: "1620.00", total: "10620.00" } as unknown as SalesOrderLine;

  it("carries the PO, the due date of each line and the totals", () => {
    const m = buildSalesOrderModel({ so, lines: [sl], org, st, quotationNo: "DEMO/QT/0001", stateName, pictures });
    expect(m).toMatchObject({ number: "SOD202600001", mark: null, poNumber: "PO-1", poAmountPaise: 2000000, quotationNo: "DEMO/QT/0001" });
    expect(m.lines[0].dueOn).toBe("2026-12-30");
    expect(m.totals.grandPaise).toBe(1062000);
  });

  it("is stamped while a draft or cancelled; no PO amount is shown when none was given", () => {
    const m = buildSalesOrderModel({ so: { ...so, status: "DRAFT", number: null, poAmount: null }, lines: [sl], org, st, quotationNo: "Q", stateName, pictures });
    expect(m).toMatchObject({ mark: "DRAFT", number: "", poAmountPaise: null });
    expect(buildSalesOrderModel({ so: { ...so, status: "CANCELLED" }, lines: [sl], org, st, quotationNo: "Q", stateName, pictures }).mark).toBe("CANCELLED");
  });
});
