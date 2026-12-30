/**
 * The layout of the invoice, proforma, credit/debit note and sales order PDFs, checked on the rendered page: where the text and the pictures
 * went (lib/pdf/pdf-read.ts reads them back), not just that a PDF came out. Made-up values only.
 */
import { createElement } from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import QRCode from "qrcode";
import { beforeAll, describe, expect, it } from "vitest";
import type { InvoiceDoc, InvoiceDocLine, InvoiceSettings, SalesOrder, SalesOrderLine } from "@/db/schema";
import { buildInvoiceModel, buildSalesOrderModel, type InvoicePdfModel, type PdfOrg, type PdfPictures, type SalesOrderPdfModel } from "@/lib/invoicing/pdf-model";
import type { InvoiceParty } from "@/lib/invoicing/types";
import { FRAME, InvoicePdf, RULE, SalesOrderPdf } from "./invoicing-pdf";
import { overlapping, readPdf, toUnicodeMaps, type PdfRead, type Picture, type TextRun } from "./pdf-read";

/** A one-pixel PNG, as a data address: what the loader hands the layout for a logo, a seal or a signature. */
const PNG1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const IRN = "ab12".repeat(16);

const party = (name: string): InvoiceParty => ({ name, addressLines: ["Plot 1, Demo Estate"], city: "Pune", pincode: "411019", stateCode: "27", stateName: "Maharashtra", gstin: "27AAAAA0000A1Z5", pan: "", gstRegistered: true });
const org: PdfOrg = { name: "Demo Institute", address: "1 Demo Road, Pune", gstin: "27AAAAA0000A1Z5", phone: "020 0000 0000", email: "info@demo.example", pan: "ABCDE1234F", cin: "", isoLine: "", letterhead: "", website: "", registeredOffice: "", homeStateName: "Maharashtra" };
const st = { copies: ["Original for Recipient"], wordsOnly: true, showPlaceOfSupply: true, showEway: false, showTransport: false, taxNote: "", declarationText: "", certificateText: "", computerGeneratedText: "Computer generated document", footerLine: "", signatoryLabel: "Authorised Signatory", bankAccountName: "Demo", bankName: "Demo Bank", bankBranch: "Demo Branch", bankAccountNo: "000011112222", bankIfsc: "ABCD0123456" } as unknown as InvoiceSettings;
const stateName = (c: string) => (c === "27" ? "Maharashtra" : null);
const line = (no: number, over: Partial<InvoiceDocLine> = {}): InvoiceDocLine => ({ id: `l${no}`, docId: "d", lineNo: no, salesOrderLineId: null, description: `Demo test ${no}`, hsnSac: "998346", uom: "Hours", qty: "10.000", unitPrice: "1000.00", discountPct: "10.00", gstPct: "18.00", taxable: "9000.00", tax: "1620.00", total: "10620.00", ...over });
const doc = (over: Partial<InvoiceDoc> = {}): InvoiceDoc =>
  ({
    id: "d", kind: "TAX", number: "ENV/202600001", status: "RAISED", docDate: "2026-12-20", salesOrderId: null, billTo: party("Demo Buyer"), shipTo: party("Demo Consignee"), placeOfSupplyCode: "27", taxMode: "CGST_SGST", unregisteredBuyer: false,
    kindAttention: "", buyerRef: "PO-1", buyerRefDate: "2026-12-01", internalRef: "SOD202600001", internalRefDate: "2026-12-10", paymentTerms: "30 days", deliveryTerms: "", notes: "", creditDays: 30, dueDate: "2027-01-19",
    subtotal: "20000.00", discountTotal: "2000.00", taxableTotal: "18000.00", cgst: "1620.00", sgst: "1620.00", igst: "0.00", roundOff: "0.00", grandTotal: "21240.00",
    irn: IRN, ackNo: "112010000123456", ackAt: new Date("2026-12-20T08:35:00Z"), signedQr: "DEMO-SIGNED-QR", ewayNo: null, ewayAt: null, transportMode: null, ...over,
  }) as unknown as InvoiceDoc;

let pics: PdfPictures;
beforeAll(async () => {
  pics = { logo: PNG1, seal: PNG1, signature: PNG1, qr: await QRCode.toDataURL("DEMO-SIGNED-QR", { margin: 1, width: 120 }) };
});

const invoiceModel = (d: InvoiceDoc, lines = [line(1), line(2, { qty: "4.000" })], p: Partial<PdfPictures> = {}, over: Partial<InvoiceSettings> = {}): InvoicePdfModel =>
  buildInvoiceModel({ doc: d, lines, org, st: { ...st, ...over } as InvoiceSettings, salesOrderNumber: "SOD202600001", stateName, pictures: { ...pics, ...p } });
const renderInvoice = async (m: InvoicePdfModel): Promise<PdfRead> => readPdf(new Uint8Array(await renderToBuffer(createElement(InvoicePdf, { model: m }) as Parameters<typeof renderToBuffer>[0])));

const so = { id: "s", number: "SOD202600001", status: "CONFIRMED", soDate: "2026-12-20", billTo: party("Demo Buyer"), shipTo: party("Demo Consignee"), placeOfSupplyCode: "27", taxMode: "CGST_SGST", kindAttention: "Asha Demo", paymentTerms: "30 days", deliveryTerms: "", otherReference: "", dispatchThrough: "", destination: "", narration: "Quotation DEMO/QT/0001", poNumber: "PO-1", poDate: "2026-12-01", poAmount: "20000.00", subtotal: "20000.00", discountTotal: "2000.00", taxableTotal: "18000.00", cgst: "1620.00", sgst: "1620.00", igst: "0.00", roundOff: "0.00", grandTotal: "21240.00" } as unknown as SalesOrder;
const soLine = (n: number): SalesOrderLine => ({ id: `x${n}`, salesOrderId: "s", lineNo: n, description: `Demo test ${n}`, hsnSac: "998346", dueOn: "2026-12-30", qty: "10.000", uom: "Hours", unitPrice: "1000.00", discountPct: "10.00", gstPct: "18.00", taxable: "9000.00", tax: "1620.00", total: "10620.00" }) as unknown as SalesOrderLine;
const orderModel = (): SalesOrderPdfModel => buildSalesOrderModel({ so, lines: [soLine(1), soLine(2)], org, st, quotationNo: "DEMO/QT/0001", stateName, pictures: pics });
const renderOrder = async (m: SalesOrderPdfModel): Promise<PdfRead> => readPdf(new Uint8Array(await renderToBuffer(createElement(SalesOrderPdf, { model: m }) as Parameters<typeof renderToBuffer>[0])));

/** The QR picture: square, about 70 points, in the top right box and to the left of the logo. */
const isQr = (p: Picture, r: PdfRead) => p.page === 0 && p.x > r.width / 2 && p.x < 420 && p.y < 140 && p.w >= 60 && p.w <= 80 && Math.abs(p.w - p.h) < 1;

/** The first run with exactly this text (page 1). */
const find = (r: PdfRead, text: string, page = 0): TextRun => {
  const hit = r.runs.find((x) => x.page === page && x.text.trim() === text);
  if (!hit) throw new Error(`"${text}" was not printed on page ${page + 1}. Printed: ${r.runs.filter((x) => x.page === page).map((x) => x.text).join(" | ")}`);
  return hit;
};
const centre = (r: TextRun) => r.x + r.w / 2;

describe("Kind attention is drawn with two separate t's (Issue #135)", () => {
  it("on the tax invoice, the proforma and the sales order", async () => {
    const draw = async (el: unknown) => new Uint8Array(await renderToBuffer(el as Parameters<typeof renderToBuffer>[0]));
    const pdfs = [
      await draw(createElement(InvoicePdf, { model: invoiceModel(doc({ kindAttention: "Asha Demo" })) })),
      await draw(createElement(InvoicePdf, { model: invoiceModel(doc({ kind: "PROFORMA", kindAttention: "Asha Demo" })) })),
      await draw(createElement(SalesOrderPdf, { model: orderModel() })),
    ];
    for (const pdf of pdfs) {
      expect((await readPdf(pdf)).runs.map((r) => r.text.trim()).join(" ")).toContain("Kind attention");
      expect(await toUnicodeMaps(pdf)).not.toContain("<0074 0074>");
    }
  });
});

describe("the tax invoice layout", () => {
  let r: PdfRead;
  beforeAll(async () => {
    r = await renderInvoice(invoiceModel(doc()));
  }, 60_000);

  it("has the title centred in a bar across the top, with the name of the copy at the right", () => {
    const title = find(r, "TAX INVOICE");
    expect(Math.abs(centre(title) - r.width / 2)).toBeLessThan(5);
    expect(title.y).toBeLessThan(FRAME + 22);
    const copy = find(r, "Original for Recipient");
    expect(copy.x + copy.w).toBeGreaterThan(r.width - FRAME - 12);
    expect(copy.x).toBeGreaterThan(title.x + title.w);
  });

  it("has a frame round the page", () => {
    const near = (a: number, b: number) => Math.abs(a - b) < 1;
    const corner = (x: number, y: number) => r.points.some((p) => p.page === 0 && near(p.x, x) && near(p.y, y));
    expect(corner(FRAME, FRAME)).toBe(true);
    expect(corner(r.width - FRAME, FRAME)).toBe(true);
    expect(corner(FRAME, r.height - FRAME)).toBe(true);
    expect(corner(r.width - FRAME, r.height - FRAME)).toBe(true);
  });

  it("stacks Bill to and Ship to on the left, with the document's boxes on the right", () => {
    const bill = find(r, "Bill to party");
    const ship = find(r, "Ship to party");
    expect(Math.abs(bill.x - ship.x)).toBeLessThan(1);
    expect(ship.y).toBeGreaterThan(bill.y + 30);
    expect(bill.x + bill.w).toBeLessThan(r.width / 2);
    expect(find(r, "Invoice no").x).toBeGreaterThan(r.width / 2 - 20);
    expect(find(r, "Dated").x).toBeGreaterThan(find(r, "Invoice no").x);
  });

  it("has the QR code in the header at the top right and the IRN last on the page, above the footer line", () => {
    expect(r.pictures.some((p) => isQr(p, r))).toBe(true);
    const irn = find(r, IRN);
    const footer = find(r, "Computer generated document");
    const content = r.runs.filter((x) => x.page === 0 && x !== irn && x !== footer && x.text.trim() !== "IRN :");
    expect(irn.y).toBeGreaterThan(Math.max(...content.map((x) => x.y)));
    expect(irn.y).toBeLessThan(footer.y);
    expect(irn.y).toBeGreaterThan(r.height - 120);
    expect(find(r, "IRN :").y).toBeLessThan(irn.y);
  });

  it("puts the logo at the top right, the seal beside the bank details and the signature in the signature box", () => {
    expect(r.pictures.some((p) => p.page === 0 && p.x > 450 && p.y < 140)).toBe(true);
    const bank = find(r, "Bank details");
    expect(r.pictures.some((p) => p.page === 0 && p.x < r.width / 2 && Math.abs(p.y - bank.y) < 40)).toBe(true);
    const signatory = find(r, "Authorised Signatory");
    expect(r.pictures.some((p) => p.page === 0 && p.x > r.width / 2 && p.y < signatory.y && p.y > signatory.y - 60)).toBe(true);
  });

  it("puts the acknowledgement number and date under the QR code, with the date as dd-mm-yyyy", () => {
    const ack = r.runs.find((x) => x.text.startsWith("ACK NO : 112010000123456"));
    expect(ack?.text).toContain("ACK DT : 20-12-2026 14:05");
  });

  it("prints every date as dd-mm-yyyy and none in another style", () => {
    const text = r.runs.map((x) => x.text).join("\n");
    expect(text).toContain("20-12-2026");
    expect(text).toContain("01-12-2026");
    expect(text).toContain("19-01-2027");
    expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    expect(text).not.toMatch(/\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}\b/);
  });

  it("has separate UOM and Qty columns and a TOTAL row, straight after the last line, with the total quantity", () => {
    const uom = find(r, "UOM");
    const qty = find(r, "Qty");
    expect(uom.x).toBeLessThan(qty.x);
    expect(Math.abs(uom.y - qty.y)).toBeLessThan(1);
    const total = find(r, "TOTAL");
    const sum = r.runs.find((x) => x.page === 0 && x.text.trim() === "14" && Math.abs(x.y - total.y) < 1);
    expect(sum).toBeDefined();
    // the total's own column: under UOM, and the quantity under Qty
    expect(Math.abs(centre(total) - centre(uom))).toBeLessThan(14);
    expect(sum!.x + sum!.w).toBeGreaterThan(qty.x);
    const lastLine = r.runs.filter((x) => x.page === 0 && x.text === "Demo test 2")[0];
    expect(total.y - lastLine.y).toBeLessThan(26); // no filler rows between
  });

  it("does not print the tax summary on the sample-matching sheet", () => {
    expect(r.runs.some((x) => /tax summary/i.test(x.text))).toBe(false);
    expect(r.runs.filter((x) => x.text.trim() === "HSN / SAC")).toHaveLength(1);
  });

  it("draws one thin rule width everywhere (the frame and every cell edge), so no line is doubled or heavier than the rest", () => {
    expect(new Set(r.ruleWidths.map((w) => Math.round(w * 100) / 100))).toEqual(new Set([RULE * 2]));
  });

  it("prints no text over other text", () => {
    expect(overlapping(r.runs).map(([a, b]) => `${a.text} / ${b.text}`)).toEqual([]);
  });
});

describe("the layout when there are no pictures, or no e-invoice", () => {
  it("prints no text over other text without a logo, a seal or a signature", async () => {
    const r = await renderInvoice(invoiceModel(doc(), undefined, { logo: null, seal: null, signature: null, qr: null }));
    expect(overlapping(r.runs)).toEqual([]);
    expect(r.pictures).toEqual([]);
  }, 60_000);

  it("prints neither the IRN nor the acknowledgement until they are typed in, and no QR picture", async () => {
    const r = await renderInvoice(invoiceModel(doc({ irn: null, ackNo: null, ackAt: null, signedQr: null }), undefined, { qr: null }));
    expect(r.runs.some((x) => x.text.includes("IRN") || x.text.includes("ACK"))).toBe(false);
    expect(r.pictures.some((p) => isQr(p, r))).toBe(false);
  }, 60_000);

  it("a proforma invoice has the same frame and title and no e-invoice block", async () => {
    const r = await renderInvoice(invoiceModel(doc({ kind: "PROFORMA", number: "PF202600001", irn: null, ackNo: null, ackAt: null, signedQr: null })));
    expect(Math.abs(centre(find(r, "PROFORMA INVOICE")) - r.width / 2)).toBeLessThan(5);
    expect(find(r, "Proforma no")).toBeDefined();
    expect(r.runs.some((x) => x.text.includes("IRN"))).toBe(false);
  }, 60_000);

  it("a credit note names the invoice it is against, with that invoice's date as dd-mm-yyyy", async () => {
    const m = { ...invoiceModel(doc({ kind: "CREDIT", number: "CN202600001" })), refInvoice: { number: "ENV/202600001", date: "2026-12-05" } };
    const r = await renderInvoice(m);
    expect(Math.abs(centre(find(r, "CREDIT NOTE")) - r.width / 2)).toBeLessThan(5);
    expect(find(r, "Against invoice")).toBeDefined();
    expect(find(r, "05-12-2026")).toBeDefined();
  }, 60_000);

  it("a debit note has the same frame, its own title and number label, and names the invoice it is against", async () => {
    const m = { ...invoiceModel(doc({ kind: "DEBIT", number: "DN202600001" })), refInvoice: { number: "ENV/202600001", date: "2026-12-05" } };
    const r = await renderInvoice(m);
    expect(Math.abs(centre(find(r, "DEBIT NOTE")) - r.width / 2)).toBeLessThan(5);
    expect(find(r, "Debit note no")).toBeDefined();
    expect(find(r, "Against invoice")).toBeDefined();
    expect(find(r, "Particulars")).toBeDefined(); // the tax invoice's table
  }, 60_000);

  it("keeps the frame and the table header on the next page when the lines run over, and the IRN last on the last page", async () => {
    const many = Array.from({ length: 34 }, (_, i) => line(i + 1));
    const r = await renderInvoice(invoiceModel(doc(), many));
    expect(r.pages).toBeGreaterThanOrEqual(2);
    const onEveryPage = (text: string) => new Set(r.runs.filter((x) => x.text.trim() === text).map((x) => x.page)).size === r.pages;
    expect(onEveryPage("Particulars")).toBe(true);
    expect(onEveryPage("TAX INVOICE")).toBe(true);
    expect(onEveryPage("Computer generated document")).toBe(true);
    const irn = find(r, IRN, r.pages - 1);
    expect(irn.y).toBeGreaterThan(r.height - 120);
    expect(overlapping(r.runs)).toEqual([]);
  }, 60_000);
});

describe("the checks themselves", () => {
  it("notice text printed over other text, and pictures that are not where they are expected", async () => {
    const { Document, Page, Text, View } = await import("@react-pdf/renderer");
    const { registerFonts } = await import("./quotation-pdf");
    registerFonts();
    const over = createElement(Document, null, createElement(Page, { size: "A4", style: { fontFamily: "Outfit", fontSize: 10 } }, createElement(Text, null, "First line of text"), createElement(View, { style: { position: "absolute", top: 3, left: 10 } }, createElement(Text, null, "Printed on top"))));
    const r = await readPdf(new Uint8Array(await renderToBuffer(over as Parameters<typeof renderToBuffer>[0])));
    expect(r.runs.map((x) => x.text)).toEqual(["First line of text", "Printed on top"]);
    expect(overlapping(r.runs)).toHaveLength(1);
    expect(r.pictures).toEqual([]);
  }, 60_000);
});

describe("the sales order layout", () => {
  let r: PdfRead;
  beforeAll(async () => {
    r = await renderOrder(orderModel());
  }, 60_000);

  it("has the title centred, the logo at the top left, and a frame round the page", () => {
    const title = find(r, "SALES ORDER");
    expect(Math.abs(centre(title) - r.width / 2)).toBeLessThan(5);
    expect(r.pictures.some((p) => p.page === 0 && p.x < 140 && p.y < 70)).toBe(true);
    expect(r.points.some((p) => Math.abs(p.x - FRAME) < 1 && Math.abs(p.y - FRAME) < 1)).toBe(true);
  });

  it("stacks Bill to and Ship to on the left, with the order's boxes on the right", () => {
    const bill = find(r, "Bill to party");
    const ship = find(r, "Ship to party");
    expect(Math.abs(bill.x - ship.x)).toBeLessThan(1);
    expect(ship.y).toBeGreaterThan(bill.y + 30);
    expect(find(r, "Sales order no").x).toBeGreaterThan(r.width / 2 - 10);
  });

  it("has Qty then UOM as separate columns, no TOTAL row (the sample has none), and dates as dd-mm-yyyy", () => {
    expect(find(r, "Qty").x).toBeLessThan(find(r, "UOM").x);
    expect(r.runs.some((x) => x.text.trim() === "TOTAL")).toBe(false);
    // the table ends at the last line: nothing but the Amount (in words) block and the totals grid follows it
    expect(r.runs.some((x) => x.text.trim() === "20")).toBe(false);
    const text = r.runs.map((x) => x.text).join("\n");
    expect(text).toContain("20-12-2026");
    expect(text).toContain("30-12-2026");
    expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
  });

  it("uses one thin rule width and prints no text over other text", () => {
    expect(new Set(r.ruleWidths.map((w) => Math.round(w * 100) / 100))).toEqual(new Set([RULE * 2]));
    expect(overlapping(r.runs)).toEqual([]);
  });
});

describe("a long word in a line's description (#68)", () => {
  const LONG = "ACDRI-PN-0000123456789-REVISION-B-SERIAL-9876543210ABCDEF";
  const REALLY_LONG = "Z".repeat(500);
  const PAGE_W = 595.28;
  /** The Particulars column of the invoice table: from the end of S.N to the start of HSN / SAC (4.5% and 33% of the page less the frame). */
  const columns = (r: PdfRead) => {
    const table = r.width - 2 * FRAME;
    return { left: FRAME + 0.045 * table, right: FRAME + 0.045 * table + 0.33 * table };
  };
  const inColumn = (r: PdfRead, page: number, rowsBetween: [number, number]) => r.runs.filter((x) => x.page === page && x.y > rowsBetween[0] && x.y < rowsBetween[1] && x.x >= columns(r).left - 1 && x.x < columns(r).right);

  it("wraps onto lines that stay inside the Particulars column, and prints every character once, in order", async () => {
    const r = await renderInvoice(invoiceModel(doc(), [line(1, { description: `J1 test calibration of part ${LONG}` }), line(2)]));
    expect(r.width).toBeCloseTo(PAGE_W, 0);
    const head = find(r, "Particulars");
    const cell = inColumn(r, 0, [head.y + 5, head.y + 60]).filter((x) => x.y < find(r, "2").y - 2);
    const { left, right } = columns(r);
    expect(cell.length).toBeGreaterThan(2);
    for (const x of cell) {
      expect(x.x).toBeGreaterThanOrEqual(left);
      expect(x.x + x.w).toBeLessThanOrEqual(right);
    }
    // The pieces, line by line, are the part number again: nothing added (no hyphen) and nothing lost.
    const printed = cell.map((x) => x.text).join("").replace(/\s+/g, "");
    expect(printed).toBe(`J1testcalibrationofpart${LONG}`);
    expect(overlapping(r.runs)).toEqual([]);
    // The other columns of the line are where they always are, not pushed or covered.
    expect(find(r, "998346").x).toBeGreaterThan(right - 40);
  }, 60_000);

  it("keeps a really long word (500 characters, what the box takes) inside its column, and the quantity, rate and amount still print", async () => {
    const r = await renderInvoice(invoiceModel(doc(), [line(1, { description: REALLY_LONG }), line(2)]));
    const { left, right } = columns(r);
    const zs = r.runs.filter((x) => x.page === 0 && /^Z+$/.test(x.text));
    expect(zs.length).toBeGreaterThan(5);
    for (const x of zs) {
      expect(x.x).toBeGreaterThanOrEqual(left);
      expect(x.x + x.w).toBeLessThanOrEqual(right);
    }
    expect(zs.map((x) => x.text).join("")).toBe(REALLY_LONG);
    expect(r.runs.filter((x) => x.text.trim() === "9,000.00")).toHaveLength(2);
    expect(overlapping(r.runs)).toEqual([]);
  }, 60_000);

  it("does the same on every copy, on a proforma, a credit note and a debit note, and on the sales order", async () => {
    const three = await renderInvoice(invoiceModel(doc(), [line(1, { description: LONG })], {}, { copies: ["Original for Recipient", "Duplicate for Transporter", "Triplicate for Supplier"] }));
    expect(three.pages).toBeGreaterThanOrEqual(3);
    for (let p = 0; p < three.pages; p++) {
      const { left, right } = columns(three);
      const pieces = three.runs.filter((x) => x.page === p && x.text.length > 3 && LONG.includes(x.text.replace(/\s+/g, "")));
      expect(pieces.length, `page ${p + 1}`).toBeGreaterThan(1);
      for (const x of pieces) expect(x.x + x.w).toBeLessThanOrEqual(right);
      expect(Math.min(...pieces.map((x) => x.x))).toBeGreaterThanOrEqual(left);
    }
    const others = {
      PROFORMA: invoiceModel(doc({ kind: "PROFORMA", number: "PF202600001", irn: null, ackNo: null, ackAt: null, signedQr: null }), [line(1, { description: LONG })]),
      CREDIT: { ...invoiceModel(doc({ kind: "CREDIT", number: "CN202600001" }), [line(1, { description: LONG })]), refInvoice: { number: "ENV/202600001", date: "2026-12-05" } },
      DEBIT: { ...invoiceModel(doc({ kind: "DEBIT", number: "DN202600001" }), [line(1, { description: LONG })]), refInvoice: { number: "ENV/202600001", date: "2026-12-05" } },
    };
    for (const [kind, model] of Object.entries(others)) {
      const r = await renderInvoice(model);
      const { right } = columns(r);
      const pieces = r.runs.filter((x) => x.text.length > 3 && LONG.includes(x.text.replace(/\s+/g, "")));
      expect(pieces.length, kind).toBeGreaterThan(1);
      for (const x of pieces) expect(x.x + x.w, kind).toBeLessThanOrEqual(right);
    }
    // The sales order's table is a little different (Particulars 30%).
    const so = await renderOrder({ ...orderModel(), lines: orderModel().lines.map((l, i) => (i === 0 ? { ...l, description: LONG } : l)) });
    const table = so.width - 2 * FRAME;
    const right = FRAME + 0.045 * table + 0.3 * table;
    const pieces = so.runs.filter((x) => x.text.length > 3 && LONG.includes(x.text.replace(/\s+/g, "")));
    expect(pieces.length).toBeGreaterThan(1);
    for (const x of pieces) expect(x.x + x.w).toBeLessThanOrEqual(right);
  }, 120_000);

  it("leaves an ordinary description alone: words wrap at spaces as before, and a long but normal part number stays in one piece", async () => {
    const r = await renderInvoice(invoiceModel(doc(), [line(1, { description: "Calibration of a digital pressure gauge, with the certificate, ABC-1234567" }), line(2)]));
    expect(r.runs.some((x) => x.text.includes("ABC-1234567"))).toBe(true);
    expect(r.runs.filter((x) => x.page === 0 && /Calibration of a digital/.test(x.text))).toHaveLength(1);
  }, 60_000);
});
