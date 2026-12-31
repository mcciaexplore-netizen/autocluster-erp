/**
 * Two rules for an invoice that is a rent bill (stage A3), kept here so Invoicing carries one call each:
 *  - while the electricity of the month is still missing, the bill cannot be raised;
 *  - an edit of a rent bill's lines needs a reason: the narration must change with it.
 * Any other invoice is not affected. Kept free of Next.js imports.
 */
import { asc, eq } from "drizzle-orm";
import { toPaise } from "@/lib/invoicing/calc";
import type { DocLine } from "@/lib/invoicing/docs";
import type { DB, Tx } from "./client";
import { invoiceDocLines } from "./schema";
import { admRentBills } from "./schema-admin";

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
