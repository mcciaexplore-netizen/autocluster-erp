/**
 * What the Invoicing screens read (Module 7): lists of sales orders and invoices, one document with its lines and what is billed, the
 * purchase order position (how much of a PO is invoiced, how much is left), and the accepted quotations still waiting for a sales order.
 * Plain reads: the permission checks are in lib/invoicing-docs-data.ts. Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, desc, eq, gte, ilike, inArray, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { deptsForSql } from "@/lib/invoicing/scope";
import type { DB, Tx } from "./client";
import type { Rest } from "@/lib/invoicing/order-rest";
import { billedQtyByLine } from "./invoicing-doc-writer";
import { orderRest, restOfInvoice } from "./invoicing-rest";
import { followUpsOf, type FollowUpRow } from "./invoicing-followups";
import { addableOrders, docOnAnyOrder, docOnOrder, otherOrdersOfDoc, type AddableOrder } from "./invoicing-orders";
import { defaultRecipient, issuedReportsFor, listOutbox, type OutboxRow } from "./invoicing-outbox-writer";
import { figuresOf, paymentsOf, voidsOf, type Figures } from "./invoicing-pay-writer";
import { crmCompanies, flowRequests, invoiceDocLines, invoiceDocs, projects, purchaseOrders, quotations, salesOrderLines, salesOrders, type InvoiceDoc, type InvoiceDocLine, type Payment, type SalesOrder, type SalesOrderLine } from "./schema";

export interface PoPosition {
  purchaseOrderId: string;
  poNumber: string;
  poDate: string;
  poAmount: string;
  company: string;
  /** Raised tax invoices (cancelled ones do not count), with GST. */
  invoiced: string;
  /** What is left of the PO: its amount less what is invoiced. */
  balance: string;
  orders: { id: string; number: string | null; status: string }[];
}

const escapeLike = (q: string) => q.replace(/[\\%_]/g, "\\$&");

/** PO position for every PO of a confirmed or draft order that is not cancelled; `onlyOpen` keeps those with something left to invoice. */
export async function poPositions(db: DB | Tx, opts: { purchaseOrderId?: string; onlyOpen?: boolean; limit?: number } = {}): Promise<PoPosition[]> {
  const rows = await db
    .select({
      id: purchaseOrders.id,
      poNumber: purchaseOrders.poNumber,
      poDate: purchaseOrders.poDate,
      poAmount: purchaseOrders.poAmount,
      company: crmCompanies.name,
      invoiced: sql<string>`coalesce((select sum(d.grand_total) from invoice_docs d join sales_orders s2 on s2.id = d.sales_order_id where s2.purchase_order_id = ${purchaseOrders.id} and d.kind = 'TAX' and d.status = 'RAISED'), 0)`,
    })
    .from(purchaseOrders)
    .innerJoin(salesOrders, and(eq(salesOrders.purchaseOrderId, purchaseOrders.id), ne(salesOrders.status, "CANCELLED")))
    .innerJoin(crmCompanies, eq(crmCompanies.id, salesOrders.companyId))
    .where(opts.purchaseOrderId ? eq(purchaseOrders.id, opts.purchaseOrderId) : sql`true`)
    .groupBy(purchaseOrders.id, crmCompanies.name)
    .orderBy(desc(purchaseOrders.poDate), asc(purchaseOrders.poNumber))
    .limit(opts.limit ?? 200);
  const out: PoPosition[] = [];
  for (const r of rows) {
    const balance = Number(r.poAmount) - Number(r.invoiced);
    if (opts.onlyOpen && balance <= 0.004) continue;
    const orders = await db.select({ id: salesOrders.id, number: salesOrders.number, status: salesOrders.status }).from(salesOrders).where(and(eq(salesOrders.purchaseOrderId, r.id), ne(salesOrders.status, "CANCELLED"))).orderBy(asc(salesOrders.createdAt));
    out.push({ purchaseOrderId: r.id, poNumber: r.poNumber, poDate: r.poDate, poAmount: r.poAmount, company: r.company, invoiced: Number(r.invoiced).toFixed(2), balance: balance.toFixed(2), orders });
  }
  return out;
}

export interface SalesOrderRow {
  id: string;
  number: string | null;
  status: string;
  soDate: string;
  company: string;
  deptCode: string;
  quotationNo: string;
  poNumber: string;
  grandTotal: string;
  invoiced: string;
}

/** `depts`: only these departments (a person limited to their own); null or left out: every department. */
export async function listSalesOrders(db: DB | Tx, opts: { status?: string; q?: string; limit?: number; offset?: number; depts?: string[] | null; /** The sales order date, both days included (yyyy-mm-dd). */ from?: string; to?: string } = {}): Promise<{ total: number; rows: SalesOrderRow[] }> {
  const where: SQL[] = [];
  if (opts.depts) where.push(inArray(salesOrders.deptCode, deptsForSql(opts.depts)));
  if (opts.status) where.push(eq(salesOrders.status, opts.status));
  if (opts.from) where.push(gte(salesOrders.soDate, opts.from));
  if (opts.to) where.push(lte(salesOrders.soDate, opts.to));
  const q = (opts.q ?? "").trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(or(ilike(salesOrders.number, like), ilike(crmCompanies.name, like), ilike(quotations.quoteNo, like), ilike(salesOrders.poNumber, like))!);
  }
  const cond = where.length ? and(...where) : undefined;
  const base = db.select({ n: sql<number>`count(*)::int` }).from(salesOrders).innerJoin(crmCompanies, eq(crmCompanies.id, salesOrders.companyId)).innerJoin(quotations, eq(quotations.id, salesOrders.quotationId));
  const [{ n }] = await (cond ? base.where(cond) : base);
  const rows = await db
    .select({
      id: salesOrders.id,
      number: salesOrders.number,
      status: salesOrders.status,
      soDate: salesOrders.soDate,
      company: crmCompanies.name,
      deptCode: salesOrders.deptCode,
      quotationNo: quotations.quoteNo,
      poNumber: salesOrders.poNumber,
      grandTotal: salesOrders.grandTotal,
      // The invoices that started from this order, plus its share of an invoice that started from another order of the same PO.
      invoiced: sql<string>`coalesce((select sum(d.grand_total) from invoice_docs d where d.sales_order_id = ${salesOrders.id} and d.kind = 'TAX' and d.status = 'RAISED'), 0) + coalesce((select sum(l.total) from invoice_doc_lines l join invoice_docs d on d.id = l.doc_id join sales_order_lines sl on sl.id = l.sales_order_line_id where sl.sales_order_id = ${salesOrders.id} and d.sales_order_id <> ${salesOrders.id} and d.kind = 'TAX' and d.status = 'RAISED'), 0)`,
    })
    .from(salesOrders)
    .innerJoin(crmCompanies, eq(crmCompanies.id, salesOrders.companyId))
    .innerJoin(quotations, eq(quotations.id, salesOrders.quotationId))
    .where(cond)
    .orderBy(desc(salesOrders.soDate), desc(salesOrders.createdAt))
    .limit(opts.limit ?? 50)
    .offset(opts.offset ?? 0);
  return { total: n, rows: rows.map((r) => ({ ...r, invoiced: Number(r.invoiced).toFixed(2) })) };
}

export interface SalesOrderDetail {
  so: SalesOrder;
  lines: (SalesOrderLine & { billedQty: string; leftQty: string })[];
  company: string;
  quotationNo: string;
  projectRef: string | null;
  docs: { id: string; kind: string; number: string | null; status: string; docDate: string; grandTotal: string }[];
  po: PoPosition | null;
  cancelRequest: { id: string; status: string; summary: string; link: string | null } | null;
}

export async function getSalesOrderDetail(db: DB | Tx, id: string): Promise<SalesOrderDetail | null> {
  const [so] = await db.select().from(salesOrders).where(eq(salesOrders.id, id));
  if (!so) return null;
  const [lines, [company], [quotation], docs, billed, [project], cancelRequest] = await Promise.all([
    db.select().from(salesOrderLines).where(eq(salesOrderLines.salesOrderId, id)).orderBy(asc(salesOrderLines.lineNo)),
    db.select({ n: crmCompanies.name }).from(crmCompanies).where(eq(crmCompanies.id, so.companyId)),
    db.select({ n: quotations.quoteNo }).from(quotations).where(eq(quotations.id, so.quotationId)),
    db.select({ id: invoiceDocs.id, kind: invoiceDocs.kind, number: invoiceDocs.number, status: invoiceDocs.status, docDate: invoiceDocs.docDate, grandTotal: invoiceDocs.grandTotal }).from(invoiceDocs).where(docOnOrder(id)).orderBy(asc(invoiceDocs.createdAt)),
    billedQtyByLine(db, id),
    so.projectId ? db.select({ ref: projects.ref }).from(projects).where(eq(projects.id, so.projectId)) : Promise.resolve([] as { ref: string }[]),
    so.cancelRequestId ? db.select({ id: flowRequests.id, status: flowRequests.status, summary: flowRequests.summary, link: flowRequests.link }).from(flowRequests).where(eq(flowRequests.id, so.cancelRequestId)) : Promise.resolve([]),
  ]);
  return {
    so,
    lines: lines.map((l) => {
      const b = billed.get(l.id) ?? 0;
      return { ...l, billedQty: b.toFixed(3), leftQty: Math.max(0, Number(l.qty) - b).toFixed(3) };
    }),
    company: company?.n ?? "",
    quotationNo: quotation?.n ?? "",
    projectRef: project?.ref ?? null,
    docs,
    po: so.purchaseOrderId ? ((await poPositions(db, { purchaseOrderId: so.purchaseOrderId }))[0] ?? null) : null,
    cancelRequest: cancelRequest[0] ?? null,
  };
}

export interface DocRow {
  id: string;
  kind: string;
  number: string | null;
  status: string;
  docDate: string;
  dueDate: string | null;
  company: string;
  deptCode: string;
  salesOrderNumber: string | null;
  grandTotal: string;
  hasIrn: boolean;
  unregisteredBuyer: boolean;
}

/** `depts`: only these departments (a person limited to their own); null or left out: every department. */
export async function listInvoiceDocs(db: DB | Tx, opts: { kinds?: string[]; status?: string; q?: string; limit?: number; offset?: number; depts?: string[] | null; /** The document date, both days included (yyyy-mm-dd). */ from?: string; to?: string } = {}): Promise<{ total: number; rows: DocRow[] }> {
  const where: SQL[] = [];
  if (opts.depts) where.push(inArray(invoiceDocs.deptCode, deptsForSql(opts.depts)));
  if (opts.kinds?.length) where.push(sql`${invoiceDocs.kind} in (${sql.join(opts.kinds.map((k) => sql`${k}`), sql`, `)})`);
  if (opts.status) where.push(eq(invoiceDocs.status, opts.status));
  if (opts.from) where.push(gte(invoiceDocs.docDate, opts.from));
  if (opts.to) where.push(lte(invoiceDocs.docDate, opts.to));
  const q = (opts.q ?? "").trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(or(ilike(invoiceDocs.number, like), ilike(crmCompanies.name, like), ilike(salesOrders.number, like))!);
  }
  const cond = where.length ? and(...where) : undefined;
  const base = db.select({ n: sql<number>`count(*)::int` }).from(invoiceDocs).innerJoin(crmCompanies, eq(crmCompanies.id, invoiceDocs.companyId)).leftJoin(salesOrders, eq(salesOrders.id, invoiceDocs.salesOrderId));
  const [{ n }] = await (cond ? base.where(cond) : base);
  const rows = await db
    .select({
      id: invoiceDocs.id,
      kind: invoiceDocs.kind,
      number: invoiceDocs.number,
      status: invoiceDocs.status,
      docDate: invoiceDocs.docDate,
      dueDate: invoiceDocs.dueDate,
      company: crmCompanies.name,
      deptCode: invoiceDocs.deptCode,
      salesOrderNumber: salesOrders.number,
      grandTotal: invoiceDocs.grandTotal,
      irn: invoiceDocs.irn,
      unregisteredBuyer: invoiceDocs.unregisteredBuyer,
    })
    .from(invoiceDocs)
    .innerJoin(crmCompanies, eq(crmCompanies.id, invoiceDocs.companyId))
    .leftJoin(salesOrders, eq(salesOrders.id, invoiceDocs.salesOrderId))
    .where(cond)
    .orderBy(desc(invoiceDocs.docDate), desc(invoiceDocs.createdAt))
    .limit(opts.limit ?? 50)
    .offset(opts.offset ?? 0);
  return { total: n, rows: rows.map(({ irn, ...r }) => ({ ...r, hasIrn: !!irn })) };
}

export interface InvoiceDetail {
  doc: InvoiceDoc;
  lines: InvoiceDocLine[];
  company: string;
  salesOrder: { id: string; number: string | null; poNumber: string; poDate: string | null } | null;
  replaces: { id: string; number: string | null } | null;
  /** A credit or debit note: the tax invoice it is against. */
  ref: { id: string; number: string | null; docDate: string; grandTotal: string } | null;
  replacedBy: { id: string; number: string | null; status: string } | null;
  /** The payment position of a raised tax invoice (Stage 3 fills the payments in). */
  cancelRequest: { id: string; status: string; summary: string; link: string | null } | null;
  po: PoPosition | null;
  /** A raised tax invoice: what was invoiced, adjusted by notes, received, and what is still owed. */
  figures: Figures | null;
  payments: Payment[];
  /** Payments taken out as wrong: kept for the record, never counted. */
  voids: Awaited<ReturnType<typeof voidsOf>>;
  outbox: OutboxRow[];
  /** The issued test reports of the same project, which can go with the invoice by email. */
  reports: { id: string; number: string }[];
  /** Where the email goes by default. */
  recipient: string;
  /** Credit and debit notes raised on this invoice. */
  notes: { id: string; kind: string; number: string | null; status: string; grandTotal: string }[];
  /** For each line of the sales order (and of the other orders on this invoice): how much can still be billed (raised tax invoices other than this one are taken off). */
  leftBySoLine: Record<string, string>;
  /** A draft: what is left of the money of its orders (a note: of its invoice), for the totals on the screen. Null otherwise. */
  rest: Rest | null;
  /** A tax invoice made from a proforma invoice: that proforma. */
  madeFrom: { id: string; number: string | null } | null;
  /** A proforma invoice: the tax invoice made from it (the latest one that is not cancelled). */
  turnedInto: { id: string; number: string | null; status: string } | null;
  /** The follow-up notes on a raised tax invoice, newest first. */
  followUps: FollowUpRow[];
  /** Other sales orders of the same PO whose lines are on this invoice. */
  otherOrders: { id: string; number: string | null }[];
  /** A draft: the other sales orders of the same PO that it could still take lines from. */
  addable: AddableOrder[];
}

export async function getInvoiceDetail(db: DB | Tx, id: string): Promise<InvoiceDetail | null> {
  const [doc] = await db.select().from(invoiceDocs).where(eq(invoiceDocs.id, id));
  if (!doc) return null;
  const [lines, [company], so, replaces, replacedBy, cancelRequest, notes, refDoc] = await Promise.all([
    db.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, id)).orderBy(asc(invoiceDocLines.lineNo)),
    db.select({ n: crmCompanies.name }).from(crmCompanies).where(eq(crmCompanies.id, doc.companyId)),
    doc.salesOrderId ? db.select({ id: salesOrders.id, number: salesOrders.number, poNumber: salesOrders.poNumber, poDate: salesOrders.poDate, purchaseOrderId: salesOrders.purchaseOrderId }).from(salesOrders).where(eq(salesOrders.id, doc.salesOrderId)) : Promise.resolve([]),
    doc.replacesId ? db.select({ id: invoiceDocs.id, number: invoiceDocs.number }).from(invoiceDocs).where(eq(invoiceDocs.id, doc.replacesId)) : Promise.resolve([]),
    db.select({ id: invoiceDocs.id, number: invoiceDocs.number, status: invoiceDocs.status }).from(invoiceDocs).where(and(eq(invoiceDocs.replacesId, id), ne(invoiceDocs.status, "CANCELLED"))).limit(1),
    doc.cancelRequestId ? db.select({ id: flowRequests.id, status: flowRequests.status, summary: flowRequests.summary, link: flowRequests.link }).from(flowRequests).where(eq(flowRequests.id, doc.cancelRequestId)) : Promise.resolve([]),
    db.select({ id: invoiceDocs.id, kind: invoiceDocs.kind, number: invoiceDocs.number, status: invoiceDocs.status, grandTotal: invoiceDocs.grandTotal }).from(invoiceDocs).where(eq(invoiceDocs.refDocId, id)).orderBy(asc(invoiceDocs.createdAt)),
    doc.refDocId ? db.select({ id: invoiceDocs.id, number: invoiceDocs.number, docDate: invoiceDocs.docDate, grandTotal: invoiceDocs.grandTotal }).from(invoiceDocs).where(eq(invoiceDocs.id, doc.refDocId)) : Promise.resolve([]),
  ]);
  const s = so[0];
  const leftBySoLine: Record<string, string> = {};
  const otherOrders = doc.salesOrderId ? await otherOrdersOfDoc(db, doc) : [];
  for (const oid of doc.salesOrderId ? [doc.salesOrderId, ...otherOrders.map((o) => o.id)] : []) {
    const [soLines, billed] = await Promise.all([db.select({ id: salesOrderLines.id, qty: salesOrderLines.qty }).from(salesOrderLines).where(eq(salesOrderLines.salesOrderId, oid)), billedQtyByLine(db, oid, id)]);
    for (const l of soLines) leftBySoLine[l.id] = Math.max(0, Number(l.qty) - (billed.get(l.id) ?? 0)).toFixed(3);
  }
  const [madeFrom] = doc.proformaId ? await db.select({ id: invoiceDocs.id, number: invoiceDocs.number }).from(invoiceDocs).where(eq(invoiceDocs.id, doc.proformaId)) : [];
  const [turnedInto] = doc.kind === "PROFORMA" ? await db.select({ id: invoiceDocs.id, number: invoiceDocs.number, status: invoiceDocs.status }).from(invoiceDocs).where(and(eq(invoiceDocs.proformaId, id), ne(invoiceDocs.status, "CANCELLED"))).orderBy(desc(invoiceDocs.createdAt)).limit(1) : [];
  return {
    leftBySoLine,
    rest: doc.status !== "DRAFT" ? null : doc.refDocId ? await restOfInvoice(db, doc.refDocId) : await orderRest(db, lines.map((l) => l.salesOrderLineId), id),
    madeFrom: madeFrom ?? null,
    turnedInto: turnedInto ?? null,
    followUps: doc.kind === "TAX" && doc.status === "RAISED" ? await followUpsOf(db, doc.invoiceId) : [],
    otherOrders,
    addable: doc.status === "DRAFT" && (doc.kind === "TAX" || doc.kind === "PROFORMA") ? await addableOrders(db, doc) : [],
    doc,
    lines,
    company: company?.n ?? "",
    salesOrder: s ? { id: s.id, number: s.number, poNumber: s.poNumber, poDate: s.poDate } : null,
    replaces: replaces[0] ?? null,
    ref: refDoc[0] ?? null,
    replacedBy: replacedBy[0] ?? null,
    cancelRequest: cancelRequest[0] ?? null,
    po: s?.purchaseOrderId ? ((await poPositions(db, { purchaseOrderId: s.purchaseOrderId }))[0] ?? null) : null,
    notes,
    figures: doc.kind === "TAX" && doc.status === "RAISED" ? await figuresOf(db, doc) : null,
    payments: await paymentsOf(db, doc.invoiceId),
    voids: await voidsOf(db, id),
    outbox: await listOutbox(db, { docId: id }),
    reports: doc.status === "RAISED" ? await issuedReportsFor(db, doc.projectId) : [],
    recipient: doc.status === "RAISED" ? await defaultRecipient(db, doc.companyId) : "",
  };
}

export interface ProjectInvoicingFacts {
  orders: { id: string; number: string | null; status: string; grandTotal: string }[];
  docs: { id: string; kind: string; number: string | null; status: string; grandTotal: string }[];
  confirmedOrders: number;
  taxRaised: number;
  /** Still owed on the raised tax invoices of the project, in paise. */
  owedPaise: number;
}

/** The sales orders of a project: made for the project itself or from its quotation. A cancelled one does not count. */
async function ordersOfProject(db: DB | Tx, projectId: string, quotationId: string | null) {
  return db
    .select({ id: salesOrders.id, number: salesOrders.number, status: salesOrders.status, grandTotal: salesOrders.grandTotal })
    .from(salesOrders)
    .where(and(ne(salesOrders.status, "CANCELLED"), quotationId ? or(eq(salesOrders.projectId, projectId), eq(salesOrders.quotationId, quotationId)) : eq(salesOrders.projectId, projectId)))
    .orderBy(asc(salesOrders.createdAt));
}

/**
 * The numbers of the tax invoices raised for a project (the job), oldest first, each once: the test report prints them in its Invoice No.
 * line. A proforma invoice, a credit note, a debit note, a cancelled invoice and a draft (it has no number yet) are not included. The
 * link is the project: an invoice that points at the project, or at a sales order made for the project or its quotation.
 */
export async function taxInvoiceNumbersOf(db: DB | Tx, projectId: string, quotationId: string | null): Promise<string[]> {
  const ids = (await ordersOfProject(db, projectId, quotationId)).map((o) => o.id);
  const rows = await db
    .select({ number: invoiceDocs.number })
    .from(invoiceDocs)
    .where(and(eq(invoiceDocs.kind, "TAX"), eq(invoiceDocs.status, "RAISED"), sql`${invoiceDocs.number} is not null`, ids.length ? or(eq(invoiceDocs.projectId, projectId), docOnAnyOrder(ids)) : eq(invoiceDocs.projectId, projectId)))
    .orderBy(asc(invoiceDocs.raisedAt), asc(invoiceDocs.createdAt));
  return [...new Set(rows.map((r) => r.number!).filter(Boolean))];
}

/** What Invoicing knows about a project: its sales orders (by the project or by its quotation), their invoices, and what is still owed. */
export async function projectInvoicingFacts(db: DB | Tx, projectId: string, quotationId: string | null): Promise<ProjectInvoicingFacts> {
  const orders = await ordersOfProject(db, projectId, quotationId);
  const ids = orders.map((o) => o.id);
  const docs = await db
    .select({ id: invoiceDocs.id, kind: invoiceDocs.kind, number: invoiceDocs.number, status: invoiceDocs.status, grandTotal: invoiceDocs.grandTotal, invoiceId: invoiceDocs.invoiceId })
    .from(invoiceDocs)
    .where(and(ne(invoiceDocs.status, "CANCELLED"), ids.length ? or(eq(invoiceDocs.projectId, projectId), docOnAnyOrder(ids)) : eq(invoiceDocs.projectId, projectId)))
    .orderBy(asc(invoiceDocs.createdAt));
  let owedPaise = 0;
  let taxRaised = 0;
  for (const d of docs) {
    if (d.kind !== "TAX" || d.status !== "RAISED") continue;
    taxRaised++;
    owedPaise += Math.max(0, (await figuresOf(db, { id: d.id, grandTotal: d.grandTotal, invoiceId: d.invoiceId })).balancePaise);
  }
  return { orders, docs: docs.map((d) => ({ id: d.id, kind: d.kind, number: d.number, status: d.status, grandTotal: d.grandTotal })), confirmedOrders: orders.filter((o) => o.status === "CONFIRMED").length, taxRaised, owedPaise };
}

export interface WaitingQuotation {
  id: string;
  quoteNo: string;
  company: string;
  deptCode: string;
  quoteDate: string;
  grandTotal: string;
}

/** Accepted quotations that have no sales order yet (a cancelled one does not count). */
export async function waitingQuotations(db: DB | Tx, limit = 30, depts: string[] | null = null): Promise<WaitingQuotation[]> {
  const rows = await db
    .select({ id: quotations.id, quoteNo: quotations.quoteNo, company: crmCompanies.name, deptCode: quotations.deptCode, quoteDate: quotations.quoteDate, grandTotal: quotations.grandTotal })
    .from(quotations)
    .innerJoin(crmCompanies, eq(crmCompanies.id, quotations.companyId))
    .where(
      and(
        eq(quotations.layout, "ACDRI"),
        eq(quotations.status, "ACCEPTED"),
        depts ? inArray(quotations.deptCode, deptsForSql(depts)) : sql`true`,
        sql`${quotations.deletedAt} is null`,
        sql`${quotations.cancelledAt} is null`,
        sql`not exists (select 1 from sales_orders s where s.quotation_id = ${quotations.id} and s.status <> 'CANCELLED')`,
      ),
    )
    .orderBy(desc(quotations.quoteDate), asc(quotations.quoteNo))
    .limit(limit);
  return rows.map((r) => ({ ...r, deptCode: r.deptCode ?? "" }));
}
