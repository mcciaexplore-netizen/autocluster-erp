import "server-only";
import type { ApprovalsUser } from "../host-adapter";
import type { SortKey } from "../list-params";
import type { AprRequestStatus, AprRequestType } from "../types";
import type { WatchRule } from "../watching";
import type { HrMonthRow, HrReportRow, TurnaroundRow } from "../reports";
import type { DecisionRow, ListFilter, RequestRow } from "../request-queries";
import { and, asc, desc, eq, gte, ilike, inArray, lt, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { BRANCH_KEY } from "../expense-branch";
import { typesOfForm } from "../watching";
import {
  aprBranches, aprCategories, aprExpenditureDetails, aprHrCategories, aprHrDetails, aprRequestSteps, aprRequests, db,
} from "./db";

/**
 * Store: the request lists, counts, review/queue places, report summaries and the administrator's overview. These are the reads of
 * lib/approvals/request-queries.ts, reports.ts and admin-overview.ts (the single request's detail is in ./request-detail.ts).
 * Each function runs the original App Hub query quoted in its `@original` block against the apr_* tables (./db).
 *
 * WHO MAY SEE WHICH REQUEST is a business rule the original encodes in SQL (`visibility`, `watchedByRules`, `conditions`). Every function
 * below that selects requests is given the whole rule as parameters ({@link RequestVisibility}: the person, their watching rules and whether
 * they oversee everything; {@link ListConditions}: that plus the filter with its dates and search pattern worked out), so the database
 * implementation realises it exactly (visibilitySql / conditionsSql below). The pure TypeScript parts (what `sees.all` means, the Indian-time dates, the LIKE escaping, the
 * paging maths, the shaping of rows into view objects) stay in the service modules.
 *
 * The `@original` quotes are the App Hub's Drizzle code verbatim; `*\/` inside a quote stands for the
 * end of a block comment of the original, which cannot be written inside a comment.
 */

/* ------------------------------------------------------------------ the rules, as parameters */

/**
 * Who is asking and what decides which requests they may see: the person (`user.id` raised-it / is-an-approver tests, `user.place` for the
 * historical tickets), their watching rules (`rules`, from watchRules) and `seesAll` (`sees.all(user)`: a viewer, an Approvals admin or the DG
 * oversees every request, so only drafts are left out). The store implements the SQL below from these three.
 *
 * @original request-queries.ts sees / watchedByRules / visibility
 * ```ts
 * /** Who may see every request: viewers, Approvals admins and the DG. (An admin can also change masters, but never decides.) *\/
 * const sees = {
 *   all: (u: ApprovalsUser) => hasAnyRole(u, ["viewer", "approvals_admin", "dg"]),
 * };
 *
 * /**
 *  * The requests a person's watching rules match: an HR or Budget rule all of its type; an Expenditure rule both expense types, of one expense
 *  * category or (no category) of all; a rule by user every request that person submitted, of any type. One OR, so a request matched by
 *  * several rules appears once. Nothing when they have no rules.
 *  *\/
 * function watchedByRules(rules: readonly WatchRule[]): SQL {
 *   const parts = rules.map((r) => {
 *     if (r.watchedUserId) return eq(aprRequests.requesterUserId, r.watchedUserId);
 *     if (!r.form) return sql`false`;
 *     const ofType = inArray(aprRequests.type, typesOfForm(r.form));
 *     if (r.form !== "expenditure" || !r.categoryId) return ofType;
 *     // The category is on the request's expenditure details (apr_requests is never aliased, so it can be named here).
 *     return and(ofType, sql`exists (select 1 from apr_expenditure_details wd where wd.request_id = apr_requests.id and wd.category_id::text = ${r.categoryId})`)!;
 *   });
 *   return parts.length ? or(...parts)! : sql`false`;
 * }
 *
 * /**
 *  * Who may see a request: the people who oversee everything, the person who raised it, anyone who is (or was) one of its approvers, and the
 *  * watchers whose rules match it (read only). Everyone else gets nothing back, as if it did not exist. Drafts are never visible. `rules`: this
 *  * person's watching rules (watchRules).
 *  *
 *  * A historical ticket (imported, status "historical") has no approvers, so it follows its form's rule instead: the HR Admin, who is the first
 *  * approver of every live HR request, sees the historical HR tickets, and the Expense Admin the historical expenditures. Neither sees the
 *  * other's, so HR records are never shown through expense permissions.
 *  *\/
 * function visibility(user: ApprovalsUser, rules: readonly WatchRule[]): SQL | undefined {
 *   const notDraft = ne(aprRequests.status, "draft");
 *   if (sees.all(user)) return notDraft;
 *   return and(
 *     notDraft,
 *     or(
 *       eq(aprRequests.requesterUserId, user.id),
 *       sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id})`,
 *       rules.length ? watchedByRules(rules) : undefined,
 *       user.place ? and(eq(aprRequests.status, "historical"), inArray(aprRequests.type, user.place === "hr" ? ["hr"] : ["expenditure_large", "expenditure_small"])) : undefined,
 *     ),
 *   );
 * }
 * ```
 */
export type RequestVisibility = { user: ApprovalsUser; rules: readonly WatchRule[]; seesAll: boolean };

/**
 * What a list asks for: the visibility rule above AND the filter. `filter` is the caller's ListFilter as given; `needlePattern` is
 * `%${likeEscape(needle)}%` for the trimmed search text (undefined without one); `from` is `istStart(f.from)` when f.from is a valid
 * "YYYY-MM-DD" and `toExclusive` is the start of the day after f.to (Indian time), both undefined otherwise. The SQL below reads exactly those.
 *
 * @original request-queries.ts conditions (with the SQL fragments it uses)
 * ```ts
 * /** The Category column: the HR or expense category, or for a budget its event. *\/
 * const categoryName = sql<string | null>`coalesce(${aprHrCategories.name}, ${aprCategories.name}, ${aprRequests.budgetDetails}->>'eventName')`;
 * /** The Branch column: the hub branch of an Administrative expense (kept in custom_values), else the branch an old request was raised with. *\/
 * const branchName = sql<string | null>`coalesce(
 *   (select b->>'value' from jsonb_array_elements(${aprRequests.customValues}) b where b->>'key' = ${BRANCH_KEY} limit 1), ${aprBranches.name})`;
 * /** The person who decided, or while it is pending the one it is waiting for. *\/
 * const approverName = sql<string | null>`coalesce(
 *   (select s.approver_name from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.status in ('approved', 'rejected', 'returned') order by s.step_no desc limit 1),
 *   (select s.approver_name from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.status = 'pending' limit 1))`;
 *
 * const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
 * const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
 *
 * function conditions(user: ApprovalsUser, f: ListFilter, rules: readonly WatchRule[]): SQL | undefined {
 *   const needle = f.q?.trim();
 *   const toExclusive = f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to) ? new Date(istStart(f.to).getTime() + 86400000) : undefined;
 *   return and(
 *     visibility(user, rules),
 *     f.watchedOnly ? watchedByRules(rules) : undefined,
 *     f.requesterId ? eq(aprRequests.requesterUserId, f.requesterId) : undefined,
 *     f.types?.length ? inArray(aprRequests.type, f.types) : undefined,
 *     f.statuses?.length ? inArray(aprRequests.status, f.statuses) : undefined,
 *     f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from) ? gte(aprRequests.requestedAt, istStart(f.from)) : undefined,
 *     toExclusive ? lt(aprRequests.requestedAt, toExclusive) : undefined,
 *     f.categoryId ? or(eq(aprExpenditureDetails.categoryId, f.categoryId), eq(aprHrDetails.hrCategoryId, f.categoryId)) : undefined,
 *     f.branchId
 *       ? or(
 *           sql`${aprRequests.customValues} @> ${JSON.stringify([{ key: BRANCH_KEY, ref: f.branchId }])}::jsonb`,
 *           eq(aprExpenditureDetails.branchId, f.branchId), eq(aprHrDetails.branchId, f.branchId),
 *         )
 *       : undefined,
 *     f.mine ? eq(aprRequests.requesterUserId, user.id) : undefined,
 *     f.waitingForMe ? and(eq(aprRequests.status, "pending"), eq(aprRequests.currentApproverUserId, user.id)) : undefined,
 *     f.decidedByMe
 *       ? sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status in ('approved', 'rejected'))`
 *       : undefined,
 *     f.recommendedByMe
 *       ? sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status = 'approved' and s.step_no < ${aprRequests.totalSteps})`
 *       : undefined,
 *     f.rejectedByMe
 *       ? sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status = 'rejected')`
 *       : undefined,
 *     f.reachedMe
 *       ? sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status in ('pending', 'approved', 'rejected', 'returned'))`
 *       : undefined,
 *     f.approvedByMe
 *       ? sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status = 'approved')`
 *       : undefined,
 *     needle
 *       ? or(
 *           ilike(aprRequests.requestNo, `%${likeEscape(needle)}%`),
 *           // A historical ticket is also found by its ID in the system it came from.
 *           ilike(aprRequests.legacyId, `%${likeEscape(needle)}%`),
 *           ilike(aprRequests.requesterName, `%${likeEscape(needle)}%`),
 *           ilike(aprExpenditureDetails.vendorName, `%${likeEscape(needle)}%`),
 *           ilike(aprCategories.name, `%${likeEscape(needle)}%`),
 *           ilike(aprHrCategories.name, `%${likeEscape(needle)}%`),
 *           sql`${branchName} ilike ${`%${likeEscape(needle)}%`}`,
 *           sql`${aprRequests.budgetDetails}->>'eventName' ilike ${`%${likeEscape(needle)}%`}`,
 *         )
 *       : undefined,
 *   );
 * }
 * ```
 */
export type ListConditions = {
  visibility: RequestVisibility;
  filter: ListFilter;
  needlePattern: string | undefined;
  from: Date | undefined;
  toExclusive: Date | undefined;
};

/** One row of a list as the database gives it: a RequestRow before the submitter's profile photo is added. */
export type RequestListRead = Omit<RequestRow, "avatarUrl">;

/* ------------------------------------------------------------------ the rules, as SQL (the original's helpers, quoted above) */

/** The Category column: the HR or expense category, or for a budget its event. */
const categoryName = sql<string | null>`coalesce(${aprHrCategories.name}, ${aprCategories.name}, ${aprRequests.budgetDetails}->>'eventName')`;
/** The Branch column: the hub branch of an Administrative expense (kept in custom_values), else the branch an old request was raised with. */
const branchName = sql<string | null>`coalesce(
  (select b->>'value' from jsonb_array_elements(${aprRequests.customValues}) b where b->>'key' = ${BRANCH_KEY} limit 1), ${aprBranches.name})`;
/** The person who decided, or while it is pending the one it is waiting for. */
const approverName = sql<string | null>`coalesce(
  (select s.approver_name from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.status in ('approved', 'rejected', 'returned') order by s.step_no desc limit 1),
  (select s.approver_name from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.status = 'pending' limit 1))`;

/** The requests a person's watching rules match (the original `watchedByRules`). Nothing when they have no rules. */
function watchedByRules(rules: readonly WatchRule[]): SQL {
  const parts = rules.map((r) => {
    if (r.watchedUserId) return eq(aprRequests.requesterUserId, r.watchedUserId);
    if (!r.form) return sql`false`;
    const ofType = inArray(aprRequests.type, typesOfForm(r.form));
    if (r.form !== "expenditure" || !r.categoryId) return ofType;
    // The category is on the request's expenditure details (apr_requests is never aliased, so it can be named here).
    return and(ofType, sql`exists (select 1 from apr_expenditure_details wd where wd.request_id = apr_requests.id and wd.category_id::text = ${r.categoryId})`)!;
  });
  return parts.length ? or(...parts)! : sql`false`;
}

/** Who may see a request (the original `visibility`, quoted in full on {@link RequestVisibility}). Also used by ./request-detail.ts. */
export function visibilitySql(v: RequestVisibility): SQL | undefined {
  const { user, rules } = v;
  const notDraft = ne(aprRequests.status, "draft");
  if (v.seesAll) return notDraft;
  return and(
    notDraft,
    or(
      eq(aprRequests.requesterUserId, user.id),
      sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id})`,
      rules.length ? watchedByRules(rules) : undefined,
      user.place ? and(eq(aprRequests.status, "historical"), inArray(aprRequests.type, user.place === "hr" ? ["hr"] : ["expenditure_large", "expenditure_small"])) : undefined,
    ),
  );
}

/** A list's WHERE (the original `conditions`, quoted in full on {@link ListConditions}). Needs the list's joins (see withListJoins). */
function conditionsSql(c: ListConditions): SQL | undefined {
  const f = c.filter;
  const { user, rules } = c.visibility;
  const pattern = c.needlePattern;
  return and(
    visibilitySql(c.visibility),
    f.watchedOnly ? watchedByRules(rules) : undefined,
    f.requesterId ? eq(aprRequests.requesterUserId, f.requesterId) : undefined,
    f.types?.length ? inArray(aprRequests.type, f.types) : undefined,
    f.statuses?.length ? inArray(aprRequests.status, f.statuses) : undefined,
    c.from ? gte(aprRequests.requestedAt, c.from) : undefined,
    c.toExclusive ? lt(aprRequests.requestedAt, c.toExclusive) : undefined,
    f.categoryId ? or(eq(aprExpenditureDetails.categoryId, f.categoryId), eq(aprHrDetails.hrCategoryId, f.categoryId)) : undefined,
    f.branchId
      ? or(
          sql`${aprRequests.customValues} @> ${JSON.stringify([{ key: BRANCH_KEY, ref: f.branchId }])}::jsonb`,
          eq(aprExpenditureDetails.branchId, f.branchId), eq(aprHrDetails.branchId, f.branchId),
        )
      : undefined,
    f.mine ? eq(aprRequests.requesterUserId, user.id) : undefined,
    f.waitingForMe ? and(eq(aprRequests.status, "pending"), eq(aprRequests.currentApproverUserId, user.id)) : undefined,
    f.decidedByMe
      ? sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status in ('approved', 'rejected'))`
      : undefined,
    f.recommendedByMe
      ? sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status = 'approved' and s.step_no < ${aprRequests.totalSteps})`
      : undefined,
    f.rejectedByMe
      ? sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status = 'rejected')`
      : undefined,
    f.reachedMe
      ? sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status in ('pending', 'approved', 'rejected', 'returned'))`
      : undefined,
    f.approvedByMe
      ? sql`exists (select 1 from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status = 'approved')`
      : undefined,
    pattern
      ? or(
          ilike(aprRequests.requestNo, pattern),
          // A historical ticket is also found by its ID in the system it came from.
          ilike(aprRequests.legacyId, pattern),
          ilike(aprRequests.requesterName, pattern),
          ilike(aprExpenditureDetails.vendorName, pattern),
          ilike(aprCategories.name, pattern),
          ilike(aprHrCategories.name, pattern),
          sql`${branchName} ilike ${pattern}`,
          sql`${aprRequests.budgetDetails}->>'eventName' ilike ${pattern}`,
        )
      : undefined,
  );
}

const SORT_SQL: Record<SortKey, SQL> = {
  requestNo: sql`${aprRequests.requestNo}`,
  name: sql`lower(${aprRequests.requesterName})`,
  category: sql`lower(${categoryName})`,
  branch: sql`lower(${branchName})`,
  amount: sql`${aprRequests.amountPaise}`,
  requestedAt: sql`${aprRequests.requestedAt}`,
  status: sql`${aprRequests.status}`,
  approver: sql`lower(${approverName})`,
  decidedAt: sql`${aprRequests.decidedAt}`,
};

/* ------------------------------------------------------------------ lists */

/**
 * One page of the request list: filtered by `where`, sorted by `sort` and `dir` (then newest id first), paged. All filtering, sorting and
 * paging happens in the database.
 *
 * @original request-queries.ts listRequests (the rows query; WHERE is `conditions(user, f, rules)` and the columns `categoryName`, `branchName` and
 * `approverName` are the SQL fragments, both quoted in full on ListConditions)
 * ```ts
 * const SORT_SQL: Record<SortKey, SQL> = {
 *   requestNo: sql`${aprRequests.requestNo}`,
 *   name: sql`lower(${aprRequests.requesterName})`,
 *   category: sql`lower(${categoryName})`,
 *   branch: sql`lower(${branchName})`,
 *   amount: sql`${aprRequests.amountPaise}`,
 *   requestedAt: sql`${aprRequests.requestedAt}`,
 *   status: sql`${aprRequests.status}`,
 *   approver: sql`lower(${approverName})`,
 *   decidedAt: sql`${aprRequests.decidedAt}`,
 * };
 *
 *   const pageSize = Math.min(Math.max(f.pageSize ?? 25, 1), 200);
 *   const page = Math.max(f.page ?? 1, 1);
 *   const where = conditions(user, f, await watchRules(user.id));
 *   const order = SORT_SQL[f.sort ?? "requestedAt"];
 *   const direction = (f.dir ?? "desc") === "asc" ? asc : desc;
 *
 *     db
 *       .select({
 *         id: aprRequests.id, requestNo: aprRequests.requestNo, type: aprRequests.type, status: aprRequests.status, name: aprRequests.requesterName, requesterUserId: aprRequests.requesterUserId,
 *         categoryName, branchName, amountPaise: aprRequests.amountPaise, requestedAt: aprRequests.requestedAt, decidedAt: aprRequests.decidedAt,
 *         approverName, overBudget: aprRequests.overBudget, vendorName: aprExpenditureDetails.vendorName, taxInvoiceDate: aprExpenditureDetails.taxInvoiceDate,
 *         currentStep: aprRequests.currentStep, totalSteps: aprRequests.totalSteps,
 *         mineToDecide: sql<boolean>`(${aprRequests.status} = 'pending' and ${aprRequests.currentApproverUserId} = ${user.id})`,
 *         sourceStatus: sql<string | null>`(select h.source_status from apr_historical_records h where h.request_id = ${aprRequests.id})`,
 *         requestDateMissing: sql<boolean>`exists (select 1 from apr_historical_records h, jsonb_array_elements(h.source_dates) f where h.request_id = ${aprRequests.id} and f->>'kind' = 'listed_by')`,
 *       })
 *       .from(aprRequests)
 *       .leftJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
 *       .leftJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
 *       .leftJoin(aprExpenditureDetails, eq(aprExpenditureDetails.requestId, aprRequests.id))
 *       .leftJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
 *       .leftJoin(aprBranches, eq(aprBranches.id, aprExpenditureDetails.branchId))
 *       .where(where)
 *       .orderBy(direction(order), desc(aprRequests.id))
 *       .limit(pageSize)
 *       .offset((page - 1) * pageSize),
 * ```
 */
export async function selectRequestRows(where: ListConditions, sort: SortKey, dir: "asc" | "desc", page: number, pageSize: number): Promise<RequestListRead[]> {
  const { user } = where.visibility;
  const direction = dir === "asc" ? asc : desc;
  return db
    .select({
      id: aprRequests.id, requestNo: aprRequests.requestNo, type: aprRequests.type, status: aprRequests.status, name: aprRequests.requesterName, requesterUserId: aprRequests.requesterUserId,
      categoryName, branchName, amountPaise: aprRequests.amountPaise, requestedAt: aprRequests.requestedAt, decidedAt: aprRequests.decidedAt,
      approverName, overBudget: aprRequests.overBudget, vendorName: aprExpenditureDetails.vendorName, taxInvoiceDate: aprExpenditureDetails.taxInvoiceDate,
      currentStep: aprRequests.currentStep, totalSteps: aprRequests.totalSteps,
      mineToDecide: sql<boolean>`(${aprRequests.status} = 'pending' and ${aprRequests.currentApproverUserId} = ${user.id})`,
      sourceStatus: sql<string | null>`(select h.source_status from apr_historical_records h where h.request_id = ${aprRequests.id})`,
      requestDateMissing: sql<boolean>`exists (select 1 from apr_historical_records h, jsonb_array_elements(h.source_dates) f where h.request_id = ${aprRequests.id} and f->>'kind' = 'listed_by')`,
    })
    .from(aprRequests)
    .leftJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
    .leftJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
    .leftJoin(aprExpenditureDetails, eq(aprExpenditureDetails.requestId, aprRequests.id))
    .leftJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
    .leftJoin(aprBranches, eq(aprBranches.id, aprExpenditureDetails.branchId))
    .where(conditionsSql(where))
    .orderBy(direction(SORT_SQL[sort]), desc(aprRequests.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
}

/**
 * How many requests the list matches in total (for the pager): the same joins and conditions as selectRequestRows.
 *
 * @original request-queries.ts listRequests (the count query; WHERE is `conditions(user, f, rules)`, quoted in full on ListConditions)
 * ```ts
 *   const where = conditions(user, f, await watchRules(user.id));
 *     db
 *       .select({ n: sql<number>`count(*)::int` })
 *       .from(aprRequests)
 *       .leftJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
 *       .leftJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
 *       .leftJoin(aprExpenditureDetails, eq(aprExpenditureDetails.requestId, aprRequests.id))
 *       .leftJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
 *       .leftJoin(aprBranches, eq(aprBranches.id, aprExpenditureDetails.branchId))
 *       .where(where),
 * ```
 */
export async function countRequestRows(where: ListConditions): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aprRequests)
    .leftJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
    .leftJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
    .leftJoin(aprExpenditureDetails, eq(aprExpenditureDetails.requestId, aprRequests.id))
    .leftJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
    .leftJoin(aprBranches, eq(aprBranches.id, aprExpenditureDetails.branchId))
    .where(conditionsSql(where));
  return row?.n ?? 0;
}

/**
 * The people who submitted the requests a list shows, one row per (request) submitter, at most 500 rows: for the "Submitted by" filter. The
 * caller has already removed `requesterId` from the filter. The service folds the rows to one entry per person.
 *
 * @original request-queries.ts listSubmitters (WHERE is `conditions(user, {...f, requesterId: undefined}, rules)`, quoted in full on ListConditions)
 * ```ts
 * export async function listSubmitters(user: ApprovalsUser, f: ListFilter): Promise<{ id: string; name: string }[]> {
 *   const where = conditions(user, { ...f, requesterId: undefined }, await watchRules(user.id));
 *   const rows = await db
 *     .selectDistinct({ id: aprRequests.requesterUserId, name: aprRequests.requesterName })
 *     .from(aprRequests)
 *     .leftJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
 *     .leftJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
 *     .leftJoin(aprExpenditureDetails, eq(aprExpenditureDetails.requestId, aprRequests.id))
 *     .leftJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
 *     .leftJoin(aprBranches, eq(aprBranches.id, aprExpenditureDetails.branchId))
 *     .where(where)
 *     .limit(500);
 *   // One entry per person (their name as on their latest request wins; names rarely change).
 *   const byId = new Map<string, string>();
 *   for (const r of rows) if (r.id) byId.set(r.id, r.name);
 *   return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
 * }
 * ```
 */
export async function selectRequestSubmitters(where: ListConditions): Promise<{ id: string; name: string }[]> {
  return db
    .selectDistinct({ id: aprRequests.requesterUserId, name: aprRequests.requesterName })
    .from(aprRequests)
    .leftJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
    .leftJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
    .leftJoin(aprExpenditureDetails, eq(aprExpenditureDetails.requestId, aprRequests.id))
    .leftJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
    .leftJoin(aprBranches, eq(aprBranches.id, aprExpenditureDetails.branchId))
    .where(conditionsSql(where))
    .limit(500);
}

/**
 * How many requests each filter matches, all in ONE query: a column `n<i>` per filter (`where[i]`) with the same joins and conditions as
 * the list, over the requests the person may see at all (`visibility`). Answers the one row `{ n0, n1, ... }` (null when there
 * is no row; the service turns that into one 0 per filter).
 *
 * @original request-queries.ts countRequests (each filter's conditions are `conditions(user, f, rules)`, quoted in full on ListConditions)
 * ```ts
 * /**
 *  * How many requests each filter matches (for the sidebar), all in ONE query: one count per filter, with the same joins and conditions as
 *  * listRequests, so each number always matches its list.
 *  *\/
 * export async function countRequests(user: ApprovalsUser, filters: ListFilter[]): Promise<number[]> {
 *   if (!filters.length) return [];
 *   const cols: Record<string, SQL<number>> = {};
 *   const rules = await watchRules(user.id);
 *   filters.forEach((f, i) => { cols[`n${i}`] = sql<number>`(count(*) filter (where ${conditions(user, f, rules) ?? sql`true`}))::int`; });
 *   const [row] = await db
 *     .select(cols)
 *     .from(aprRequests)
 *     .leftJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
 *     .leftJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
 *     .leftJoin(aprExpenditureDetails, eq(aprExpenditureDetails.requestId, aprRequests.id))
 *     .leftJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
 *     .leftJoin(aprBranches, eq(aprBranches.id, aprExpenditureDetails.branchId))
 *     .where(visibility(user, await watchRules(user.id)));
 *   return filters.map((_, i) => Number(row?.[`n${i}`] ?? 0));
 * }
 * ```
 */
export async function countRequestsPerFilter(visibility: RequestVisibility, where: ListConditions[]): Promise<Record<string, number | null> | null> {
  if (!where.length) return null;
  const cols: Record<string, SQL<number>> = {};
  where.forEach((c, i) => { cols[`n${i}`] = sql<number>`(count(*) filter (where ${conditionsSql(c) ?? sql`true`}))::int`; });
  const [row] = await db
    .select(cols)
    .from(aprRequests)
    .leftJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
    .leftJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
    .leftJoin(aprExpenditureDetails, eq(aprExpenditureDetails.requestId, aprRequests.id))
    .leftJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
    .leftJoin(aprBranches, eq(aprBranches.id, aprExpenditureDetails.branchId))
    .where(visibilitySql(visibility));
  return row ?? null;
}

/**
 * One page of the requests this person approved or rejected (`where` is the filter `decidedByMe`), newest decision first (`nulls last`), one row
 * per request with their own latest decision on it (`action`, `actedAt`).
 *
 * @original request-queries.ts listMyDecisions (WHERE is `conditions(user, { decidedByMe: true }, rules)`, quoted in full on ListConditions)
 * ```ts
 * export type DecisionRow = { id: string; requestNo: string | null; type: AprRequestType; name: string; action: "approved" | "rejected"; actedAt: Date | null };
 *
 * /**
 *  * The requests this person approved or rejected (the sidebar's "My Approvals"), newest decision first, one row per request with their own
 *  * latest decision on it. Filtered as `decidedByMe`, so the sidebar's count of that filter always matches.
 *  *\/
 * export async function listMyDecisions(user: ApprovalsUser, page: number, pageSize: number): Promise<{ rows: DecisionRow[]; total: number }> {
 *   const where = conditions(user, { decidedByMe: true }, await watchRules(user.id));
 *   const latest = sql`from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status in ('approved', 'rejected') order by s.step_no desc limit 1`;
 *   const actedAt = sql<Date | null>`(select s.decided_at ${latest})`.mapWith(aprRequestSteps.decidedAt);
 *   const [rows, [{ n: total }]] = await Promise.all([
 *     db
 *       .select({
 *         id: aprRequests.id, requestNo: aprRequests.requestNo, type: aprRequests.type, name: aprRequests.requesterName,
 *         action: sql<"approved" | "rejected">`(select s.status ${latest})`, actedAt,
 *       })
 *       .from(aprRequests)
 *       .where(where)
 *       .orderBy(sql`${actedAt} desc nulls last`, desc(aprRequests.id))
 *       .limit(pageSize)
 *       .offset((page - 1) * pageSize),
 *     db.select({ n: sql<number>`count(*)::int` }).from(aprRequests).where(where),
 *   ]);
 *   return { rows, total };
 * }
 * ```
 */
export async function selectMyDecisionRows(where: ListConditions, page: number, pageSize: number): Promise<DecisionRow[]> {
  const { user } = where.visibility;
  const latest = sql`from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.approver_user_id = ${user.id} and s.status in ('approved', 'rejected') order by s.step_no desc limit 1`;
  const actedAt = sql<Date | null>`(select s.decided_at ${latest})`.mapWith(aprRequestSteps.decidedAt);
  return db
    .select({
      id: aprRequests.id, requestNo: aprRequests.requestNo, type: aprRequests.type, name: aprRequests.requesterName,
      action: sql<"approved" | "rejected">`(select s.status ${latest})`, actedAt,
    })
    .from(aprRequests)
    .where(conditionsSql(where))
    .orderBy(sql`${actedAt} desc nulls last`, desc(aprRequests.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
}

/**
 * The total behind selectMyDecisionRows (for the pager and the sidebar's count).
 *
 * @original request-queries.ts listMyDecisions (the count query; WHERE is `conditions(user, { decidedByMe: true }, rules)`)
 * ```ts
 *   const where = conditions(user, { decidedByMe: true }, await watchRules(user.id));
 *     db.select({ n: sql<number>`count(*)::int` }).from(aprRequests).where(where),
 * ```
 */
export async function countMyDecisionRows(where: ListConditions): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(aprRequests).where(conditionsSql(where));
  return row?.n ?? 0;
}

/* ------------------------------------------------------------------ review places and counts */

/**
 * How many requests wait for this person (status pending and they are the current approver), per request type.
 *
 * @original request-queries.ts reviewItemsFor (the `waiting` query)
 * ```ts
 * export const reviewItemsFor = cache(async (user: ApprovalsUser): Promise<ReviewItem[]> => {
 *   const oversees = hasAnyRole(user, ["viewer", "approvals_admin"]);
 *   const [waiting, [budgets]] = await Promise.all([
 *     db.select({ type: aprRequests.type, n: sql<number>`count(*)::int` }).from(aprRequests)
 *       .where(and(eq(aprRequests.status, "pending"), eq(aprRequests.currentApproverUserId, user.id))).groupBy(aprRequests.type),
 *     // Budget is the place of anyone a budget was ever sent to (the requester picks the approver, so it can be anybody in the hub): it stays
 *     // after they have decided, so their Approved and Rejected lists can still be opened.
 *     db.select({ id: aprRequestSteps.id }).from(aprRequestSteps).innerJoin(aprRequests, eq(aprRequests.id, aprRequestSteps.requestId))
 *       .where(and(eq(aprRequestSteps.approverUserId, user.id), eq(aprRequests.type, "budget"))).limit(1),
 *   ]);
 * ```
 */
export async function selectWaitingCountsByType(userId: string): Promise<{ type: AprRequestType; n: number }[]> {
  return db
    .select({ type: aprRequests.type, n: sql<number>`count(*)::int` })
    .from(aprRequests)
    .where(and(eq(aprRequests.status, "pending"), eq(aprRequests.currentApproverUserId, userId)))
    .groupBy(aprRequests.type);
}

/**
 * Whether a budget request was ever sent to this person (they have a step on a request of type "budget"): Budget stays their place after
 * they have decided, so their Approved and Rejected lists can still be opened.
 *
 * @original request-queries.ts reviewItemsFor (the `budgets` query)
 * ```ts
 * export const reviewItemsFor = cache(async (user: ApprovalsUser): Promise<ReviewItem[]> => {
 *   const oversees = hasAnyRole(user, ["viewer", "approvals_admin"]);
 *   const [waiting, [budgets]] = await Promise.all([
 *     db.select({ type: aprRequests.type, n: sql<number>`count(*)::int` }).from(aprRequests)
 *       .where(and(eq(aprRequests.status, "pending"), eq(aprRequests.currentApproverUserId, user.id))).groupBy(aprRequests.type),
 *     // Budget is the place of anyone a budget was ever sent to (the requester picks the approver, so it can be anybody in the hub): it stays
 *     // after they have decided, so their Approved and Rejected lists can still be opened.
 *     db.select({ id: aprRequestSteps.id }).from(aprRequestSteps).innerJoin(aprRequests, eq(aprRequests.id, aprRequestSteps.requestId))
 *       .where(and(eq(aprRequestSteps.approverUserId, user.id), eq(aprRequests.type, "budget"))).limit(1),
 *   ]);
 * ```
 */
export async function userHasBudgetStep(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: aprRequestSteps.id })
    .from(aprRequestSteps)
    .innerJoin(aprRequests, eq(aprRequests.id, aprRequestSteps.requestId))
    .where(and(eq(aprRequestSteps.approverUserId, userId), eq(aprRequests.type, "budget")))
    .limit(1);
  return !!row;
}

/**
 * How many requests are waiting for this person, all places together (status pending, they are the current approver).
 *
 * @original request-queries.ts waitingCount
 * ```ts
 * /** How many requests are waiting for this person (all places together); for the count on the Approval System's card on the home page. *\/
 * export async function waitingCount(userId: string): Promise<number> {
 *   const [row] = await db
 *     .select({ n: sql<number>`count(*)::int` })
 *     .from(aprRequests)
 *     .where(and(eq(aprRequests.status, "pending"), eq(aprRequests.currentApproverUserId, userId)));
 *   return row?.n ?? 0;
 * }
 * ```
 */
export async function countWaitingFor(userId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aprRequests)
    .where(and(eq(aprRequests.status, "pending"), eq(aprRequests.currentApproverUserId, userId)));
  return row?.n ?? 0;
}

/* ------------------------------------------------------------------ reports */

/**
 * The reporting period of a report: `from` is the start (Indian time) of the first day, `toExclusive` the start of the day after the last day,
 * each undefined when that end is not given (or not a valid "YYYY-MM-DD"). Applied to requests.requested_at; drafts never count.
 *
 * @original reports.ts istStart / isDay / inRange
 * ```ts
 * /** Read-only summaries for the report screens. Dates are inclusive "YYYY-MM-DD" in Indian time; drafts never count. *\/
 *
 * const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
 * const isDay = (d?: string): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
 * const inRange = (range: { from?: string; to?: string }): (SQL | undefined)[] => [
 *   isDay(range.from) ? gte(aprRequests.requestedAt, istStart(range.from)) : undefined,
 *   isDay(range.to) ? lt(aprRequests.requestedAt, new Date(istStart(range.to).getTime() + 86400000)) : undefined,
 * ];
 * ```
 */
export type ReportPeriod = { from?: Date; toExclusive?: Date };

const inRange = (p: ReportPeriod): (SQL | undefined)[] => [
  p.from ? gte(aprRequests.requestedAt, p.from) : undefined,
  p.toExclusive ? lt(aprRequests.requestedAt, p.toExclusive) : undefined,
];
const sum = (col: typeof aprRequests.amountPaise) => sql<number>`coalesce(sum(${col}), 0)::bigint`.mapWith(Number);
const countWhere = (status: string) => sql<number>`(count(*) filter (where ${aprRequests.status} = ${status}))::int`;
/** Still open: waiting for an approver, or sent back and waiting for the person who raised it. */
const countOpen = sql<number>`(count(*) filter (where ${aprRequests.status} in ('pending', 'returned')))::int`;
/** Live HR requests only: historical tickets imported from an older system are archives, never counted here. */
const hrWhere = (p: ReportPeriod) => and(eq(aprRequests.type, "hr"), notInArray(aprRequests.status, ["draft", "historical"]), ...inRange(p));

/**
 * HR requests by HR category within the period: how many in all, approved, still open (pending or returned), rejected, and their amount
 * (sum of amount_paise); largest category first, then by name. Live requests only: historical tickets and drafts never count.
 *
 * @original reports.ts hrReport (the byCategory query; the helpers sum/countWhere/countOpen and the `where` are part of the quote)
 * ```ts
 * const sum = (col: typeof aprRequests.amountPaise) => sql<number>`coalesce(sum(${col}), 0)::bigint`.mapWith(Number);
 * const countWhere = (status: string) => sql<number>`(count(*) filter (where ${aprRequests.status} = ${status}))::int`;
 * /** Still open: waiting for an approver, or sent back and waiting for the person who raised it. *\/
 * const countOpen = sql<number>`(count(*) filter (where ${aprRequests.status} in ('pending', 'returned')))::int`;
 * export async function hrReport(range: { from?: string; to?: string }): Promise<{ byCategory: HrReportRow[]; byMonth: HrMonthRow[]; total: number; amountPaise: number }> {
 *   // Live requests only: historical tickets imported from an older system are archives, never counted here.
 *   const where = and(eq(aprRequests.type, "hr"), notInArray(aprRequests.status, ["draft", "historical"]), ...inRange(range));
 *   const month = sql<string>`to_char(${aprRequests.requestedAt} at time zone 'Asia/Kolkata', 'YYYY-MM')`;
 *   const [byCategory, byMonth] = await Promise.all([
 *     db
 *       .select({
 *         name: aprHrCategories.name, total: sql<number>`count(*)::int`, approved: countWhere("approved"), pending: countOpen, rejected: countWhere("rejected"),
 *         amountPaise: sum(aprRequests.amountPaise),
 *       })
 *       .from(aprRequests)
 *       .innerJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
 *       .innerJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
 *       .where(where)
 *       .groupBy(aprHrCategories.name)
 *       .orderBy(sql`count(*) desc`, aprHrCategories.name),
 * ```
 */
export async function selectHrReportByCategory(period: ReportPeriod): Promise<HrReportRow[]> {
  return db
    .select({
      name: aprHrCategories.name, total: sql<number>`count(*)::int`, approved: countWhere("approved"), pending: countOpen, rejected: countWhere("rejected"),
      amountPaise: sum(aprRequests.amountPaise),
    })
    .from(aprRequests)
    .innerJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
    .innerJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
    .where(hrWhere(period))
    .groupBy(aprHrCategories.name)
    .orderBy(sql`count(*) desc`, aprHrCategories.name);
}

/**
 * The same HR requests by month of the request date ("YYYY-MM", Indian time), oldest month first: how many and their amount.
 *
 * @original reports.ts hrReport (the byMonth query, with the same `where`)
 * ```ts
 * const sum = (col: typeof aprRequests.amountPaise) => sql<number>`coalesce(sum(${col}), 0)::bigint`.mapWith(Number);
 *   // Live requests only: historical tickets imported from an older system are archives, never counted here.
 *   const where = and(eq(aprRequests.type, "hr"), notInArray(aprRequests.status, ["draft", "historical"]), ...inRange(range));
 *   const month = sql<string>`to_char(${aprRequests.requestedAt} at time zone 'Asia/Kolkata', 'YYYY-MM')`;
 *     db
 *       .select({ month, total: sql<number>`count(*)::int`, amountPaise: sum(aprRequests.amountPaise) })
 *       .from(aprRequests)
 *       .where(where)
 *       .groupBy(month)
 *       .orderBy(month),
 *   ]);
 * ```
 */
export async function selectHrReportByMonth(period: ReportPeriod): Promise<HrMonthRow[]> {
  const month = sql<string>`to_char(${aprRequests.requestedAt} at time zone 'Asia/Kolkata', 'YYYY-MM')`;
  return db
    .select({ month, total: sql<number>`count(*)::int`, amountPaise: sum(aprRequests.amountPaise) })
    .from(aprRequests)
    .where(hrWhere(period))
    .groupBy(month)
    .orderBy(month);
}

/** A decided request as the turnaround query gives it: the status as stored and the hours between submission and decision (not yet floored at 0). */
export type TurnaroundRead = Omit<TurnaroundRow, "status"> & { status: AprRequestStatus };

/**
 * Approved and rejected requests (of the given types, if any) whose decision date is set, within the period, newest decision first, at most
 * 5000, with the category, who decided (the last approved/rejected step) and the hours from submission to decision.
 *
 * @original reports.ts turnaround (the query; the grouping and averages are computed by the service)
 * ```ts
 * export async function turnaround(range: { from?: string; to?: string }, types?: AprRequestType[]): Promise<{ rows: TurnaroundRow[]; byApprover: TurnaroundGroup[]; byCategory: TurnaroundGroup[]; avgHours: number | null }> {
 *   const rows = await db
 *     .select({
 *       id: aprRequests.id, requestNo: aprRequests.requestNo, type: aprRequests.type, status: aprRequests.status,
 *       categoryName: sql<string | null>`coalesce(${aprHrCategories.name}, ${aprCategories.name})`,
 *       approverName: sql<string | null>`(select s.approver_name from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.status in ('approved', 'rejected') order by s.step_no desc limit 1)`,
 *       hours: sql<number>`extract(epoch from (${aprRequests.decidedAt} - ${aprRequests.requestedAt})) / 3600`.mapWith(Number),
 *     })
 *     .from(aprRequests)
 *     .leftJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
 *     .leftJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
 *     .leftJoin(aprExpenditureDetails, eq(aprExpenditureDetails.requestId, aprRequests.id))
 *     .leftJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
 *     .where(and(inArray(aprRequests.status, ["approved", "rejected"]), sql`${aprRequests.decidedAt} is not null`, types?.length ? inArray(aprRequests.type, types) : undefined, ...inRange(range)))
 *     .orderBy(sql`${aprRequests.decidedAt} desc`)
 *     .limit(5000);
 * ```
 */
export async function selectTurnaroundRows(period: ReportPeriod, types?: AprRequestType[]): Promise<TurnaroundRead[]> {
  return db
    .select({
      id: aprRequests.id, requestNo: aprRequests.requestNo, type: aprRequests.type, status: aprRequests.status,
      categoryName: sql<string | null>`coalesce(${aprHrCategories.name}, ${aprCategories.name})`,
      approverName: sql<string | null>`(select s.approver_name from ${aprRequestSteps} s where s.request_id = ${aprRequests.id} and s.status in ('approved', 'rejected') order by s.step_no desc limit 1)`,
      hours: sql<number>`extract(epoch from (${aprRequests.decidedAt} - ${aprRequests.requestedAt})) / 3600`.mapWith(Number),
    })
    .from(aprRequests)
    .leftJoin(aprHrDetails, eq(aprHrDetails.requestId, aprRequests.id))
    .leftJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
    .leftJoin(aprExpenditureDetails, eq(aprExpenditureDetails.requestId, aprRequests.id))
    .leftJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
    .where(and(inArray(aprRequests.status, ["approved", "rejected"]), sql`${aprRequests.decidedAt} is not null`, types?.length ? inArray(aprRequests.type, types) : undefined, ...inRange(period)))
    .orderBy(sql`${aprRequests.decidedAt} desc`)
    .limit(5000);
}

/* ------------------------------------------------------------------ the administrator's overview */

/** How many requests there are of one type in one status (drafts and historical tickets excluded). */
export type RequestCountByTypeAndStatus = { type: AprRequestType; status: AprRequestStatus; n: number };

/**
 * Requests counted by type and status, never drafts nor historical tickets (these are the live workflow's figures).
 *
 * @original admin-overview.ts approvalsOverview (the `rows` query)
 * ```ts
 *   const [rows, waiting] = await Promise.all([
 *     db.select({ type: aprRequests.type, status: aprRequests.status, n: sql<number>`count(*)::int` }).from(aprRequests).where(notInArray(aprRequests.status, ["draft", "historical"])).groupBy(aprRequests.type, aprRequests.status),
 * ```
 */
export async function selectRequestCountsByTypeAndStatus(): Promise<RequestCountByTypeAndStatus[]> {
  return db
    .select({ type: aprRequests.type, status: aprRequests.status, n: sql<number>`count(*)::int` })
    .from(aprRequests)
    .where(notInArray(aprRequests.status, ["draft", "historical"]))
    .groupBy(aprRequests.type, aprRequests.status);
}

/** A pending request as the overview lists it: who raised it and, from its step, who it waits for. */
export type PendingRequestOverviewRow = {
  id: string;
  requestNo: string | null;
  kind: AprRequestType;
  requester: string;
  amountPaise: number | null;
  requestedAt: Date;
  waitingFor: string | null;
};

/**
 * The ten newest pending requests (any type), each with the name of the approver of its pending step.
 *
 * @original admin-overview.ts approvalsOverview (the `waiting` query)
 * ```ts
 *     db
 *       .select({
 *         id: aprRequests.id, requestNo: aprRequests.requestNo, kind: aprRequests.type, requester: aprRequests.requesterName, amountPaise: aprRequests.amountPaise, requestedAt: aprRequests.requestedAt,
 *         waitingFor: sql<string | null>`(select s.approver_name from apr_request_steps s where s.request_id = ${aprRequests.id} and s.status = 'pending' limit 1)`,
 *       })
 *       .from(aprRequests)
 *       .where(eq(aprRequests.status, "pending"))
 *       .orderBy(desc(aprRequests.requestedAt))
 *       .limit(10),
 *   ]);
 * ```
 */
export async function selectLatestPendingRequests(): Promise<PendingRequestOverviewRow[]> {
  return db
    .select({
      id: aprRequests.id, requestNo: aprRequests.requestNo, kind: aprRequests.type, requester: aprRequests.requesterName, amountPaise: aprRequests.amountPaise, requestedAt: aprRequests.requestedAt,
      waitingFor: sql<string | null>`(select s.approver_name from apr_request_steps s where s.request_id = ${aprRequests.id} and s.status = 'pending' limit 1)`,
    })
    .from(aprRequests)
    .where(eq(aprRequests.status, "pending"))
    .orderBy(desc(aprRequests.requestedAt))
    .limit(10);
}
