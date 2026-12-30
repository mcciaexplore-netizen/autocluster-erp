/**
 * What a customer owes and was billed, as totals only, for the person making a quotation (never single invoices, numbers or dates). The same
 * figures as the dues list in Invoicing. Kept free of Next.js imports.
 */
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { toPaise } from "@/lib/pricing";
import type { DB, Tx } from "./client";
import { listDues } from "./invoicing-pay-writer";
import { invoiceDocs, quotations } from "./schema";

export interface CustomerTotals {
  duePaise: number;
  /** Raised tax invoices with GST, with debit notes added and credit notes taken off. */
  billedPaise: number;
  quotations: number;
}

export async function customerTotals(db: DB | Tx, companyId: string): Promise<CustomerTotals> {
  const tax = and(eq(invoiceDocs.companyId, companyId), eq(invoiceDocs.kind, "TAX"), eq(invoiceDocs.status, "RAISED"), isNotNull(invoiceDocs.invoiceId));
  const [dues, [billed], [notes], [q]] = await Promise.all([
    listDues(db, { companyId }),
    db.select({ t: sql<string>`coalesce(sum(${invoiceDocs.grandTotal}), 0)` }).from(invoiceDocs).where(tax),
    db
      .select({ t: sql<string>`coalesce(sum(case when ${invoiceDocs.kind} = 'DEBIT' then ${invoiceDocs.grandTotal} else -${invoiceDocs.grandTotal} end), 0)` })
      .from(invoiceDocs)
      .where(and(inArray(invoiceDocs.kind, ["DEBIT", "CREDIT"]), eq(invoiceDocs.status, "RAISED"), inArray(invoiceDocs.refDocId, db.select({ id: invoiceDocs.id }).from(invoiceDocs).where(tax)))),
    db.select({ n: sql<number>`count(*)::int` }).from(quotations).where(and(eq(quotations.companyId, companyId), isNull(quotations.deletedAt), isNull(quotations.cancelledAt))),
  ]);
  return { duePaise: dues.reduce((a, d) => a + d.balancePaise, 0), billedPaise: toPaise(billed.t) + toPaise(notes.t), quotations: q.n };
}
