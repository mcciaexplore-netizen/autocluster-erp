/**
 * The filters of the Finance refund list (pure, plus the SQL they become), ported from the original's
 * lib/advice/refund-query.ts: branch and date filters like the Cash Receipts list. An unknown branch
 * and a malformed date are ignored rather than queried. The branches are the organisation's own.
 */
import { and, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { paRefundRequests } from "../../../db/schema-payadv";

export interface RefundFilterParams {
  branch?: string;
  dateFrom?: string;
  dateTo?: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isRealDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.trim() || undefined;

/** Reads the filters from the address bar. `branches` is the organisation's branch names. */
export function parseRefundFilterParams(searchParams: Record<string, string | string[] | undefined> | URLSearchParams, branches: readonly string[]): RefundFilterParams {
  const get = (key: string) => (searchParams instanceof URLSearchParams ? searchParams.get(key)?.trim() || undefined : first(searchParams[key]));
  const branch = get("branch");
  const dateFrom = get("dateFrom");
  const dateTo = get("dateTo");
  return {
    branch: branch && branches.includes(branch) ? branch : undefined,
    dateFrom: dateFrom && isRealDate(dateFrom) ? dateFrom : undefined,
    dateTo: dateTo && isRealDate(dateTo) ? dateTo : undefined,
  };
}

/** The WHERE of the Finance list: THIS organisation's refunds, narrowed by the filters. */
export function buildRefundWhere(orgId: string, params: RefundFilterParams): SQL {
  const conditions: SQL[] = [eq(paRefundRequests.orgId, orgId)];
  if (params.branch) conditions.push(eq(paRefundRequests.branch, params.branch));
  if (params.dateFrom) conditions.push(gte(paRefundRequests.requestDate, params.dateFrom));
  if (params.dateTo) conditions.push(lte(paRefundRequests.requestDate, params.dateTo));
  return and(...conditions)!;
}

/** Newest first, as in the original. */
export const REFUND_LIST_ORDER = desc(paRefundRequests.createdAt);

export const hasRefundFilters = (params: RefundFilterParams) => Boolean(params.branch || params.dateFrom || params.dateTo);
