/**
 * The Finance dashboard's list: filters, tabs and sorting (port of the original lib/admin/filters.ts for pa_requests).
 * The table, its tab counts and the Excel export all start from the same scope (requestScopeWhere) and the same filter
 * boxes (buildFinanceFilters). As in the original, the export takes the filter boxes and the sort only: the tab and the
 * "default payment mode" are layers of the table that the original's export route never applied (app/api/admin/export/route.ts).
 *
 * No database access in this file: it only builds SQL conditions and reads the address-bar parameters.
 */
import { and, asc, desc, eq, gte, ilike, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { paRequests } from "@/db/schema-payadv";
import type { PaContext } from "@/lib/payadv/context";
import { requestScopeWhere } from "@/lib/payadv/access/request-scope";
import { STAGE_FOR_TAB, approvalLevelOfTab, approvalTab, parseStageTab, stageCondition, type FixedStageTab, type StageTab } from "@/lib/payadv/pipeline";
import { paymentModeSchema } from "@/lib/payadv/validation/common";
import { statusSchema } from "@/lib/payadv/validation/finance-actions";

export type FinanceFilterParams = {
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  payee?: string;
  department?: string;
  paymentMode?: string;
  q?: string;
};

export type SearchParamsRecord = Record<string, string | string[] | undefined>;

export const FINANCE_LIST_PAGE_SIZE = 25;

/** The default tab when the address names none (the original opened on Waiting on Authority). */
export const DEFAULT_FINANCE_TAB: StageTab = "waiting_authority";

/** Next.js pages receive searchParams as a plain object; the export route receives URLSearchParams. This adapts the first. */
export function searchParamsRecordToURLSearchParams(record: SearchParamsRecord): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined) continue;
    params.set(key, Array.isArray(value) ? (value[0] ?? "") : value);
  }
  return params;
}

/** The default payment-mode scope for a person who only pays one kind: NEFT-only payers open on NEFT, Cash-only payers on Cash; anyone else sees everything. A default, never a wall. */
export function defaultPaymentModeForPerms(perms: ReadonlySet<string>): "NEFT" | "CASH" | undefined {
  const neft = perms.has("finance.pay_neft");
  const cash = perms.has("finance.pay_cash");
  if (neft && !cash) return "NEFT";
  if (cash && !neft) return "CASH";
  return undefined;
}

/** What the address bar asked for, read the same way by the page and the export. */
export interface ParsedFinanceQuery {
  tab: StageTab;
  filters: FinanceFilterParams;
  sort: string | undefined;
  dir: string | undefined;
  page: number;
  /** "Needs payable calculation" filter, only meaningful on the Verified tab. */
  needsPayable: boolean;
}

/**
 * Reads the address-bar parameters. `defaultMode` is applied only when the address never mentioned paymentMode at all
 * (a fresh landing): an explicit "All" submits paymentMode="" and is left alone.
 */
export function parseFinanceQuery(raw: URLSearchParams | SearchParamsRecord, defaultMode?: "NEFT" | "CASH"): ParsedFinanceQuery {
  const sp = raw instanceof URLSearchParams ? raw : searchParamsRecordToURLSearchParams(raw);
  const get = (k: string) => sp.get(k) ?? undefined;
  const filters: FinanceFilterParams = {
    status: get("status"),
    dateFrom: get("dateFrom"),
    dateTo: get("dateTo"),
    payee: get("payee"),
    department: get("department"),
    paymentMode: get("paymentMode"),
    q: get("q"),
  };
  if (!sp.has("paymentMode") && defaultMode) filters.paymentMode = defaultMode;
  const tab = parseStageTab(get("tab")) ?? DEFAULT_FINANCE_TAB;
  const page = Math.max(1, Math.floor(Number(get("page"))) || 1);
  return { tab, filters, sort: get("sort"), dir: get("dir"), page, needsPayable: tab === "verified_ready_payment" && get("needsPayable") === "1" };
}

/** The filter boxes (everything except the tab). Port of buildAdviceWhere. */
export function buildFinanceFilters(params: FinanceFilterParams): SQL | undefined {
  const conditions: SQL[] = [];
  const status = statusSchema.safeParse(params.status);
  if (status.success) conditions.push(eq(paRequests.status, status.data));
  if (params.dateFrom) conditions.push(gte(paRequests.formDate, params.dateFrom));
  if (params.dateTo) conditions.push(lte(paRequests.formDate, params.dateTo));
  if (params.payee) conditions.push(ilike(paRequests.payeeName, `%${params.payee}%`));
  if (params.department) conditions.push(ilike(paRequests.submittedByDepartment, `%${params.department}%`));
  const paymentMode = paymentModeSchema.safeParse(params.paymentMode);
  if (paymentMode.success) conditions.push(eq(paRequests.paymentMode, paymentMode.data));
  if (params.q) {
    const term = `%${params.q}%`;
    // Matches serial/bill number plus the submitter (name or email), not the payee, which has its own filter above
    // (as the original's buildAdviceWhere; the term is used as typed, bound as a parameter).
    const searchOr = or(
      ilike(paRequests.serialNo, term),
      ilike(paRequests.billNo, term),
      ilike(paRequests.submittedByName, term),
      ilike(paRequests.submittedByEmail, term),
    );
    if (searchOr) conditions.push(searchOr);
  }
  return conditions.length ? and(...conditions) : undefined;
}

/** SQL twin of payableIsSet: Verified items with no saved payable calculation (NEFT) or no "Bill passed for" (Cash). */
export function needsPayableCondition(): SQL {
  return or(
    and(eq(paRequests.paymentMode, "NEFT"), isNull(paRequests.payableAmount)),
    and(eq(paRequests.paymentMode, "CASH"), isNull(paRequests.billPassedFor)),
  )!;
}

/**
 * The condition of the TABLE: this organisation's requests the person may see (requestScopeWhere), the filters, the tab
 * and (Verified tab) "needs payable calculation". Tab counts use `withTab: false` and add their own tab condition.
 */
export function buildFinanceListWhere(ctx: PaContext, q: Pick<ParsedFinanceQuery, "tab" | "filters" | "needsPayable">, opts: { withTab?: boolean } = {}): SQL {
  const withTab = opts.withTab ?? true;
  return and(
    requestScopeWhere(ctx),
    buildFinanceFilters(q.filters),
    withTab ? stageCondition(q.tab) : undefined,
    withTab && q.needsPayable ? needsPayableCondition() : undefined,
  )!;
}

export const SORTABLE_COLUMNS = {
  serialNo: paRequests.serialNo,
  formDate: paRequests.formDate,
  payeeName: paRequests.payeeName,
  amount: paRequests.amount,
  paymentMode: paRequests.paymentMode,
  submittedByName: paRequests.submittedByName,
  submittedByDepartment: paRequests.submittedByDepartment,
  status: paRequests.status,
} as const;
export type SortColumn = keyof typeof SORTABLE_COLUMNS;
export const isSortColumn = (v: string | null | undefined): v is SortColumn => !!v && Object.prototype.hasOwnProperty.call(SORTABLE_COLUMNS, v);

/** The extra sort of the dashboard: the request that has waited longest in its current stage first. Done in the loader, not in SQL. */
export const STAGE_AGE_SORT = "stageAge";

/**
 * ORDER BY of the table (port of buildAdminListOrderBy): the two payment series stay apart (NEFT, then Cash), then the
 * chosen column, then newest first. Sent Back and Rejected default to the oldest first, as the original did; an explicit
 * column and direction always wins.
 */
export function buildFinanceOrderBy(tab: StageTab, sort?: string, dir?: string) {
  const typeGroup = sql<number>`case when ${paRequests.paymentMode} = 'CASH' then 2 else 1 end`;
  const displayedReference = sql<string>`case when ${paRequests.paymentMode} = 'CASH' then coalesce(${paRequests.cashVoucherNo}, ${paRequests.serialNo}) else ${paRequests.serialNo} end`;
  const direction = dir === "asc" ? asc : desc;
  const withinGroup =
    sort === "serialNo"
      ? direction(displayedReference)
      : (tab === "sent_back" || tab === "rejected") && !isSortColumn(sort)
        ? asc(tab === "rejected" ? paRequests.rejectedAt : paRequests.sentBackAt)
        : direction(isSortColumn(sort) ? SORTABLE_COLUMNS[sort] : paRequests.createdAt);
  return [asc(typeGroup), withinGroup, desc(paRequests.createdAt)] as const;
}

/**
 * The condition of the Excel export (port of app/api/admin/export/route.ts): this organisation's requests the person may see,
 * narrowed by the filter boxes only. The tab, "needs payable calculation" and the default payment mode are not applied.
 */
export function buildFinanceExportWhere(ctx: PaContext, filters: FinanceFilterParams): SQL {
  return and(requestScopeWhere(ctx), buildFinanceFilters(filters))!;
}

/** The order of the Excel export (the original's buildOrderBy): the chosen column, otherwise newest first. */
export function buildFinanceExportOrderBy(sort?: string, dir?: string) {
  const column = isSortColumn(sort) ? SORTABLE_COLUMNS[sort] : paRequests.createdAt;
  return dir === "asc" ? asc(column) : desc(column);
}

// ---------------------------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------------------------

/** The headings of the original's tab bar (the Cash tab said "(Cash)"). */
export const FINANCE_TAB_LABELS: Record<Exclude<FixedStageTab, "all">, string> = {
  waiting_authority: "Waiting on Authority",
  awaiting_finance: "Awaiting Finance Review",
  received_in_process: "Received & In Process",
  verified_ready_payment: "Verified - Ready for Payment",
  partial_payment_done: "Partial Payment Done",
  fully_payment_settled: "Fully Payment Settled",
  payment_done: "Payment Done (Cash)",
  sent_back: "Sent Back",
  rejected: "Rejected",
};

export function financeTabLabel(tab: StageTab): string {
  if (tab === "all") return "All";
  const level = approvalLevelOfTab(tab);
  if (level) return `Waiting on level ${level}`;
  return FINANCE_TAB_LABELS[tab as Exclude<FixedStageTab, "all">];
}

/** Every tab of the bar in order, with one "Waiting on level N" tab per approval level any request in flight has. */
export function financeTabs(levelsInFlight: number): StageTab[] {
  const levels = Array.from({ length: Math.max(0, levelsInFlight) }, (_, i) => approvalTab(i + 1));
  return ["waiting_authority", ...levels, "awaiting_finance", "received_in_process", "verified_ready_payment", "partial_payment_done", "fully_payment_settled", "payment_done", "sent_back", "rejected", "all"];
}

/** The stage a tab stands for (for its colour); undefined for "All". */
export function standardStageOfTab(tab: StageTab) {
  return tab === "all" || approvalLevelOfTab(tab) ? undefined : STAGE_FOR_TAB[tab as Exclude<FixedStageTab, "all">];
}
