/**
 * Credit notes and debit notes (Module 7): a note is made against a RAISED tax invoice (ref_doc_id), starts as a copy of its lines to be
 * corrected, needs a reason (printed on it), and is raised the same way an invoice is: numbered and locked. A credit note takes money
 * off what the customer owes, a debit note adds to it (lib/invoicing/dues.ts balanceOf). A raised note is never changed or deleted;
 * a wrong one is put right with a note the other way. Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import { toRupeeString } from "@/lib/invoicing/calc";
import { buyerGate } from "@/lib/invoicing/parties";
import { OVERRIDE_HINT } from "@/lib/invoicing/po-balance";
import { creditProblem, reasonProblem } from "@/lib/invoicing/receipts";
import { withReason } from "@/lib/reason";
import { toPaise } from "@/lib/pricing";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { isRentBill } from "./admin-rent-bill-guard";
import { DOC_ENTITY, discardInvoiceDraft, headerColumns, lineRows, lockDoc, price, checkForm, type InvoiceForm } from "./invoicing-doc-writer";
import { invLog } from "./invoicing-common";
import { personName } from "./invoicing-doc-common";
import { overrideColumns, type Override } from "./invoicing-po";
import { takeDocNumber } from "./invoicing-numbers";
import { invoiceRest, restOfInvoice } from "./invoicing-rest";
import { syncStepsOfInvoice } from "./project-auto-steps";
import { UserFacingError } from "./quote-writer";
import { invoiceDocLines, invoiceDocs } from "./schema";

export type NoteKind = "CREDIT" | "DEBIT";
const WORD: Record<NoteKind, string> = { CREDIT: "credit note", DEBIT: "debit note" };
const NUMBER_KIND = { CREDIT: "CREDIT_NOTE", DEBIT: "DEBIT_NOTE" } as const;

/** What the raised notes of a tax invoice add up to (cancelled or draft ones do not count), in paise. */
export async function notesTotals(db: DB | Tx, refDocId: string): Promise<{ creditsPaise: number; debitsPaise: number }> {
  const rows = await db
    .select({ kind: invoiceDocs.kind, total: sql<string>`coalesce(sum(${invoiceDocs.grandTotal}), 0)` })
    .from(invoiceDocs)
    .where(and(eq(invoiceDocs.refDocId, refDocId), eq(invoiceDocs.status, "RAISED")))
    .groupBy(invoiceDocs.kind);
  const get = (k: string) => toPaise(rows.find((r) => r.kind === k)?.total ?? "0");
  return { creditsPaise: get("CREDIT"), debitsPaise: get("DEBIT") };
}

/** Makes a draft note against a raised tax invoice: the same parties, place of supply and lines, ready to correct. */
export async function startNoteDraft(db: DB, refDocId: string, kind: NoteKind, userId: string, today: string = todayInIndia()): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const ref = await lockDoc(tx, refDocId);
    if (ref.kind !== "TAX") throw new UserFacingError("A credit or debit note is made against a tax invoice.");
    if (ref.status !== "RAISED") throw new UserFacingError(ref.status === "CANCELLED" ? "This invoice was cancelled, so no note can be made against it." : "Raise the invoice first. A note is made against a raised invoice.");
    const lines = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, ref.id)).orderBy(asc(invoiceDocLines.lineNo));
    const form: InvoiceForm = {
      docDate: today < ref.docDate ? ref.docDate : today,
      billTo: ref.billTo,
      shipTo: ref.shipTo,
      placeOfSupplyCode: ref.placeOfSupplyCode,
      texts: { kindAttention: ref.kindAttention, notes: "" },
      buyerRefDate: null,
      internalRefDate: null,
      creditDays: 0,
      lines: lines.map((l) => ({ salesOrderLineId: null, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct })),
    };
    const c = checkForm(form, today, WORD[kind]);
    const priced = await price(tx, c, invoiceRest(ref, lines));
    const [row] = await tx
      .insert(invoiceDocs)
      .values({ ...headerColumns(c, priced), kind, status: "DRAFT", refDocId: ref.id, salesOrderId: ref.salesOrderId, quotationId: ref.quotationId, projectId: ref.projectId, companyId: ref.companyId, customerId: ref.customerId, deptCode: ref.deptCode, createdBy: userId })
      .returning({ id: invoiceDocs.id });
    await tx.insert(invoiceDocLines).values(lineRows(row.id, c.lines, priced.totals.lines));
    await invLog(tx, { type: DOC_ENTITY, id: row.id }, "created", `${await personName(tx, userId)} started a ${WORD[kind]} against tax invoice ${ref.number}.`);
    await invLog(tx, { type: DOC_ENTITY, id: ref.id }, "note started", `${await personName(tx, userId)} started a ${WORD[kind]} against this invoice.`);
    return { id: row.id };
  });
}

async function draftNote(tx: Tx, id: string) {
  const d = await lockDoc(tx, id);
  if (d.kind !== "CREDIT" && d.kind !== "DEBIT") throw new UserFacingError("This is not a credit or debit note.");
  if (d.status !== "DRAFT") throw new UserFacingError("A raised note is locked. A wrong note is put right with a note the other way.");
  return d;
}

export async function saveNoteDraft(db: DB, id: string, form: InvoiceForm, userId: string, today: string = todayInIndia()): Promise<void> {
  await db.transaction(async (tx) => {
    const d = await draftNote(tx, id);
    const c = checkForm({ ...form, creditDays: 0, buyerRefDate: null, internalRefDate: null }, today, WORD[d.kind as NoteKind]);
    const priced = await price(tx, c, d.refDocId ? await restOfInvoice(tx, d.refDocId) : null);
    await tx.update(invoiceDocs).set(headerColumns(c, priced)).where(eq(invoiceDocs.id, id));
    await tx.delete(invoiceDocLines).where(eq(invoiceDocLines.docId, id));
    await tx.insert(invoiceDocLines).values(lineRows(id, c.lines, priced.totals.lines));
    await invLog(tx, { type: DOC_ENTITY, id }, "edited", `${await personName(tx, userId)} saved the draft ${WORD[d.kind as NoteKind]}.`);
  });
}

/** Discards a draft note (a raised one stays on record). */
export async function discardNoteDraft(db: DB, id: string, userId: string): Promise<void> {
  const [d] = await db.select({ kind: invoiceDocs.kind }).from(invoiceDocs).where(eq(invoiceDocs.id, id));
  if (!d) throw new UserFacingError("This note could not be found. It may have been removed.");
  if (d.kind !== "CREDIT" && d.kind !== "DEBIT") throw new UserFacingError("This is not a credit or debit note.");
  await discardInvoiceDraft(db, id, userId);
}

/**
 * Raises a note: checks it (the reason, the buyer, the HSN/SAC codes, a credit not above what the invoice came to), numbers it and locks it.
 * A credit note above that limit is raised only by someone with invoicing.override, who says why (kept on the note and in History).
 */
export async function raiseNote(db: DB, id: string, userId: string, today: string = todayInIndia(), override: Override | null = null): Promise<{ number: string }> {
  return db.transaction(async (tx) => {
    const d = await draftNote(tx, id);
    const kind = d.kind as NoteKind;
    if (!d.refDocId) throw new UserFacingError("This note is not against an invoice.");
    const ref = await lockDoc(tx, d.refDocId);
    if (ref.status !== "RAISED") throw new UserFacingError("The invoice this note is against was cancelled, so the note cannot be raised.");
    const rows = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, id)).orderBy(asc(invoiceDocLines.lineNo));
    const form: InvoiceForm = {
      docDate: d.docDate,
      billTo: d.billTo,
      shipTo: d.shipTo,
      placeOfSupplyCode: d.placeOfSupplyCode,
      texts: { kindAttention: d.kindAttention, notes: d.notes },
      buyerRefDate: null,
      internalRefDate: null,
      creditDays: 0,
      lines: rows.map((l) => ({ salesOrderLineId: null, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct })),
    };
    const c = checkForm(form, today, WORD[kind]);
    const why = reasonProblem(c.texts.notes);
    if (why) throw new UserFacingError(why);
    if (c.docDate < ref.docDate) throw new UserFacingError(`A ${WORD[kind]} cannot be dated before its invoice (${ref.docDate}).`);
    // A note against a rent bill is raised like the bill itself: the tax follows the property's state, so no state is asked of an unregistered tenant.
    const gate = buyerGate(c.billTo, { stateNotNeeded: await isRentBill(tx, ref.id) });
    if (!gate.ok) throw new UserFacingError(gate.message);
    const missing = c.lines.findIndex((l) => !l.hsnSac);
    if (missing >= 0) throw new UserFacingError(`Line ${missing + 1}: please fill in the HSN / SAC code. A ${WORD[kind]} needs it on every line.`);
    const priced = await price(tx, c, await restOfInvoice(tx, ref.id));
    let overridden: Override | null = null;
    if (kind === "CREDIT") {
      const so = await notesTotals(tx, ref.id);
      const bad = creditProblem({ invoicePaise: toPaise(ref.grandTotal), debitsPaise: so.debitsPaise, creditsRaisedPaise: so.creditsPaise, thisPaise: priced.totals.grandPaise });
      if (bad) {
        if (!override) throw new UserFacingError(`${bad} ${OVERRIDE_HINT}`);
        overridden = override;
      }
    }
    const taken = await takeDocNumber(tx, NUMBER_KIND[kind], d.deptCode, c.docDate);
    await tx.update(invoiceDocs).set({ ...headerColumns(c, priced), number: taken.number, status: "RAISED", unregisteredBuyer: gate.unregistered, dueDate: null, raisedAt: new Date(), raisedBy: userId, ...(overridden ? overrideColumns(overridden, userId) : {}) }).where(eq(invoiceDocs.id, id));
    await tx.delete(invoiceDocLines).where(eq(invoiceDocLines.docId, id));
    await tx.insert(invoiceDocLines).values(lineRows(id, c.lines, priced.totals.lines));
    const who = await personName(tx, userId);
    await invLog(tx, { type: DOC_ENTITY, id }, "raised", `${who} raised ${WORD[kind]} ${taken.number} for ${toRupeeString(priced.totals.grandPaise)} against ${ref.number}. Reason: ${c.texts.notes}`);
    await invLog(tx, { type: DOC_ENTITY, id: ref.id }, "note raised", `${who} raised ${WORD[kind]} ${taken.number} for ${toRupeeString(priced.totals.grandPaise)} against this invoice. Reason: ${c.texts.notes}`);
    if (overridden) await invLog(tx, { type: DOC_ENTITY, id }, "past the invoice", withReason(`${who} raised credit note ${taken.number} for more than the invoice ${ref.number} came to (override).`, overridden.reason));
    await syncStepsOfInvoice(tx, ref.id);
    return { number: taken.number };
  });
}
