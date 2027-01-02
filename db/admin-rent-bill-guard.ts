/**
 * Two rules for an invoice that is a rent bill (stage A3), kept here so Invoicing carries one call each:
 *  - while the electricity of the month is still missing, the bill cannot be raised;
 *  - an edit of a rent bill's lines needs a reason: the narration must change with it.
 *  - a rent bill that is still a draft takes the company's GST number as it is NOW when it is raised (a number added to the tenant after the draft was
 *    made would otherwise stay out of it) - but only when the draft has NO number of its own: a number typed on the draft is never replaced by raising
 *    (Issue #165), and a draft whose number is not the company's is not raised until the two are the same (a raised invoice cannot be corrected). The
 *    explicit "Refresh" (a person asking for the draft to be brought up to date from the company) does take the company's number when the company has one;
 *    when the company has none, the number on the draft stays;
 *  - a draft is not raised when its meter units overlap a bill that is already raised (the bill before it ended at a higher reading than this one starts from,
 *    or the bill after it starts from a lower reading than this one ends on): some units would be billed twice;
 *  - a rent bill (and a credit or debit note against one) is raised to an unregistered buyer without the buyer's state: the tax follows the property's state
 *    (the invoice's place of supply from Settings), not the tenant's (`isRentBill`, used with buyerGate's `stateNotNeeded`).
 * Any other invoice is not affected. Kept free of Next.js imports.
 */
import { asc, eq, isNotNull, isNull, and, ne } from "drizzle-orm";
import { monthLabel } from "@/lib/admin/rent-bill";
import { formatDate } from "@/lib/format";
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
 * A party that already has a GST number on the draft keeps all three as they are, except when `refresh` is set (the person pressed Refresh) and the company
 * has a number: then the company's wins. Without `refresh` (raising) the company only fills what is empty. A company with no number never empties one.
 */
export async function rentBillBuyer(db: DB | Tx, docId: string, billTo: InvoiceParty, shipTo: InvoiceParty, opts: { refresh?: boolean } = {}): Promise<{ billTo: InvoiceParty; shipTo: InvoiceParty } | null> {
  const [r] = await db
    .select({ company: crmCompanies })
    .from(admRentBills)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, admRentBills.docId))
    .innerJoin(crmCompanies, and(eq(crmCompanies.id, invoiceDocs.companyId), isNull(crmCompanies.deletedAt)))
    .where(eq(admRentBills.docId, docId));
  if (!r) return null;
  const cur = partyFromCompany(r.company);
  const take = (p: InvoiceParty): InvoiceParty =>
    p.gstin.trim() && !(opts.refresh && cur.gstin.trim()) ? p : { ...p, gstin: cur.gstin, gstRegistered: cur.gstRegistered, stateCode: cur.stateCode || p.stateCode, stateName: cur.stateCode ? cur.stateName : p.stateName };
  const nextBill = take(billTo);
  const nextShip = sameGst(shipTo, billTo) ? take(shipTo) : shipTo;
  if (sameGst(nextBill, billTo) && sameGst(nextShip, shipTo)) return null;
  return { billTo: nextBill, shipTo: nextShip };
}

/** The GST number typed on the draft and the company's, when both are there and they are not the same; null otherwise. */
async function gstConflict(db: DB | Tx, docId: string): Promise<{ typed: string; company: string } | null> {
  const [r] = await db
    .select({ billTo: invoiceDocs.billTo, company: crmCompanies })
    .from(admRentBills)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, admRentBills.docId))
    .innerJoin(crmCompanies, and(eq(crmCompanies.id, invoiceDocs.companyId), isNull(crmCompanies.deletedAt)))
    .where(eq(admRentBills.docId, docId));
  if (!r) return null;
  const typed = (r.billTo.gstin ?? "").trim().toUpperCase();
  const company = partyFromCompany(r.company).gstin.trim().toUpperCase();
  return typed && company && typed !== company ? { typed, company } : null;
}

/** Why this draft cannot be raised yet, in plain words; null when it can (or when it is not a rent bill). */
export async function rentBillRaiseProblem(db: DB | Tx, docId: string): Promise<string | null> {
  const [b] = await db
    .select({ id: admRentBills.id, agreementId: admRentBills.agreementId, pending: admRentBills.electricityPending, month: admRentBills.month, from: admRentBills.meterFromReading, to: admRentBills.meterToReading })
    .from(admRentBills)
    .where(eq(admRentBills.docId, docId));
  if (!b) return null;
  if (b.pending) return "This rent bill is waiting for its electricity: the month has no usable meter reading. Admin adds the electricity to the draft once the reading is in, or leaves it out and says why. Then it can be raised.";
  const gst = await gstConflict(db, docId);
  if (gst) return `The GST number on this draft (${gst.typed}) is not the same as the company's (${gst.company}). A raised invoice cannot be corrected, so please make them the same first: press Refresh on the bill in Admin to take the company's number, or change the number on the draft (or on the tenant or the company). Then raise it.`;
  if (b.from == null || b.to == null) return null;
  // The bills of this agreement that are already raised and by the meter: this draft must not take units that one of them has.
  const others = await db
    .select({ month: admRentBills.month, from: admRentBills.meterFromReading, fromOn: admRentBills.meterFromOn, to: admRentBills.meterToReading, toOn: admRentBills.meterToOn })
    .from(admRentBills)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, admRentBills.docId))
    .where(and(eq(admRentBills.agreementId, b.agreementId), ne(admRentBills.id, b.id), eq(invoiceDocs.status, "RAISED"), isNotNull(admRentBills.meterFromReading), isNotNull(admRentBills.meterToReading)));
  const earlier = others.filter((o) => o.month < b.month).sort((x, y) => y.month.localeCompare(x.month))[0];
  if (earlier && Number(b.from) < Number(earlier.to)) {
    return `The meter units of this draft start from ${Number(b.from)}, but the raised bill of ${monthLabel(earlier.month)} already ends at ${Number(earlier.to)} (read on ${formatDate(earlier.toOn as string)}), so some units would be billed twice. Please press Refresh on the draft and look at the electricity, then raise it.`;
  }
  const later = others.filter((o) => o.month > b.month).sort((x, y) => x.month.localeCompare(y.month))[0];
  if (later && Number(b.to) > Number(later.from)) {
    return `The meter units of this draft run up to ${Number(b.to)}, but the raised bill of ${monthLabel(later.month)} already starts from ${Number(later.from)} (read on ${formatDate(later.fromOn as string)}), so some units would be billed twice. Please press Refresh on the draft: it will say what to do with the electricity.`;
  }
  return null;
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
