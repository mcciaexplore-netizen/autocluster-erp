/**
 * Everything about one customer's payments in one place, for the person following up: every raised tax invoice (paid ones too), what was received,
 * and every follow-up note, newest first. Only the departments the person may see. Read only; kept free of Next.js imports.
 */
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { toPaise } from "@/lib/pricing";
import { seesDept } from "@/lib/invoicing/scope";
import type { DB, Tx } from "./client";
import { listCredits, listDues } from "./invoicing-pay-writer";
import { followUps, invoiceDocs, payments } from "./schema";

export interface CustomerPayments {
  invoices: { docId: string; number: string; docDate: string; dueDate: string | null; grandPaise: number; /** Below nothing: the customer is in credit. */ balancePaise: number }[];
  payments: { id: string; docId: string; number: string; paidOn: string; amountPaise: number; tdsPaise: number; mode: string; reference: string | null }[];
  notes: { id: string; docId: string; number: string; method: string; note: string; promisedDate: string | null; nextFollowUpDate: string | null; createdAt: Date }[];
}

export async function customerPayments(db: DB | Tx, companyId: string, depts: Parameters<typeof seesDept>[0]): Promise<CustomerPayments> {
  const docs = (
    await db
      .select({ docId: invoiceDocs.id, invoiceId: invoiceDocs.invoiceId, number: invoiceDocs.number, docDate: invoiceDocs.docDate, dueDate: invoiceDocs.dueDate, grand: invoiceDocs.grandTotal, deptCode: invoiceDocs.deptCode })
      .from(invoiceDocs)
      .where(and(eq(invoiceDocs.companyId, companyId), eq(invoiceDocs.kind, "TAX"), eq(invoiceDocs.status, "RAISED"), isNotNull(invoiceDocs.invoiceId)))
      .orderBy(desc(invoiceDocs.docDate), desc(invoiceDocs.number))
  ).filter((d) => seesDept(depts, d.deptCode));
  if (!docs.length) return { invoices: [], payments: [], notes: [] };
  const ids = docs.map((d) => d.invoiceId!);
  const [open, credit, paid, said] = await Promise.all([
    listDues(db, { companyId }),
    listCredits(db, { companyId }),
    db.select().from(payments).where(inArray(payments.invoiceId, ids)).orderBy(desc(payments.paidOn), desc(payments.createdAt)),
    db.select().from(followUps).where(inArray(followUps.invoiceId, ids)).orderBy(desc(followUps.createdAt)),
  ]);
  const balance = new Map([...open, ...credit].map((r) => [r.docId, r.balancePaise]));
  const of = new Map(docs.map((d) => [d.invoiceId!, { docId: d.docId, number: d.number ?? "" }]));
  return {
    invoices: docs.map((d) => ({ docId: d.docId, number: d.number ?? "", docDate: d.docDate, dueDate: d.dueDate, grandPaise: toPaise(d.grand), balancePaise: balance.get(d.docId) ?? 0 })),
    payments: paid.map((p) => ({ id: p.id, ...of.get(p.invoiceId)!, paidOn: p.paidOn, amountPaise: toPaise(p.amount), tdsPaise: toPaise(p.tdsAmount), mode: p.mode, reference: p.reference })),
    notes: said.map((n) => ({ id: n.id, ...of.get(n.invoiceId)!, method: n.method, note: n.note, promisedDate: n.promisedDate, nextFollowUpDate: n.nextFollowUpDate, createdAt: n.createdAt })),
  };
}
