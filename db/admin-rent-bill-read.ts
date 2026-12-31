/**
 * What the rent bill screens show about each bill (stage A3): the bill's invoice (draft, raised or cancelled), what it comes to, what has been received
 * (cash and tax deducted at source) and what is still owed. Reads only. Kept free of Next.js imports so tests can use it.
 */
import { desc, eq, inArray, sql } from "drizzle-orm";
import type { BillRowView } from "../lib/admin/bill-views";
import { amountsOfLines } from "../lib/admin/rent-bill";
import { toPaise } from "../lib/invoicing/calc";
import { balanceOf } from "../lib/invoicing/dues";
import type { DB, Tx } from "./client";
import { invoiceDocLines, invoiceDocs } from "./schema";
import { admAgreements, admRentBills, admSpaces, admTenants } from "./schema-admin";

type Where = ReturnType<typeof eq> | ReturnType<typeof inArray>;

/** The bills matching a condition on adm_rent_bills (the newest month first). */
export async function billRowsWhere(db: DB | Tx, where: Where): Promise<BillRowView[]> {
  const rows = await db
    .select({
      id: admRentBills.id,
      agreementId: admRentBills.agreementId,
      tenantId: admTenants.id,
      tenant: admTenants.name,
      space: admSpaces.name,
      month: admRentBills.month,
      docId: admRentBills.docId,
      number: invoiceDocs.number,
      status: invoiceDocs.status,
      grand: invoiceDocs.grandTotal,
      pending: admRentBills.electricityPending,
      notes: admRentBills.notes,
      credit: sql<string>`coalesce((select sum(n.grand_total) from invoice_docs n where n.ref_doc_id = ${invoiceDocs.id} and n.kind = 'CREDIT' and n.status = 'RAISED'), 0)`,
      debit: sql<string>`coalesce((select sum(n.grand_total) from invoice_docs n where n.ref_doc_id = ${invoiceDocs.id} and n.kind = 'DEBIT' and n.status = 'RAISED'), 0)`,
      received: sql<string>`coalesce((select sum(p.amount) from payments p where p.invoice_id = ${invoiceDocs.invoiceId}), 0)`,
      tds: sql<string>`coalesce((select sum(p.tds_amount) from payments p where p.invoice_id = ${invoiceDocs.invoiceId}), 0)`,
    })
    .from(admRentBills)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, admRentBills.docId))
    .innerJoin(admAgreements, eq(admAgreements.id, admRentBills.agreementId))
    .innerJoin(admTenants, eq(admTenants.id, admAgreements.tenantId))
    .innerJoin(admSpaces, eq(admSpaces.id, admAgreements.spaceId))
    .where(where)
    .orderBy(desc(admRentBills.month), admTenants.name);
  // The amounts come from the lines of the bill's invoice as they are now (a draft Accounts changed, or the raised invoice), not from what the bill was made with.
  const lineRows = rows.length ? await db.select({ docId: invoiceDocLines.docId, lineNo: invoiceDocLines.lineNo, description: invoiceDocLines.description, taxable: invoiceDocLines.taxable }).from(invoiceDocLines).where(inArray(invoiceDocLines.docId, rows.map((r) => r.docId))) : [];
  return rows.map((r) => {
    const amounts = amountsOfLines(lineRows.filter((l) => l.docId === r.docId).map((l) => ({ lineNo: l.lineNo, description: l.description, taxablePaise: toPaise(l.taxable) })));
    const raised = r.status === "RAISED";
    const f = { grandPaise: toPaise(r.grand), debitPaise: toPaise(r.debit), creditPaise: toPaise(r.credit), receivedPaise: toPaise(r.received), tdsPaise: toPaise(r.tds) };
    return {
      id: r.id,
      agreementId: r.agreementId,
      tenantId: r.tenantId,
      tenant: r.tenant,
      space: r.space,
      month: r.month,
      docId: r.docId,
      number: r.number ?? "",
      status: r.status,
      grandPaise: f.grandPaise,
      rentPaise: amounts.rentPaise,
      electricityPaise: amounts.electricityPaise,
      otherPaise: amounts.otherPaise,
      pending: r.pending && r.status === "DRAFT",
      warnings: r.notes ? r.notes.split("\n").filter(Boolean) : [],
      receivedPaise: raised ? f.receivedPaise + f.tdsPaise : 0,
      balancePaise: raised ? balanceOf(f) : 0,
    };
  });
}

/** The tenant's dues panel: billed (raised bills), received, owed, and paid in advance (a bill paid more than is due). */
export function tenantBillTotals(bills: readonly BillRowView[]): { billedPaise: number; receivedPaise: number; owedPaise: number; advancePaise: number } {
  const raised = bills.filter((b) => b.status === "RAISED");
  return {
    billedPaise: raised.reduce((n, b) => n + b.grandPaise, 0),
    receivedPaise: raised.reduce((n, b) => n + b.receivedPaise, 0),
    owedPaise: raised.reduce((n, b) => n + Math.max(0, b.balancePaise), 0),
    advancePaise: raised.reduce((n, b) => n + Math.max(0, -b.balancePaise), 0),
  };
}
