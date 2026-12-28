/**
 * Billing export. `exportBilling(tickets)` is the one entry point the app uses.
 * Today it produces the manual Excel file; when TallyPrime access is available,
 * add a `tallyExporter` (method "TALLY") and pick it in `currentExporter()`.
 * Plain module (no Next.js imports) so scripts and tests can use it.
 */
import { asc, eq, inArray } from "drizzle-orm";
import type { DB, Tx } from "../../db/client";
import { UserFacingError } from "../../db/quote-writer";
import { billingExports, customers, purchaseOrders, quotationItems, quotations, tickets } from "../../db/schema";
import { addEvents, splitForQuotation } from "../../db/ticket-writer";
import { toPaise } from "../pricing";
import { pctOf, type TicketValue } from "../tickets";
import { excelExporter } from "./excel";
import type { BillingDocument, BillingExporter, BillingLine, ExportResult } from "./types";

export type { BillingDocument, BillingExporter, ExportResult } from "./types";


export function currentExporter(): BillingExporter {
  return excelExporter;
}

export async function buildBillingDocument(conn: DB | Tx, ticketIds: string[], today: string): Promise<BillingDocument> {
  const ids = [...new Set(ticketIds)];
  if (!ids.length) throw new UserFacingError("Please tick at least one service.");
  const rows = await conn
    .select({ t: tickets, c: customers, po: { number: purchaseOrders.poNumber, date: purchaseOrders.poDate } })
    .from(tickets)
    .innerJoin(customers, eq(customers.id, tickets.customerId))
    .leftJoin(purchaseOrders, eq(purchaseOrders.id, tickets.poId))
    .where(inArray(tickets.id, ids))
    .orderBy(asc(tickets.seq));
  if (rows.length !== ids.length) throw new UserFacingError("Some of these tickets could not be found. Please refresh the page.");
  const c = rows[0].c;
  if (rows.some((r) => r.c.id !== c.id)) throw new UserFacingError("One invoice can only cover services of the same customer.");
  const notReady = rows.filter((r) => r.t.stage !== "BILLING");
  if (notReady.length) throw new UserFacingError(`${notReady.map((r) => r.t.ticketNo).join(", ")} ${notReady.length === 1 ? "is" : "are"} not in Billing any more. Please refresh the page.`);

  // Issue #112: the figures come from the quotation as it stands, not from what the ticket stored when it was opened. A ticket opened before the fix
  // stored its line BEFORE the quotation's discount and let the difference (and the witness charge) fall into "round off"; worked out again here, every
  // ticket, old or new, is billed on the quotation's taxable value, with the GST on it and the witness charge as its own line.
  const fresh = await valuesFromQuotations(conn, [...new Set(rows.map((r) => r.t.quotationId))]);
  const lines: BillingLine[] = rows.flatMap(({ t }) => {
    const base: BillingLine = {
      ticketNo: t.ticketNo,
      quoteNo: t.snapshot.quoteNo,
      deptCode: t.snapshot.deptCode,
      description: t.snapshot.description,
      quantityText: t.snapshot.quantityText,
      billableQty: Number(t.snapshot.billableQty),
      unitLabel: t.snapshot.unitLabel,
      listRatePaise: toPaise(t.snapshot.listRate),
      finalRatePaise: toPaise(t.snapshot.finalRate),
      discountPct: Number(t.snapshot.discountPct),
      listAmountPaise: toPaise(t.listAmount),
      discountPaise: toPaise(t.discountAmount),
      taxablePaise: toPaise(t.taxableValue),
      cgstPaise: toPaise(t.cgst),
      sgstPaise: toPaise(t.sgst),
      igstPaise: toPaise(t.igst),
      roundOffPaise: toPaise(t.snapshot.roundOff ?? "0"),
      totalPaise: toPaise(t.totalAmount),
    };
    const v = t.quotationItemId ? fresh.get(t.quotationItemId) : undefined;
    return v ? billingLinesFor(base, v, t.snapshot.intraState, Number(t.snapshot.gstPct)) : [base];
  });
  const sum = (k: keyof BillingLine) => lines.reduce((s, l) => s + (l[k] as number), 0);
  const uniq = <T,>(xs: T[]) => [...new Set(xs)];
  const pos = new Map<string, { number: string; date: string }>();
  for (const r of rows) if (r.po?.number) pos.set(r.po.number, { number: r.po.number, date: r.po.date! });

  return {
    customer: {
      companyName: c.companyName,
      gstin: c.gstRegistered ? c.gstin : null,
      address: [c.addressLine1, c.addressLine2, `${c.city} - ${c.pincode}`].filter(Boolean).join(", "),
      state: c.state,
      stateCode: c.stateCode,
      pocName: c.pocName,
      pocEmail: c.pocEmail,
      pocPhone: c.pocPhone,
    },
    pos: [...pos.values()],
    quoteNos: uniq(rows.map((r) => r.t.snapshot.quoteNo)),
    ticketNos: rows.map((r) => r.t.ticketNo),
    ticketIds: rows.map((r) => r.t.id),
    intraState: rows[0].t.snapshot.intraState,
    gstPct: Number(rows[0].t.snapshot.gstPct),
    lines,
    totals: {
      listPaise: sum("listAmountPaise"),
      discountPaise: sum("discountPaise"),
      taxablePaise: sum("taxablePaise"),
      cgstPaise: sum("cgstPaise"),
      sgstPaise: sum("sgstPaise"),
      igstPaise: sum("igstPaise"),
      roundOffPaise: sum("roundOffPaise"),
      totalPaise: sum("totalPaise"),
    },
    preparedOn: today,
  };
}

/** What each quotation item's ticket is worth now, by item id (lib/tickets.ts splitQuotation). A quotation or item that is gone is simply not in the map. */
async function valuesFromQuotations(conn: DB | Tx, quotationIds: string[]): Promise<Map<number, TicketValue>> {
  const out = new Map<number, TicketValue>();
  if (!quotationIds.length) return out;
  const qs = await conn.select().from(quotations).where(inArray(quotations.id, quotationIds));
  const items = await conn.select().from(quotationItems).where(inArray(quotationItems.quotationId, quotationIds)).orderBy(asc(quotationItems.sortOrder));
  for (const q of qs) {
    const mine = items.filter((i) => i.quotationId === q.id);
    const values = splitForQuotation(q, mine);
    mine.forEach((it, i) => out.set(it.id, values[i]));
  }
  return out;
}

/**
 * One ticket as one or two lines. The last ticket of a quotation that has a witness charge is shown as the service and, right after it, a line
 * "Witness charges" (its own taxable value and GST), so the charge is never lost into round off.
 */
export function billingLinesFor(base: BillingLine, v: TicketValue, intraState: boolean, gstPct: number): BillingLine[] {
  const w = v.witnessPaise ?? 0;
  const half = gstPct / 2;
  const wCgst = intraState && w ? pctOf(w, half) : 0;
  const wSgst = intraState && w ? pctOf(w, half) : 0;
  const wIgst = !intraState && w ? pctOf(w, gstPct) : 0;
  // A discount that sits on the whole quotation shows on the line as a percentage and a rate after discount (a line that has its own discount keeps what it says).
  const showsDiscount = v.discountPaise > 0 && base.discountPct === 0 && v.listPaise - w > 0;
  const service: BillingLine = {
    ...base,
    discountPct: showsDiscount ? Math.round(((v.discountPaise * 100) / (v.listPaise - w)) * 100) / 100 : base.discountPct,
    finalRatePaise: showsDiscount && base.billableQty > 0 ? Math.round((v.taxablePaise - w) / base.billableQty) : base.finalRatePaise,
    listAmountPaise: v.listPaise - w,
    discountPaise: v.discountPaise,
    taxablePaise: v.taxablePaise - w,
    cgstPaise: v.cgstPaise - wCgst,
    sgstPaise: v.sgstPaise - wSgst,
    igstPaise: v.igstPaise - wIgst,
    roundOffPaise: v.roundOffPaise,
    totalPaise: v.totalPaise - (w + wCgst + wSgst + wIgst),
  };
  if (!w) return [service];
  const witness: BillingLine = {
    ticketNo: base.ticketNo,
    quoteNo: base.quoteNo,
    deptCode: base.deptCode,
    description: "Witness charges",
    quantityText: "1",
    billableQty: 1,
    unitLabel: "Nos",
    listRatePaise: w,
    finalRatePaise: w,
    discountPct: 0,
    listAmountPaise: w,
    discountPaise: 0,
    taxablePaise: w,
    cgstPaise: wCgst,
    sgstPaise: wSgst,
    igstPaise: wIgst,
    roundOffPaise: 0,
    totalPaise: w + wCgst + wSgst + wIgst,
  };
  return [service, witness];
}

/** Builds the billing details, runs the current exporter and logs it on every ticket. */
export async function exportBilling(db: DB, ticketIds: string[], today: string): Promise<ExportResult> {
  const doc = await buildBillingDocument(db, ticketIds, today);
  const exporter = currentExporter();
  const result = await exporter.exportBilling(doc);
  await db.transaction(async (tx) => {
    await tx.insert(billingExports).values({ ticketIds: doc.ticketIds, method: exporter.method, status: "DONE" });
    const others = doc.ticketNos.length > 1 ? ` (together with ${doc.ticketNos.length - 1} more)` : "";
    await addEvents(
      tx,
      doc.ticketIds,
      "BILLING_EXPORTED",
      exporter.method === "EXCEL_MANUAL" ? `Billing details downloaded (Excel)${others}` : `Sent to TallyPrime${others}`,
      { method: exporter.method, ticketNos: doc.ticketNos },
    );
  });
  return result;
}
