/**
 * Two rules for an invoice that is a rent bill (stage A3), kept here so Invoicing carries one call each:
 *  - while the electricity of the month is still missing, the bill cannot be raised;
 *  - an edit of a rent bill's lines needs a reason: the narration must change with it.
 *  - a rent bill that is still a draft takes the company's GST number as it is NOW when it is raised (a number added to the tenant after the draft was
 *    made would otherwise stay out of it);
 *  - a rent bill (and a credit or debit note against one) is raised to an unregistered buyer without the buyer's state: the tax follows the property's state
 *    (the invoice's place of supply from Settings), not the tenant's (`isRentBill`, used with buyerGate's `stateNotNeeded`).
 * Any other invoice is not affected. Kept free of Next.js imports.
 */
import { asc, eq, isNull, and } from "drizzle-orm";
import { toPaise } from "@/lib/invoicing/calc";
import type { DocLine } from "@/lib/invoicing/docs";
import { partyFromCompany } from "@/lib/invoicing/parties";
import type { InvoiceParty } from "@/lib/invoicing/types";
import type { DB, Tx } from "./client";
import { crmCompanies, invoiceDocLines, invoiceDocs } from "./schema";
import { admRentBills } from "./schema-admin";

/** True when the document is the invoice of a rent bill (a draft, raised or cancelled one). */
export async function isRentBill(db: DB | Tx, docId: string): Promise<boolean> {
  const [b] = await db.select({ id: admRentBills.id }).from(admRentBills).where(eq(admRentBills.docId, docId));
  return !!b;
}

const sameGst = (a: InvoiceParty, b: InvoiceParty) => a.gstin === b.gstin && a.gstRegistered === b.gstRegistered && a.stateCode === b.stateCode;

/**
 * The bill-to and ship-to of a rent bill draft with the GST number, the "registered" flag and the state brought up to date from the company as it is now;
 * null when the document is not a rent bill, the company is gone, or nothing differs. Only these three things are taken: the name, address and anything
 * else typed on the draft stay as they are. The ship-to follows only when it carried the same GST details as the bill-to (it was never changed by hand).
 */
export async function rentBillBuyer(db: DB | Tx, docId: string, billTo: InvoiceParty, shipTo: InvoiceParty): Promise<{ billTo: InvoiceParty; shipTo: InvoiceParty } | null> {
  const [r] = await db
    .select({ company: crmCompanies })
    .from(admRentBills)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, admRentBills.docId))
    .innerJoin(crmCompanies, and(eq(crmCompanies.id, invoiceDocs.companyId), isNull(crmCompanies.deletedAt)))
    .where(eq(admRentBills.docId, docId));
  if (!r) return null;
  const cur = partyFromCompany(r.company);
  const take = (p: InvoiceParty): InvoiceParty => ({ ...p, gstin: cur.gstin, gstRegistered: cur.gstRegistered, stateCode: cur.stateCode || p.stateCode, stateName: cur.stateCode ? cur.stateName : p.stateName });
  const nextBill = take(billTo);
  const nextShip = sameGst(shipTo, billTo) ? take(shipTo) : shipTo;
  if (sameGst(nextBill, billTo) && sameGst(nextShip, shipTo)) return null;
  return { billTo: nextBill, shipTo: nextShip };
}

/** Why this draft cannot be raised yet, in plain words; null when it can (or when it is not a rent bill). */
export async function rentBillRaiseProblem(db: DB | Tx, docId: string): Promise<string | null> {
  const [b] = await db.select({ pending: admRentBills.electricityPending, month: admRentBills.month }).from(admRentBills).where(eq(admRentBills.docId, docId));
  if (!b || !b.pending) return null;
  return "This rent bill is waiting for its electricity: the month has no usable meter reading. Admin adds the electricity to the draft once the reading is in, or leaves it out and says why. Then it can be raised.";
}

const keyOf = (l: { description: string; qty: number; unitPricePaise: number; discountPct: number; gstPct: number }) => JSON.stringify([l.description.trim(), l.qty, l.unitPricePaise, l.discountPct, l.gstPct]);

/**
 * A rent bill's lines are changed only with a reason: when a save changes a line (its words, quantity, price, discount or tax rate) or adds or takes one
 * out, the narration (notes) must be different from what it was, and not empty. The tax code of a line is not part of this: Accounts types it on the draft.
 */
export async function rentBillSaveProblem(db: DB | Tx, docId: string, lines: readonly DocLine[], notes: string, oldNotes: string): Promise<string | null> {
  const [b] = await db.select({ id: admRentBills.id }).from(admRentBills).where(eq(admRentBills.docId, docId));
  if (!b) return null;
  const stored = await db.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, docId)).orderBy(asc(invoiceDocLines.lineNo));
  const before = stored.map((r) => keyOf({ description: r.description, qty: Number(r.qty), unitPricePaise: toPaise(r.unitPrice), discountPct: Number(r.discountPct), gstPct: Number(r.gstPct) }));
  const after = lines.map((l) => keyOf({ description: l.description, qty: Number(l.qty), unitPricePaise: l.unitPricePaise, discountPct: Number(l.discountPct), gstPct: Number(l.gstPct) }));
  if (before.length === after.length && before.every((k, i) => k === after[i])) return null;
  const now = notes.trim();
  if (!now || now === oldNotes.trim()) return "You changed the lines of a rent bill. Please write the reason in the narration (notes), for example a part month or a rent that changed in the month, then save again.";
  return null;
}
