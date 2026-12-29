/**
 * Issue #112 (retest): the job-ticket billing details (the Excel file and the TallyPrime export both read BillingDocument). On ACDRI's sheet a line is saved BEFORE
 * the quotation's discount and the witness charge belongs to the whole quotation. The tickets and the export must follow the quotation: taxable value after
 * the discounts, GST on it, and the witness charge as its own line, never "round off". Demo numbers only.
 */
import ExcelJS from "exceljs";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addPurchaseOrder } from "@/db/po-writer";
import * as s from "@/db/schema";
import { changeQuotationStatus } from "@/db/ticket-writer";
import { paiseToRupees, sheetTotals } from "@/lib/quotes/lines";
import type { WitnessTerms } from "@/lib/quotes/witness";
import { splitTax } from "@/lib/quotes/tax";
import { toPaise } from "@/lib/pricing";
import { buildBillingDocument, exportBilling } from "@/lib/tally";
import { freshDemoData, makeQuote, testDb, ticketsOf } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const TODAY = "2026-11-19";

/** A quotation saved the way ACDRI's builder saves it (lines before the discount; totals from sheetTotals), accepted, with its tickets in Billing. */
async function acdriInBilling(o: { lines: { name: string; qty: number; ratePaise: number }[]; ticked?: number; special?: number; witness: WitnessTerms | null }) {
  const q = await makeQuote(db, "Western Drive", o.lines.map((l) => ({ name: l.name, q: { hours: 1, samples: 1 } })));
  const t = sheetTotals(o.lines.map((l) => ({ ratePaise: l.ratePaise, hours: l.qty })), o.ticked ?? 0, o.special ?? 0, 18, o.witness);
  const tax = splitTax(t.taxPaise, "CGST_SGST");
  await db
    .update(s.quotations)
    .set({
      layout: "ACDRI",
      gstPct: "18",
      subtotal: paiseToRupees(t.subtotalPaise),
      discountTotal: paiseToRupees(t.discountPaise),
      taxableValue: paiseToRupees(t.taxablePaise),
      cgst: paiseToRupees(tax.cgstPaise),
      sgst: paiseToRupees(tax.sgstPaise),
      igst: "0.00",
      taxTotal: paiseToRupees(t.taxPaise),
      roundOff: "0.00",
      grandTotal: paiseToRupees(t.totalPaise),
      witnessPct: o.witness ? String(o.witness.pct) : null,
      witnessBase: o.witness ? o.witness.base : null,
      witnessCharge: paiseToRupees(t.witnessPaise),
    })
    .where(eq(s.quotations.id, q.id));
  const items = await db.select().from(s.quotationItems).where(eq(s.quotationItems.quotationId, q.id)).orderBy(s.quotationItems.sortOrder);
  for (const [i, it] of items.entries()) {
    const l = o.lines[i];
    await db
      .update(s.quotationItems)
      .set({ billableQty: String(l.qty), hours: String(l.qty), listRate: paiseToRupees(l.ratePaise), finalRate: paiseToRupees(l.ratePaise), discountPct: "0", amount: paiseToRupees(Math.round(l.ratePaise * l.qty)) })
      .where(eq(s.quotationItems.id, it.id));
  }
  await changeQuotationStatus(db, q.id, "ACCEPTED", TODAY);
  const ts = await ticketsOf(db, q.id);
  await addPurchaseOrder(db, { ticketIds: ts.map((x) => x.id), poNumber: "PO-W1", poDate: TODAY, poAmountPaise: t.totalPaise }, TODAY);
  const [quote] = await db.select().from(s.quotations).where(eq(s.quotations.id, q.id));
  return { ts, quote, t, tax };
}

const TWO = [
  { name: "Thermal shock chamber", qty: 10, ratePaise: 100_000 },
  { name: "UTM", qty: 4, ratePaise: 150_050 },
];
const ONE = [{ name: "Thermal shock chamber", qty: 10, ratePaise: 100_000 }];
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe.skipIf(skip)("billing details follow the quotation: discounts and the witness charge (database)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
  });
  afterAll(async () => {
    await pool.end();
  });

  it("no discount, 10,000.00 + 10% witness charge: the charge is its own line, GST is 18% of each line, round off is nothing", async () => {
    const { ts, quote } = await acdriInBilling({ lines: ONE, witness: { pct: 10, base: "AFTER_DISCOUNT" } });
    expect(quote).toMatchObject({ taxableValue: "11000.00", grandTotal: "12980.00", witnessCharge: "1000.00" });
    const doc = await buildBillingDocument(db, ts.map((t) => t.id), TODAY);
    expect(doc.lines).toHaveLength(2);
    expect(doc.lines[0]).toMatchObject({ taxablePaise: 1_000_000, cgstPaise: 90_000, sgstPaise: 90_000, roundOffPaise: 0, totalPaise: 1_180_000 });
    expect(doc.lines[1]).toMatchObject({ description: "Witness charges", billableQty: 1, taxablePaise: 100_000, cgstPaise: 9_000, sgstPaise: 9_000, roundOffPaise: 0, totalPaise: 118_000 });
    expect(doc.totals).toMatchObject({ taxablePaise: 1_100_000, cgstPaise: 99_000, sgstPaise: 99_000, roundOffPaise: 0, totalPaise: 1_298_000, discountPaise: 0 });
  });

  it("a discount and no witness charge: taxable value is after the discount, GST is 18% of it, round off is nothing", async () => {
    const { ts } = await acdriInBilling({ lines: ONE, ticked: 10, witness: null });
    const doc = await buildBillingDocument(db, ts.map((t) => t.id), TODAY);
    expect(doc.lines).toHaveLength(1);
    expect(doc.lines[0]).toMatchObject({ listAmountPaise: 1_000_000, discountPaise: 100_000, taxablePaise: 900_000, cgstPaise: 81_000, sgstPaise: 81_000, roundOffPaise: 0, totalPaise: 1_062_000 });
    // the line says what the discount was and the rate after it
    expect(doc.lines[0]).toMatchObject({ discountPct: 10, finalRatePaise: 90_000 });
    expect(doc.totals).toMatchObject({ listPaise: 1_000_000, discountPaise: 100_000, taxablePaise: 900_000, roundOffPaise: 0, totalPaise: 1_062_000 });
  });

  it("two services, discounts and a witness charge: the details add up to the quotation to the paisa", async () => {
    const { ts, quote, t, tax } = await acdriInBilling({ lines: TWO, ticked: 5, special: 5, witness: { pct: 10, base: "AFTER_DISCOUNT" } });
    expect(t).toMatchObject({ discountPaise: 160_020, witnessPaise: 144_018, taxablePaise: 1_584_198, totalPaise: 1_869_354 });
    const doc = await buildBillingDocument(db, ts.map((x) => x.id), TODAY);
    expect(doc.lines.map((l) => l.description === "Witness charges")).toEqual([false, false, true]);
    // each service is taxed on its share after the 10% off: 9,000.00 and 5,401.80
    expect(doc.lines[0]).toMatchObject({ taxablePaise: 900_000, discountPaise: 100_000, cgstPaise: 81_000, totalPaise: 1_062_000 });
    expect(doc.lines[1]).toMatchObject({ taxablePaise: 540_180, discountPaise: 60_020 });
    expect(doc.totals.taxablePaise).toBe(toPaise(quote.taxableValue));
    expect(doc.totals.discountPaise).toBe(toPaise(quote.discountTotal));
    expect(doc.totals.cgstPaise).toBe(tax.cgstPaise);
    expect(doc.totals.sgstPaise).toBe(tax.sgstPaise);
    expect(doc.totals.totalPaise).toBe(toPaise(quote.grandTotal));
    expect(doc.totals.roundOffPaise).toBe(0);
    // every line is its own taxable value + its tax
    for (const l of doc.lines) expect(l.totalPaise).toBe(l.taxablePaise + l.cgstPaise + l.sgstPaise + l.igstPaise + l.roundOffPaise);
    expect(sum(doc.lines.map((l) => l.totalPaise))).toBe(t.totalPaise);
  });

  it("the tickets themselves are opened on the quotation's figures: the board and the PO check see the same total and taxable value", async () => {
    const { ts, quote, t } = await acdriInBilling({ lines: TWO, ticked: 5, special: 5, witness: { pct: 10, base: "AFTER_DISCOUNT" } });
    expect(sum(ts.map((x) => toPaise(x.taxableValue)))).toBe(toPaise(quote.taxableValue));
    expect(sum(ts.map((x) => toPaise(x.totalAmount)))).toBe(toPaise(quote.grandTotal));
    expect(sum(ts.map((x) => toPaise(x.discountAmount)))).toBe(toPaise(quote.discountTotal));
    const last = ts[ts.length - 1];
    expect(last.snapshot).toMatchObject({ roundOff: "0.00", witness: paiseToRupees(t.witnessPaise) });
    expect(ts[0].snapshot.witness).toBeUndefined();
  });

  it("a ticket opened before the fix (taxable before the discount, the difference in round off) is exported on the quotation's figures too", async () => {
    const { ts, quote } = await acdriInBilling({ lines: ONE, ticked: 10, witness: { pct: 10, base: "AFTER_DISCOUNT" } });
    // the old way: taxable 10,000.00, 16.2% GST, and the quotation's 900.00 + 1,000.00 witness left in "round off"
    await db
      .update(s.tickets)
      .set({ taxableValue: "10000.00", discountAmount: "0.00", snapshot: { ...ts[0].snapshot, roundOff: "-100.00" } })
      .where(eq(s.tickets.id, ts[0].id));
    const doc = await buildBillingDocument(db, [ts[0].id], TODAY);
    expect(doc.totals.taxablePaise).toBe(toPaise(quote.taxableValue));
    expect(doc.totals.totalPaise).toBe(toPaise(quote.grandTotal));
    expect(doc.totals.roundOffPaise).toBe(0);
    expect(doc.lines.map((l) => l.description)).toContain("Witness charges");
  });

  it("the Excel file shows the witness charge as its own row and no round off", async () => {
    const { ts } = await acdriInBilling({ lines: ONE, witness: { pct: 10, base: "AFTER_DISCOUNT" } });
    const result = await exportBilling(db, ts.map((t) => t.id), TODAY);
    expect(result.kind).toBe("file");
    if (result.kind !== "file") return;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(result.bytes.buffer as ArrayBuffer);
    const ws = wb.worksheets[0];
    const cells: string[] = [];
    ws.eachRow((r) => r.eachCell((c) => cells.push(String(c.value ?? ""))));
    expect(cells.some((c) => c.startsWith("Witness charges"))).toBe(true);
    expect(cells).not.toContain("Round off");
    const total = ws.getRow(ws.rowCount).getCell(13).value;
    expect(Number(total)).toBeCloseTo(12980, 2);
  });
});
