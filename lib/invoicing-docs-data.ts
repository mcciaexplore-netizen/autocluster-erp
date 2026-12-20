/**
 * What the Invoicing screens read (Module 7): who is signed in is checked first (and a switched-off module refuses every loader), then the
 * plain reads of db/invoicing-read.ts are shaped for the screen, with what this person may do on each record.
 */
import "server-only";
import { connection } from "next/server";
import { db } from "@/db";
import { getInvoiceSettings } from "@/db/invoicing-common";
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
import { instituteNotice, type Rounding } from "@/lib/invoicing/settings";
import { buyerGate } from "@/lib/invoicing/parties";
import { salesOrders, settings } from "@/db/schema";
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
  const [so, tax, proforma, st, [org]] = await Promise.all([
    numberNotice(db, "SALES_ORDER"),
    numberNotice(db, "TAX_INVOICE"),
    numberNotice(db, "PROFORMA"),
    getInvoiceSettings(db),
    db.select().from(settings).where(eq(settings.id, 1)),
  ]);
  const institute = instituteNotice({ orgName: org?.orgName ?? "", orgAddress: org?.orgAddress ?? "", orgGstin: org?.orgGstin ?? "", homeStateCode: org?.homeStateCode ?? "", pan: st.pan, bankAccountNo: st.bankAccountNo, bankIfsc: st.bankIfsc });
  return { salesOrder: so, taxInvoice: tax, proforma, institute };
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
  const [n, waiting, openPos, orders, invoices, draftOrders, draftInvoices] = await Promise.all([
    notices(),
    waitingQuotations(db, 20),
    poPositions(db, { onlyOpen: true, limit: 100 }),
    listSalesOrders(db, { limit: 8 }),
    listInvoiceDocs(db, { limit: 8 }),
    listSalesOrders(db, { status: "DRAFT", limit: 1 }),
    listInvoiceDocs(db, { status: "DRAFT", limit: 1 }),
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
  waiting: WaitingQuotation[];
}

export async function getSalesOrderList(sp: Params): Promise<SalesOrderListData> {
  await connection();
  const me = await need("invoicing.view");
  const status = ["DRAFT", "CONFIRMED", "CANCELLED"].includes(one(sp.status) ?? "") ? one(sp.status)! : "";
  const q = (one(sp.q) ?? "").slice(0, 80);
  const page = pageOf(sp);
  const [list, n, waiting] = await Promise.all([listSalesOrders(db, { status: status || undefined, q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }), notices(), waitingQuotations(db, 20)]);
  return { can: canOf(me), notice: n.salesOrder, total: list.total, page, pageSize: PAGE_SIZE, rows: list.rows, status, q, waiting };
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
}

export async function getInvoiceList(sp: Params): Promise<InvoiceListData> {
  await connection();
  const me = await need("invoicing.view");
  const status = ["DRAFT", "RAISED", "CANCELLED"].includes(one(sp.status) ?? "") ? one(sp.status)! : "";
  const kind = ["TAX", "PROFORMA"].includes(one(sp.kind) ?? "") ? one(sp.kind)! : "";
  const q = (one(sp.q) ?? "").slice(0, 80);
  const page = pageOf(sp);
  const [list, n] = await Promise.all([listInvoiceDocs(db, { kinds: kind ? [kind] : ["TAX", "PROFORMA"], status: status || undefined, q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }), notices()]);
  return { can: canOf(me), notice: n.taxInvoice, total: list.total, page, pageSize: PAGE_SIZE, rows: list.rows, status, kind, q };
}

// ---- One sales order, one invoice -----------------------------------------------------------------------------------------------------

export interface StateOption {
  code: string;
  name: string;
}

export interface SalesOrderPageData {
  d: SalesOrderDetail;
  can: { edit: boolean; confirm: boolean; discard: boolean; revisePo: boolean; cancel: boolean; raise: boolean };
  notice: string | null;
  gstRates: number[];
  rounding: Rounding;
  wordsOnly: boolean;
  homeStateCode: string;
  homeStateName: string;
}

export async function getSalesOrderPage(id: string): Promise<SalesOrderPageData | null> {
  await connection();
  const me = await need("invoicing.view");
  const d = await getSalesOrderDetail(db, id);
  if (!d) return null;
  const [n, st, [org]] = await Promise.all([notices(), getInvoiceSettings(db), db.select({ h: settings.homeStateCode }).from(settings).where(eq(settings.id, 1))]);
  const dept = d.so.deptCode;
  const draft = d.so.status === "DRAFT";
  const confirmed = d.so.status === "CONFIRMED";
  return {
    d,
    can: {
      edit: draft && can(me, "invoicing.so", { dept }),
      confirm: draft && can(me, "invoicing.so", { dept }),
      discard: draft && can(me, "invoicing.so", { dept }),
      revisePo: (draft || confirmed) && can(me, "invoicing.so", { dept }),
      cancel: confirmed && !d.so.cancelRequestId && can(me, "invoicing.cancel", { dept }),
      raise: confirmed && can(me, "invoicing.raise", { dept }),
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
  can: { edit: boolean; raise: boolean; discard: boolean; einvoice: boolean; cancel: boolean; replace: boolean };
  /** Plain words: why this draft cannot be raised yet (number not set up, buyer's GST, ...); null when nothing stops it. */
  raiseNotice: string | null;
  institute: string | null;
  gstRates: number[];
  rounding: Rounding;
  wordsOnly: boolean;
  showEway: boolean;
  showTransport: boolean;
  homeStateCode: string;
}

export async function getInvoicePage(id: string): Promise<InvoicePageData | null> {
  await connection();
  const me = await need("invoicing.view");
  const d = await getInvoiceDetail(db, id);
  if (!d) return null;
  const [n, st, [org]] = await Promise.all([notices(), getInvoiceSettings(db), db.select({ h: settings.homeStateCode }).from(settings).where(eq(settings.id, 1))]);
  const dept = d.doc.deptCode;
  const draft = d.doc.status === "DRAFT";
  const raised = d.doc.status === "RAISED";
  const tax = d.doc.kind === "TAX";
  let raiseNotice: string | null = null;
  if (draft) {
    raiseNotice = (tax ? n.taxInvoice : n.proforma) ?? null;
    if (!raiseNotice && tax) {
      const gate = buyerGate(d.doc.billTo);
      if (!gate.ok) raiseNotice = gate.message;
    }
  }
  return {
    d,
    can: {
      edit: draft && can(me, "invoicing.raise", { dept }),
      raise: draft && can(me, "invoicing.raise", { dept }),
      discard: draft && can(me, "invoicing.raise", { dept }),
      einvoice: raised && tax && can(me, "invoicing.einvoice"),
      cancel: raised && !d.doc.cancelRequestId && can(me, "invoicing.cancel", { dept }),
      replace: d.doc.status === "CANCELLED" && (d.doc.kind === "TAX" || d.doc.kind === "PROFORMA") && !d.replacedBy && can(me, "invoicing.raise", { dept }),
    },
    raiseNotice,
    institute: n.institute,
    gstRates: st.gstRates,
    rounding: st.rounding as Rounding,
    wordsOnly: st.wordsOnly,
    showEway: st.showEway,
    showTransport: st.showTransport,
    homeStateCode: org?.h ?? "",
  };
}
