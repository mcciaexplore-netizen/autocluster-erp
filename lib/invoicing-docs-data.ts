/**
 * What the Invoicing screens read (Module 7): who is signed in is checked first (and a switched-off module refuses every loader), then the
 * plain reads of db/invoicing-read.ts are shaped for the screen, with what this person may do on each record.
 */
import "server-only";
import { connection } from "next/server";
import { db } from "@/db";
import { getInvoiceSettings } from "@/db/invoicing-common";
import { listCredits, listDues, listTds, type DueDetail } from "@/db/invoicing-pay-writer";
import { listOutbox, type OutboxRow } from "@/db/invoicing-outbox-writer";
import { numberNotice } from "@/db/invoicing-numbers";
import {
  getInvoiceDetail,
  getSalesOrderDetail,
  listInvoiceDocs,
  listSalesOrders,
  poPositions,
  waitingQuotations,
  type DocRow,
  type InvoiceDetail,
  type PoPosition,
  type SalesOrderDetail,
  type SalesOrderRow,
  type WaitingQuotation,
} from "@/db/invoicing-read";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { need, signedInUser } from "@/lib/auth/guard";
import type { DateRange } from "@/lib/date-ranges";
import { ageing, creditsOf, readShow, showsDue, type DuesShow } from "@/lib/invoicing/dues";
import { parseQuarter, quarterOfDay, recentQuarters } from "@/lib/invoicing/tds";
import { keepByDates, listRange } from "@/lib/invoicing/list-range";
import { seesDept, viewDepts } from "@/lib/invoicing/scope";
import { instituteNotice, type Rounding } from "@/lib/invoicing/settings";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { todayInIndia } from "@/lib/tickets";
import { buyerGate } from "@/lib/invoicing/parties";
import { crmCompanies, quotations, salesOrders, settings } from "@/db/schema";
import { customerPayments, type CustomerPayments } from "@/db/invoicing-customer-read";
import { outsourcedOnProject, type OutsourcedRequest } from "@/db/purchase-outsourced-read";
import { moduleOn } from "@/lib/module-switches";
import { mayViewRequest, requestScopeOf } from "@/lib/purchase/access";
import { and, eq, ne } from "drizzle-orm";
import { stateByCode } from "@/lib/india";

export interface InvoicingCan {
  so: boolean;
  raise: boolean;
  einvoice: boolean;
  cancel: boolean;
  notes: boolean;
  payments: boolean;
  settings: boolean;
}

export const canOf = (me: CurrentUser): InvoicingCan => ({
  so: can(me, "invoicing.so"),
  raise: can(me, "invoicing.raise"),
  einvoice: can(me, "invoicing.einvoice"),
  cancel: can(me, "invoicing.cancel"),
  notes: can(me, "invoicing.notes"),
  payments: can(me, "invoicing.payments"),
  settings: can(me, "invoicing.settings"),
});

/** Notices for the top of the screens: what Accounts still has to set before a document can be numbered. */
async function notices() {
  const [so, tax, proforma, credit, debit, st, [org]] = await Promise.all([
    numberNotice(db, "SALES_ORDER"),
    numberNotice(db, "TAX_INVOICE"),
    numberNotice(db, "PROFORMA"),
    numberNotice(db, "CREDIT_NOTE"),
    numberNotice(db, "DEBIT_NOTE"),
    getInvoiceSettings(db),
    db.select().from(settings).where(eq(settings.id, 1)),
  ]);
  const institute = instituteNotice({ orgName: org?.orgName ?? "", orgAddress: org?.orgAddress ?? "", orgGstin: org?.orgGstin ?? "", homeStateCode: org?.homeStateCode ?? "", pan: st.pan, bankAccountNo: st.bankAccountNo, bankIfsc: st.bankIfsc });
  return { salesOrder: so, taxInvoice: tax, proforma, creditNote: credit, debitNote: debit, institute };
}
export type InvoicingNotices = Awaited<ReturnType<typeof notices>>;

// ---- The home page --------------------------------------------------------------------------------------------------------------------

export interface InvoicingHomeData {
  can: InvoicingCan;
  notices: InvoicingNotices;
  waiting: WaitingQuotation[];
  openPos: PoPosition[];
  orders: SalesOrderRow[];
  invoices: DocRow[];
  drafts: { orders: number; invoices: number };
}

export async function getInvoicingHome(): Promise<InvoicingHomeData> {
  await connection();
  const me = await need("invoicing.view");
  const depts = viewDepts(me);
  const [n, waiting, openPos, orders, invoices, draftOrders, draftInvoices] = await Promise.all([
    notices(),
    waitingQuotations(db, 20, depts),
    // A purchase order is the customer's, not a department's: a person limited to their own departments does not see the open balances.
    depts ? Promise.resolve([] as PoPosition[]) : poPositions(db, { onlyOpen: true, limit: 100 }),
    listSalesOrders(db, { limit: 8, depts }),
    listInvoiceDocs(db, { limit: 8, depts }),
    listSalesOrders(db, { status: "DRAFT", limit: 1, depts }),
    listInvoiceDocs(db, { status: "DRAFT", limit: 1, depts }),
  ]);
  return { can: canOf(me), notices: n, waiting, openPos: openPos.slice(0, 20), orders: orders.rows, invoices: invoices.rows, drafts: { orders: draftOrders.total, invoices: draftInvoices.total } };
}

// ---- The entry from an accepted quotation ----------------------------------------------------------------------------------------------

export interface QuotationOrderEntry {
  /** The open (not cancelled) sales order of this quotation, if there is one. */
  order: { id: string; number: string | null; status: string } | null;
  /** May open the sales order screens. */
  canSee: boolean;
  /** May make a sales order (somewhere: the action checks this quotation's department). */
  canMake: boolean;
}

/** What the accepted quotation's page shows about its sales order. null when the person has nothing to do with Invoicing (or the module is off). */
export async function getQuotationOrderEntry(quotationId: string): Promise<QuotationOrderEntry | null> {
  const me = await signedInUser();
  if (!me) return null;
  const canSee = can(me, "invoicing.view");
  const canMake = can(me, "invoicing.so");
  if (!canSee && !canMake) return null;
  const [order] = await db.select({ id: salesOrders.id, number: salesOrders.number, status: salesOrders.status }).from(salesOrders).where(and(eq(salesOrders.quotationId, quotationId), ne(salesOrders.status, "CANCELLED"))).limit(1);
  return { order: order ?? null, canSee, canMake };
}

// ---- The lists ------------------------------------------------------------------------------------------------------------------------

export const PAGE_SIZE = 25;
type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const pageOf = (sp: Params) => Math.max(1, Math.floor(Number(one(sp.page)) || 1));

export interface SalesOrderListData {
  can: InvoicingCan;
  notice: string | null;
  total: number;
  page: number;
  pageSize: number;
  rows: SalesOrderRow[];
  status: string;
  q: string;
  /** The sales order dates asked for (null: all dates). */
  range: DateRange | null;
  waiting: WaitingQuotation[];
}

export async function getSalesOrderList(sp: Params): Promise<SalesOrderListData> {
  await connection();
  const me = await need("invoicing.view");
  const status = ["DRAFT", "CONFIRMED", "CANCELLED"].includes(one(sp.status) ?? "") ? one(sp.status)! : "";
  const q = (one(sp.q) ?? "").slice(0, 80);
  const page = pageOf(sp);
  const depts = viewDepts(me);
  const range = listRange(sp, todayInIndia());
  const [list, n, waiting] = await Promise.all([listSalesOrders(db, { status: status || undefined, q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, depts, from: range?.from, to: range?.to }), notices(), waitingQuotations(db, 20, depts)]);
  return { can: canOf(me), notice: n.salesOrder, total: list.total, page, pageSize: PAGE_SIZE, rows: list.rows, status, q, range, waiting };
}

export interface InvoiceListData {
  can: InvoicingCan;
  notice: string | null;
  total: number;
  page: number;
  pageSize: number;
  rows: DocRow[];
  status: string;
  kind: string;
  q: string;
  /** The document dates asked for (null: all dates). */
  range: DateRange | null;
  /** Which documents this list is for: invoices (tax and proforma) or credit and debit notes. */
  scope: "INVOICES" | "NOTES";
}

export async function getInvoiceList(sp: Params, scope: "INVOICES" | "NOTES" = "INVOICES"): Promise<InvoiceListData> {
  await connection();
  const me = await need("invoicing.view");
  const status = ["DRAFT", "RAISED", "CANCELLED"].includes(one(sp.status) ?? "") ? one(sp.status)! : "";
  const allowed = scope === "NOTES" ? ["CREDIT", "DEBIT"] : ["TAX", "PROFORMA"];
  const kind = allowed.includes(one(sp.kind) ?? "") ? one(sp.kind)! : "";
  const q = (one(sp.q) ?? "").slice(0, 80);
  const page = pageOf(sp);
  const range = listRange(sp, todayInIndia());
  const [list, n] = await Promise.all([listInvoiceDocs(db, { kinds: kind ? [kind] : allowed, status: status || undefined, q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, depts: viewDepts(me), from: range?.from, to: range?.to }), notices()]);
  return { can: canOf(me), notice: scope === "NOTES" ? (n.creditNote ?? n.debitNote) : n.taxInvoice, total: list.total, page, pageSize: PAGE_SIZE, rows: list.rows, status, kind, q, range, scope };
}

// ---- One sales order, one invoice -----------------------------------------------------------------------------------------------------

export interface StateOption {
  code: string;
  name: string;
}

export interface SalesOrderPageData {
  d: SalesOrderDetail;
  can: { edit: boolean; confirm: boolean; discard: boolean; revisePo: boolean; cancel: boolean; raise: boolean; override: boolean };
  notice: string | null;
  gstRates: number[];
  rounding: Rounding;
  wordsOnly: boolean;
  homeStateCode: string;
  homeStateName: string;
  /** The vendor's part of the work, from Purchase: only the requests this person may see there, on the screen only, never on the PDF. */
  outsourced: OutsourcedRequest[];
}

export async function getSalesOrderPage(id: string): Promise<SalesOrderPageData | null> {
  await connection();
  const me = await need("invoicing.view");
  const d = await getSalesOrderDetail(db, id);
  // A sales order of another department is shown as "not found" to a person limited to their own departments.
  if (!d || !seesDept(viewDepts(me), d.so.deptCode)) return null;
  const [n, st, [org]] = await Promise.all([notices(), getInvoiceSettings(db), db.select({ h: settings.homeStateCode }).from(settings).where(eq(settings.id, 1))]);
  const dept = d.so.deptCode;
  const draft = d.so.status === "DRAFT";
  const confirmed = d.so.status === "CONFIRMED";
  const scope = (await moduleOn("purchase")) ? requestScopeOf(me) : null;
  const [from] = scope ? await db.select({ leadId: quotations.leadId }).from(quotations).where(eq(quotations.id, d.so.quotationId)) : [];
  const outsourced = scope ? (await outsourcedOnProject(db, { projectId: d.so.projectId, leadId: from?.leadId ?? null })).filter((r) => mayViewRequest(scope, r)) : [];
  return {
    d,
    outsourced,
    can: {
      edit: draft && can(me, "invoicing.so", { dept }),
      confirm: draft && can(me, "invoicing.so", { dept }),
      discard: draft && can(me, "invoicing.so", { dept }),
      revisePo: (draft || confirmed) && can(me, "invoicing.so", { dept }),
      cancel: confirmed && !d.so.cancelRequestId && can(me, "invoicing.cancel", { dept }),
      raise: confirmed && can(me, "invoicing.raise", { dept }),
      override: draft && can(me, "invoicing.so", { dept }) && can(me, "invoicing.override"),
    },
    notice: n.salesOrder,
    gstRates: st.gstRates,
    rounding: st.rounding as Rounding,
    wordsOnly: st.wordsOnly,
    homeStateCode: org?.h ?? "",
    homeStateName: stateByCode(org?.h)?.name ?? "",
  };
}

export interface InvoicePageData {
  d: InvoiceDetail;
  can: {
    edit: boolean;
    raise: boolean;
    discard: boolean;
    einvoice: boolean;
    /** May change the narration of this raised document (not once it has its IRN). */
    narration: boolean;
    cancel: boolean;
    replace: boolean;
    /** May turn this raised proforma invoice into a tax invoice. */
    turn: boolean;
    /** May start a credit or debit note on this (raised tax) invoice. */
    note: boolean;
    /** May record and remove payments on this (raised tax) invoice. */
    payment: boolean;
    /** May put an email for this raised document in the outbox. */
    mail: boolean;
    /** May go past the PO balance (an invoice) or the invoice amount (a credit note), with a reason. */
    override: boolean;
  };
  /** What the default text of an email for this raised document is made from (the screen adds the chosen test reports). */
  mail: { kind: string; number: string; date: string; amount: string; dueDate: string | null; attention: string; org: string } | null;
  /** Plain words: why this draft cannot be raised yet (number not set up, buyer's GST, ...); null when nothing stops it. */
  raiseNotice: string | null;
  institute: string | null;
  gstRates: number[];
  rounding: Rounding;
  wordsOnly: boolean;
  showEway: boolean;
  showTransport: boolean;
  /** Settings > Invoicing: a printable receipt is offered for every payment received. */
  receipts: boolean;
  homeStateCode: string;
  /** Today in India (yyyy-mm-dd): the default date of a payment. */
  today: string;
}

export async function getInvoicePage(id: string): Promise<InvoicePageData | null> {
  await connection();
  const me = await need("invoicing.view");
  const d = await getInvoiceDetail(db, id);
  if (!d || !seesDept(viewDepts(me), d.doc.deptCode)) return null;
  const [n, st, [org]] = await Promise.all([notices(), getInvoiceSettings(db), db.select({ h: settings.homeStateCode, name: settings.orgName }).from(settings).where(eq(settings.id, 1))]);
  const dept = d.doc.deptCode;
  const draft = d.doc.status === "DRAFT";
  const raised = d.doc.status === "RAISED";
  const tax = d.doc.kind === "TAX";
  const isNote = d.doc.kind === "CREDIT" || d.doc.kind === "DEBIT";
  // A draft invoice is the sales side's (invoicing.raise, by department); a draft note is Finance's (invoicing.notes).
  const mayDraft = isNote ? can(me, "invoicing.notes") : can(me, "invoicing.raise", { dept });
  const mayMail = can(me, "invoicing.raise") || can(me, "invoicing.payments") || can(me, "invoicing.send");
  let raiseNotice: string | null = null;
  if (draft) {
    raiseNotice = (tax ? n.taxInvoice : d.doc.kind === "CREDIT" ? n.creditNote : d.doc.kind === "DEBIT" ? n.debitNote : n.proforma) ?? null;
    if (!raiseNotice && (tax || isNote)) {
      const gate = buyerGate(d.doc.billTo);
      if (!gate.ok) raiseNotice = gate.message;
    }
  }
  return {
    // The issued test reports are offered for the email only to someone who may open test reports (lab.view) as well.
    d: can(me, "lab.view") ? d : { ...d, reports: [] },
    can: {
      edit: draft && mayDraft,
      raise: draft && mayDraft,
      discard: draft && mayDraft,
      einvoice: raised && d.doc.kind !== "PROFORMA" && can(me, "invoicing.einvoice"),
      narration: raised && !d.doc.irn && !isNote && mayDraft,
      // A raised note stays: it is put right with a note the other way, not cancelled.
      cancel: raised && !isNote && !d.doc.cancelRequestId && can(me, "invoicing.cancel", { dept }),
      replace: d.doc.status === "CANCELLED" && (d.doc.kind === "TAX" || d.doc.kind === "PROFORMA") && !d.replacedBy && can(me, "invoicing.raise", { dept }),
      turn: raised && d.doc.kind === "PROFORMA" && !d.turnedInto && can(me, "invoicing.raise", { dept }),
      note: raised && tax && can(me, "invoicing.notes"),
      payment: raised && tax && can(me, "invoicing.payments"),
      mail: raised && mayMail,
      override: draft && mayDraft && can(me, "invoicing.override"),
    },
    mail: raised
      ? {
          kind: d.doc.kind,
          number: d.doc.number ?? "",
          date: formatDate(d.doc.docDate),
          amount: formatINR(Math.round(Number(d.doc.grandTotal) * 100)),
          dueDate: d.doc.dueDate ? formatDate(d.doc.dueDate) : null,
          attention: d.doc.kindAttention,
          org: org?.name ?? "",
        }
      : null,
    raiseNotice,
    institute: n.institute,
    gstRates: st.gstRates,
    rounding: st.rounding as Rounding,
    wordsOnly: st.wordsOnly,
    showEway: st.showEway,
    showTransport: st.showTransport,
    receipts: st.paymentReceipts,
    homeStateCode: org?.h ?? "",
    today: todayInIndia(),
  };
}

// ---- What is owed ---------------------------------------------------------------------------------------------------------------------

export interface DuesPageData {
  can: InvoicingCan;
  today: string;
  company: { id: string; name: string } | null;
  ageing: ReturnType<typeof ageing>;
  rows: DueDetail[];
  /** Customers who have paid more than is due on an invoice: shown as a credit, never as a negative age column. */
  credits: ReturnType<typeof creditsOf>;
  creditRows: DueDetail[];
  remindersOn: boolean;
  /** One customer chosen: everything about their payments in one window. */
  followUp: CustomerPayments | null;
  show: DuesShow;
  /** What these customers deducted as TDS on the invoices listed. */
  tdsPaise: number;
  /** The invoice dates asked for (null: all dates). */
  range: DateRange | null;
  /** The due dates asked for (null: all due dates). */
  dueRange: DateRange | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every raised tax invoice with something owed on it, and each customer's total by age. Optional filter: one customer. */
export async function getDuesPage(sp: Params): Promise<DuesPageData> {
  await connection();
  const me = await need("invoicing.view");
  const wanted = one(sp.company);
  const companyId = wanted && UUID_RE.test(wanted) ? wanted : undefined;
  const depts = viewDepts(me);
  const [allRows, allCreditRows, st] = await Promise.all([listDues(db, { companyId }), listCredits(db, { companyId }), getInvoiceSettings(db)]);
  const today = todayInIndia();
  const range = listRange(sp, today);
  const dueRange = listRange(sp, today, "due");
  const mine = allRows.filter((r) => seesDept(depts, r.deptCode));
  const myCredits = allCreditRows.filter((r) => seesDept(depts, r.deptCode));
  // The customer's name is kept in the heading even when the dates asked for leave nothing of theirs on the screen.
  const first = mine[0] ?? myCredits[0];
  const show = readShow(one(sp.show));
  const [chosen] = companyId ? await db.select({ id: crmCompanies.id, name: crmCompanies.name }).from(crmCompanies).where(eq(crmCompanies.id, companyId)) : [];
  const followUp = chosen ? await customerPayments(db, chosen.id, depts) : null;
  const known = first ? { id: companyId!, name: first.company } : chosen && followUp?.invoices.length ? chosen : null;
  const rows = keepByDates(mine, range, dueRange).filter((r) => showsDue(show, r.dueDate, today));
  const creditRows = keepByDates(myCredits, range, dueRange);
  return { can: canOf(me), today, company: companyId ? known : null, followUp: known ? followUp : null, ageing: ageing(rows, today), rows, credits: creditsOf(creditRows), creditRows, remindersOn: st.remindersOn, show, tdsPaise: rows.reduce((a, r) => a + r.tdsPaise, 0), range, dueRange };
}

// ---- TDS receivable -------------------------------------------------------------------------------------------------------------------

/** What customers deducted in a quarter, by customer, for Accounts to match with the certificates. */
export async function getTdsPage(sp: Params) {
  await connection();
  const me = await need("invoicing.view");
  const today = todayInIndia();
  const quarter = parseQuarter(one(sp.quarter)) ?? quarterOfDay(today);
  const only = one(sp.only) === "missing" ? ("missing" as const) : ("" as const);
  const depts = viewDepts(me);
  const all = (await listTds(db, quarter.from, quarter.to)).filter((r) => seesDept(depts, r.deptCode)).map((r) => ({ ...r, number: r.number ?? "", paise: Math.round(Number(r.tds) * 100) }));
  const total = (rows: typeof all) => rows.reduce((a, r) => a + r.paise, 0);
  const without = all.filter((r) => !r.certificate);
  return { can: canOf(me), quarter, quarters: recentQuarters(today), only, rows: only === "missing" ? without : all, totalPaise: total(all), withoutPaise: total(without), withoutCount: without.length };
}
export type TdsPageData = Awaited<ReturnType<typeof getTdsPage>>;

// ---- The outbox -----------------------------------------------------------------------------------------------------------------------

export interface OutboxPageData {
  can: { act: boolean };
  status: "WAITING" | "SENT";
  rows: OutboxRow[];
  /** The days the emails were made on (null: all days). */
  range: DateRange | null;
}

export async function getOutboxPage(sp: Params): Promise<OutboxPageData> {
  await connection();
  const me = await need("invoicing.view");
  const status = one(sp.status) === "SENT" ? "SENT" : "WAITING";
  const depts = viewDepts(me);
  const range = listRange(sp, todayInIndia());
  const rows = (await listOutbox(db, { status, limit: 100, from: range?.from, to: range?.to })).filter((r) => seesDept(depts, r.deptCode));
  return { can: { act: can(me, "invoicing.raise") || can(me, "invoicing.payments") || can(me, "invoicing.send") }, status, rows, range };
}
