import "server-only";
import { cache } from "react";
import type { AprRequest, AprRequestStatus, AprRequestStep, AprRequestType, BudgetDetails } from "./types";
import { activeVersion, budgetBalance, budgetIdOf, deleteConfirmText, expenseLinesOf, incomeLinesOf, linesTotal, vendorLinesOf, revisionBase, revisionBlocker, waitingRevision, type BudgetBalance, type BudgetLine } from "./budget";
import { canDeleteBudgets } from "./budget-delete";
import { watchRules } from "./watchers";
import { rulesMatch, type WatchRule } from "./watching";
import { splitBranch } from "./expense-branch";
import { decisionMode, type DecisionMode } from "./calc";
import { REVIEW_KEYS, isDgOnly, type ReviewItem, type ReviewKey } from "./approvals.manifest";
import { avatarsByIds, hasAnyRole, type ApprovalsUser } from "./host-adapter";
import { historicalView, type HistoricalView } from "./historical/view";
import type { SortKey } from "./list-params";
import * as store from "./store/request-reads";
import * as detailStore from "./store/request-detail";

/** Who may see every request: viewers, Approvals admins and the DG. (An admin can also change masters, but never decides.) */
const sees = {
  all: (u: ApprovalsUser) => hasAnyRole(u, ["viewer", "approvals_admin", "dg"]),
};

/*
 * watchedByRules (the SQL: the requests a person's watching rules match: an HR or Budget rule all of its type; an Expenditure rule both
 * expense types, of one expense category or (no category) of all; a rule by user every request that person submitted, of any type; one OR,
 * nothing when they have no rules) is realised by the store, from the `rules` that `visibility` carries (see store/request-reads.ts).
 */

/**
 * Who may see a request: the people who oversee everything, the person who raised it, anyone who is (or was) one of its approvers, and the
 * watchers whose rules match it (read only). Everyone else gets nothing back, as if it did not exist. Drafts are never visible. `rules`: this
 * person's watching rules (watchRules).
 *
 * A historical ticket (imported, status "historical") has no approvers, so it follows its form's rule instead: the HR Admin, who is the first
 * approver of every live HR request, sees the historical HR tickets, and the Expense Admin the historical expenditures. Neither sees the
 * other's, so HR records are never shown through expense permissions.
 *
 * Here it is the rule's parameters (the SQL is in the store, see RequestVisibility): the person, their rules, and whether they oversee all.
 */
function visibility(user: ApprovalsUser, rules: readonly WatchRule[]): store.RequestVisibility {
  return { user, rules, seesAll: sees.all(user) };
}

/* ---------------------------------------------------------------- lists */

export type ListFilter = {
  types?: AprRequestType[];
  statuses?: AprRequestStatus[];
  q?: string;
  /** Inclusive dates, "2026-10-14", read as Indian time. */
  from?: string;
  to?: string;
  categoryId?: string;
  branchId?: string;
  /** Only requests this person raised. */
  mine?: boolean;
  /** Only requests currently waiting for this person. */
  waitingForMe?: boolean;
  /** Only requests this person has already approved or rejected. */
  decidedByMe?: boolean;
  /** Only requests this person recommended onward (their step approved, and the request has a later step). */
  recommendedByMe?: boolean;
  /** Only requests this person rejected. */
  rejectedByMe?: boolean;
  /** Only requests this person approved at some step. */
  approvedByMe?: boolean;
  /** Only requests that have reached this person's step (waiting for them, or already decided by them). */
  reachedMe?: boolean;
  /** Only requests submitted by this person (the "Submitted by" filter of All Approvals). */
  requesterId?: string;
  /** Only requests this person's watching rules match (All Approvals), whatever else they may see. */
  watchedOnly?: boolean;
  sort?: SortKey;
  dir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type RequestRow = {
  id: string;
  requestNo: string | null;
  type: AprRequestType;
  status: AprRequestStatus;
  name: string;
  /** Who submitted it, and their profile photo (none: their initials show). */
  requesterUserId: string;
  avatarUrl: string | null;
  categoryName: string | null;
  branchName: string | null;
  amountPaise: number | null;
  requestedAt: Date;
  decidedAt: Date | null;
  approverName: string | null;
  overBudget: boolean;
  vendorName: string | null;
  taxInvoiceDate: string | null;
  /** Which step it is at, of how many: a decision before the last one is a recommendation. */
  currentStep: number;
  totalSteps: number;
  /** Waiting for the person asking, so Approve and Reject can be shown on the row. */
  mineToDecide: boolean;
  /** A historical ticket's status in the system it was imported from ("Recommend"); null for a live request. */
  sourceStatus: string | null;
  /** A historical ticket whose source has no request date: requestedAt is only what it is listed by. */
  requestDateMissing: boolean;
};

/*
 * The Category, Branch and Approver columns, the sort map (SORT_SQL) and the filters' SQL live in the store (store/request-reads.ts, quoted
 * there in full): they are database expressions. What stays here is the pure part, below: Indian-time dates and the LIKE escaping.
 */

const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * A list's conditions: the visibility rule and the filter, with the pure parts worked out here (the search text trimmed and escaped, the
 * dates read as Indian time, the end date made exclusive). The store turns it into the WHERE of the original `conditions`.
 */
function conditions(user: ApprovalsUser, f: ListFilter, rules: readonly WatchRule[]): store.ListConditions {
  const needle = f.q?.trim();
  const toExclusive = f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to) ? new Date(istStart(f.to).getTime() + 86400000) : undefined;
  return {
    visibility: visibility(user, rules),
    filter: f,
    needlePattern: needle ? `%${likeEscape(needle)}%` : undefined,
    from: f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from) ? istStart(f.from) : undefined,
    toExclusive,
  };
}

/** One request-sized page of the list, plus the total for the pager. All filtering, sorting and paging happens in the database. */
export async function listRequests(user: ApprovalsUser, f: ListFilter = {}): Promise<{ rows: RequestRow[]; total: number; page: number; pageSize: number }> {
  const pageSize = Math.min(Math.max(f.pageSize ?? 25, 1), 200);
  const page = Math.max(f.page ?? 1, 1);
  const where = conditions(user, f, await watchRules(user.id));
  const sort: SortKey = f.sort ?? "requestedAt";
  const dir = (f.dir ?? "desc") === "asc" ? "asc" : "desc";

  const [rows, total] = await Promise.all([
    store.selectRequestRows(where, sort, dir, page, pageSize),
    store.countRequestRows(where),
  ]);
  // The submitters' photos, in one read for the page's rows.
  const avatars = await avatarsByIds(rows.map((r) => r.requesterUserId));
  return { rows: rows.map((r) => ({ ...r, avatarUrl: avatars.get(r.requesterUserId) ?? null })), total, page, pageSize };
}

/** The people who submitted the requests a list shows (for its "Submitted by" filter), by name. */
export async function listSubmitters(user: ApprovalsUser, f: ListFilter): Promise<{ id: string; name: string }[]> {
  const where = conditions(user, { ...f, requesterId: undefined }, await watchRules(user.id));
  const rows = await store.selectRequestSubmitters(where);
  // One entry per person (their name as on their latest request wins; names rarely change).
  const byId = new Map<string, string>();
  for (const r of rows) if (r.id) byId.set(r.id, r.name);
  return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * How many requests each filter matches (for the sidebar), all in ONE query: one count per filter, with the same joins and conditions as
 * listRequests, so each number always matches its list.
 */
export async function countRequests(user: ApprovalsUser, filters: ListFilter[]): Promise<number[]> {
  if (!filters.length) return [];
  const rules = await watchRules(user.id);
  const row = await store.countRequestsPerFilter(visibility(user, rules), filters.map((f) => conditions(user, f, rules)));
  return filters.map((_, i) => Number(row?.[`n${i}`] ?? 0));
}

export type DecisionRow = { id: string; requestNo: string | null; type: AprRequestType; name: string; action: "approved" | "rejected"; actedAt: Date | null };

/**
 * The requests this person approved or rejected (the sidebar's "My Approvals"), newest decision first, one row per request with their own
 * latest decision on it. Filtered as `decidedByMe`, so the sidebar's count of that filter always matches.
 */
export async function listMyDecisions(user: ApprovalsUser, page: number, pageSize: number): Promise<{ rows: DecisionRow[]; total: number }> {
  const where = conditions(user, { decidedByMe: true }, await watchRules(user.id));
  const [rows, total] = await Promise.all([
    store.selectMyDecisionRows(where, page, pageSize),
    store.countMyDecisionRows(where),
  ]);
  return { rows, total };
}

/**
 * The places an approver works under Approval System, with how many requests wait for them in each: HR for the HR Admin, Expenditure for the
 * Expense Admin (from their role in the hub); people who oversee everything (viewers, the Approvals admin) get both. A person who approves
 * nothing and oversees nothing gets none. Asked once per request: the layout and the page share the answer.
 */
export const reviewItemsFor = cache(async (user: ApprovalsUser): Promise<ReviewItem[]> => {
  const oversees = hasAnyRole(user, ["viewer", "approvals_admin"]);
  const [waiting, budgets] = await Promise.all([
    store.selectWaitingCountsByType(user.id),
    // Budget is the place of anyone a budget was ever sent to (the requester picks the approver, so it can be anybody in the hub): it stays
    // after they have decided, so their Approved and Rejected lists can still be opened.
    store.userHasBudgetStep(user.id),
  ]);
  const named = new Set(user.place ? [user.place] : []);
  const keyOf = (t: AprRequestType): ReviewKey => (t === "hr" ? "hr" : t === "budget" ? "budget" : "expenditure");
  const count = (k: ReviewKey) => waiting.filter((w) => keyOf(w.type) === k).reduce((a, w) => a + w.n, 0);
  const budgetPlace = oversees || budgets || count("budget") > 0;
  // The Director General has one place, what was recommended to them, with a tab each for HR and Expenditure; and Budget, like anyone, when
  // a budget was sent to them.
  if (isDgOnly(user.roles)) {
    const counts = { hr: count("hr"), expenditure: count("expenditure") };
    return [{ key: "recommendation", waiting: counts.hr + counts.expenditure, counts }, ...(budgetPlace ? [{ key: "budget" as const, waiting: count("budget") }] : [])];
  }
  return REVIEW_KEYS.filter((k) => (k === "budget" ? budgetPlace : oversees || named.has(k) || count(k) > 0)).map((key) => ({ key, waiting: count(key) }));
});

/** How many requests are waiting for this person (all places together); for the count on the Approval System's card on the home page. */
export async function waitingCount(userId: string): Promise<number> {
  return store.countWaitingFor(userId);
}

/* ---------------------------------------------------------------- one request */

export type StepRow = { stepNo: number; stepLabel: string; approverName: string; status: "waiting" | "pending" | "approved" | "rejected" | "skipped" | "returned"; comment: string | null; decidedAt: Date | null };
/** The budget a request was raised with: the two figures the requester typed (allocated and used), and what follows from them. */
type BudgetView = { allocatedPaise: number | null; usedPaise: number | null; availablePaise: number | null; afterPaise: number | null };
const budgetOf = (d: { budgetAllocatedPaise: number | null; budgetAvailablePaise: number | null; budgetRemainingPaise: number | null }): BudgetView => ({
  allocatedPaise: d.budgetAllocatedPaise,
  usedPaise: d.budgetAllocatedPaise != null && d.budgetAvailablePaise != null ? d.budgetAllocatedPaise - d.budgetAvailablePaise : null,
  availablePaise: d.budgetAvailablePaise, afterPaise: d.budgetRemainingPaise,
});
export type EventRow = { id: number; action: string; stepNo: number | null; actorName: string; comment: string | null; fromStatus: string | null; toStatus: string | null; createdAt: Date };
export type AttachmentRow = { id: string; slot: string; fileName: string; size: number; mime: string };

export type RequestDetail = {
  id: string;
  requestNo: string | null;
  type: AprRequestType;
  status: AprRequestStatus;
  requesterUserId: string;
  requesterName: string;
  /** The submitter's profile photo, if they have one. */
  requesterAvatarUrl: string | null;
  requesterEmail: string;
  requestedAt: Date;
  financialYear: string | null;
  amountPaise: number | null;
  overBudget: boolean;
  decidedAt: Date | null;
  decisionComment: string | null;
  currentApproverUserId: string | null;
  /** The answers to the extra fields the Support Admin added to the form, with the name each had when it was answered. */
  custom: { label: string; value: string }[];
  hr: { firstName: string; lastName: string; categoryName: string; description: string | null; budget: BudgetView | null } | null;
  expenditure: {
    categoryId: string;
    categoryName: string;
    branchName: string | null;
    nature: string | null;
    vendorName: string | null;
    expenseDate: string | null;
    taxInvoiceDate: string | null;
    publicationType: string | null;
    publication: string | null;
    budget: BudgetView;
  } | null;
  /** Budget requests: the event, its money, and the budget's whole history (the original and every revision). */
  budget: BudgetRequestView | null;
  steps: StepRow[];
  events: EventRow[];
  attachments: AttachmentRow[];
  /** While the request is returned: who sent it back and what they asked to be corrected. */
  returned: { byName: string; comment: string | null; at: Date | null } | null;
  /** A ticket imported from an older approval system: what it keeps from there (read-only, never part of the live workflow). */
  historical: HistoricalView | null;
  /**
   * Whether this person sees it only through their watching rules (they did not raise it and are not one of its approvers): view only, they
   * read, print and export it, and decide nothing.
   */
  watching: boolean;
  can: {
    decide: boolean;
    withdraw: boolean;
    /** The person who raised a returned request may correct it and send it back. */
    edit: boolean;
    /** What this person's "approve" means: recommend it to the next approver, give the final decision after someone recommended it, or approve a one-step request. */
    mode: DecisionMode;
  };
};

/** One version of a budget, for its history: the original or a revision. */
export type BudgetHistoryRow = {
  id: string;
  requestNo: string | null;
  revisionNo: number | null;
  amountPaise: number | null;
  status: AprRequestStatus;
  submittedAt: Date;
  decidedAt: Date | null;
  reason: string | null;
  /** Who approved or rejected it, or while it waits, who it waits for. */
  approverName: string | null;
  /** Whether this person may open that version's own page. */
  canOpen: boolean;
  /** That version's own figures, as it was sent: for "View details" in the history. */
  figures: BudgetFigures;
};
/** A version's event and money, worked out from its stored details. */
export type BudgetFigures = {
  details: BudgetDetails;
  incomeLines: BudgetLine[];
  expenseLines: BudgetLine[];
  vendorLines: BudgetLine[];
  totalIncomePaise: number;
  totalExpensePaise: number;
  totalVendorPaise: number;
  balance: BudgetBalance;
};
function figuresOf(d: BudgetDetails): BudgetFigures {
  const [incomeLines, expenseLines, vendorLines] = [incomeLinesOf(d), expenseLinesOf(d), vendorLinesOf(d)];
  const [totalIncomePaise, totalExpensePaise, totalVendorPaise] = [linesTotal(incomeLines), linesTotal(expenseLines), linesTotal(vendorLines)];
  return { details: d, incomeLines, expenseLines, vendorLines, totalIncomePaise, totalExpensePaise, totalVendorPaise, balance: budgetBalance(totalIncomePaise, totalExpensePaise + totalVendorPaise) };
}
export type BudgetRequestView = {
  details: BudgetDetails;
  revisionNo: number | null;
  incomeLines: BudgetLine[];
  expenseLines: BudgetLine[];
  vendorLines: BudgetLine[];
  totalIncomePaise: number;
  totalExpensePaise: number;
  totalVendorPaise: number;
  /** Total income against total expense plus total vendor amount: a surplus, a deficit, or balanced. */
  balance: BudgetBalance;
  /** The original first, then each revision in order. */
  history: BudgetHistoryRow[];
  /** The version in force (the latest approved), or null while none is approved. */
  activeId: string | null;
  /** The original budget's request, which a revision is asked for from. */
  originalId: string;
  /** The answers this version gave to the Budget form's extra fields, by field key (for a revision to start from). */
  customByKey: Record<string, string>;
  /** The approver the current version went to, for the revision form to start with. */
  approverUserId: string | null;
  /** Whether this person may ask for a revision now, and if not, why (null reason: not theirs to revise). */
  canRevise: boolean;
  reviseBlocked: string | null;
  /** The revision now waiting for approval, which a new revision would replace (null when none waits). */
  waitingRevisionNo: number | null;
  /** The version a revision starts from: the latest one still standing. */
  baseId: string | null;
  /** Whether this person may delete the whole budget (the Support Admin and the Super Admin), and what they type to confirm it. */
  canDelete: boolean;
  deleteConfirm: string;
  /** The budget's ID (the same for every version), or null while it has none. */
  budgetId: string | null;
};

/** The budget section of a budget request: its own figures and its history, with what this person may open and do. */
async function budgetViewOf(req: AprRequest, user: ApprovalsUser, steps: AprRequestStep[]): Promise<BudgetRequestView | null> {
  if (req.type !== "budget" || !req.budgetDetails) return null;
  const originalId = req.parentRequestId ?? req.id;
  // (The chain of versions, `id = originalId or parent_request_id = originalId` with drafts left out, is read by the store.)
  const rules = await watchRules(user.id);
  const [versions, visibleRows] = await Promise.all([
    detailStore.selectBudgetVersions(originalId),
    detailStore.selectVisibleBudgetChainIds(originalId, visibility(user, rules)),
  ]);
  // Each version has one step (a budget has one approver): who decided it, or who it waits for.
  const versionSteps = versions.length ? await detailStore.selectStepApproverNames(versions.map((v) => v.id)) : [];
  const approverOf = new Map(versionSteps.map((x) => [x.requestId, x.approverName]));
  const visible = new Set(visibleRows.map((v) => v.id));
  const original = versions.find((v) => v.id === originalId);
  const active = activeVersion(versions);
  const blocked = original ? revisionBlocker(original, versions, user.id) : "This budget cannot be revised.";
  const waiting = waitingRevision(versions);
  const mineToRevise = original?.requesterUserId === user.id;
  const { details: d, ...own } = figuresOf(req.budgetDetails);
  return {
    details: d,
    revisionNo: req.revisionNo,
    ...own,
    history: versions.filter((v) => v.details).map((v) => ({
      id: v.id, requestNo: v.requestNo, revisionNo: v.revisionNo, amountPaise: v.amountPaise, status: v.status, submittedAt: v.requestedAt, decidedAt: v.decidedAt,
      reason: v.details?.revisionReason ?? null, approverName: approverOf.get(v.id) ?? null, canOpen: visible.has(v.id), figures: figuresOf(v.details!),
    })),
    waitingRevisionNo: waiting?.revisionNo ?? null,
    baseId: revisionBase(versions)?.id ?? null,
    canDelete: canDeleteBudgets(user),
    deleteConfirm: deleteConfirmText(original?.requestNo ? budgetIdOf(original.requestNo) : null, original?.details?.eventName ?? d.eventName),
    budgetId: original?.requestNo ? budgetIdOf(original.requestNo) : null,
    activeId: active?.id ?? null,
    originalId,
    customByKey: Object.fromEntries((req.customValues ?? []).map((c) => [c.key, c.value])),
    approverUserId: steps[0]?.approverUserId ?? null,
    canRevise: !blocked,
    reviseBlocked: mineToRevise ? blocked : null,
  };
}

export const canSeeRequest = async (user: ApprovalsUser, requestId: string): Promise<boolean> =>
  detailStore.requestVisibleTo(requestId, visibility(user, await watchRules(user.id)));

/** Everything the detail page shows, or null when the request does not exist or this person may not see it. */
export async function getRequestDetail(requestId: string, user: ApprovalsUser): Promise<RequestDetail | null> {
  const rules = await watchRules(user.id);
  const req = await detailStore.selectVisibleRequest(requestId, visibility(user, rules));
  if (!req) return null;

  const [hrRow, exp, steps, events, attachments] = await Promise.all([
    detailStore.selectHrDetailWithCategory(requestId),
    detailStore.selectExpenditureDetailWithCategory(requestId),
    detailStore.selectRequestSteps(requestId),
    detailStore.selectRequestEvents(requestId),
    detailStore.selectRequestAttachments(requestId),
  ]);

  let expenditure: RequestDetail["expenditure"] = null;
  if (exp) {
    const [type, pub] = await Promise.all([
      exp.d.publicationTypeId ? detailStore.selectPublicationTypeName(exp.d.publicationTypeId) : null,
      exp.d.publicationId ? detailStore.selectPublicationName(exp.d.publicationId) : null,
    ]);
    expenditure = {
      // The hub branch of an Administrative expense; an old request keeps the branch it was raised with.
      categoryId: exp.d.categoryId, categoryName: exp.categoryName, branchName: splitBranch(req.customValues).branch?.name ?? exp.branchName, nature: exp.d.natureOfExpenditure, vendorName: exp.d.vendorName,
      expenseDate: exp.d.expenseDate, taxInvoiceDate: exp.d.taxInvoiceDate, publicationType: type, publication: pub,
      budget: budgetOf(exp.d),
    };
  }

  // An HR request that carries an amount has a budget too, shown the same way.
  let hr: RequestDetail["hr"] = null;
  if (hrRow) {
    const d = hrRow.d;
    hr = { firstName: d.firstName, lastName: d.lastName, categoryName: hrRow.categoryName, description: d.description, budget: d.budgetAllocatedPaise != null ? budgetOf(d) : null };
  }

  const [budget, historical, avatars] = await Promise.all([
    budgetViewOf(req, user, steps),
    req.status === "historical" ? historicalView(requestId, hasAnyRole(user, ["approvals_admin"])) : Promise.resolve(null),
    avatarsByIds([req.requesterUserId]),
  ]);
  const pending = req.status === "pending";
  const returnedStep = req.status === "returned" ? steps.find((x) => x.stepNo === req.currentStep && x.status === "returned") : undefined;
  const mine = pending && req.currentApproverUserId === user.id && req.requesterUserId !== user.id;
  const involved = req.requesterUserId === user.id || steps.some((x) => x.approverUserId === user.id);
  const watching = !involved && rulesMatch(rules, req.type, exp?.d.categoryId ?? null, req.requesterUserId);
  return {
    id: req.id, requestNo: req.requestNo, type: req.type, status: req.status, requesterUserId: req.requesterUserId, requesterName: req.requesterName, requesterAvatarUrl: avatars.get(req.requesterUserId) ?? null,
    requesterEmail: req.requesterEmail, requestedAt: req.requestedAt, financialYear: req.financialYear, amountPaise: req.amountPaise, overBudget: req.overBudget,
    decidedAt: req.decidedAt, decisionComment: req.decisionComment, currentApproverUserId: req.currentApproverUserId,
    custom: splitBranch(req.customValues).rest.map((c) => ({ label: c.label, value: c.value })),
    hr, expenditure, budget, steps, events, attachments,
    returned: returnedStep ? { byName: returnedStep.approverName, comment: returnedStep.comment, at: returnedStep.decidedAt } : null,
    historical,
    watching,
    can: {
      decide: mine,
      withdraw: (pending || req.status === "returned") && req.requesterUserId === user.id,
      edit: req.status === "returned" && req.requesterUserId === user.id,
      mode: decisionMode(req.currentStep, req.totalSteps),
    },
  };
}

/** Who may download an attachment: the same people who may see its request. Returns the stored file's id, or null. */
export async function attachmentForDownload(user: ApprovalsUser, attachmentId: string): Promise<{ storageKey: string; fileName: string; mime: string } | null> {
  const a = await detailStore.selectAttachmentById(attachmentId);
  if (!a || !(await canSeeRequest(user, a.requestId))) return null;
  return { storageKey: a.storageKey, fileName: a.fileName, mime: a.mime };
}

/** The values a returned request's correction form opens with: the raw choices (ids) behind what the detail page shows in words. */
export type EditValues = {
  type: AprRequestType;
  requestNo: string | null;
  requesterName: string;
  requesterEmail: string;
  requestedAt: Date;
  amountPaise: number | null;
  hr: { firstName: string; lastName: string; hrCategoryId: string; description: string | null; budget: BudgetView | null } | null;
  expenditure: {
    categoryId: string; branchId: string | null; hubBranchId: string | null; nature: string | null; vendorName: string | null; expenseDate: string | null; taxInvoiceDate: string | null;
    publicationTypeId: string | null; publicationId: string | null; budget: BudgetView;
  } | null;
  attachments: AttachmentRow[];
  /** The answers to the extra fields, by field key. */
  custom: Record<string, string>;
  returnedBy: string | null;
  returnComment: string | null;
};

/** Null unless the request is returned and this person is the one who raised it: nobody else may open the correction form. */
export async function getEditValues(requestId: string, user: ApprovalsUser): Promise<EditValues | null> {
  const req = await detailStore.selectReturnedRequestOf(requestId, user.id);
  if (!req) return null;
  const [hr, exp, step, attachments] = await Promise.all([
    detailStore.selectHrDetails(requestId),
    detailStore.selectExpenditureDetails(requestId),
    detailStore.selectRequestStepAt(requestId, req.currentStep),
    detailStore.selectRequestAttachments(requestId),
  ]);
  return {
    type: req.type, requestNo: req.requestNo, requesterName: req.requesterName, requesterEmail: req.requesterEmail, requestedAt: req.requestedAt, amountPaise: req.amountPaise,
    hr: hr ? { firstName: hr.firstName, lastName: hr.lastName, hrCategoryId: hr.hrCategoryId, description: hr.description, budget: hr.budgetAllocatedPaise != null ? budgetOf(hr) : null } : null,
    expenditure: exp
      ? {
          categoryId: exp.categoryId, branchId: exp.branchId, hubBranchId: splitBranch(req.customValues).branch?.id || null, nature: exp.natureOfExpenditure, vendorName: exp.vendorName, expenseDate: exp.expenseDate, taxInvoiceDate: exp.taxInvoiceDate,
          publicationTypeId: exp.publicationTypeId, publicationId: exp.publicationId, budget: budgetOf(exp),
        }
      : null,
    attachments: attachments.map((a) => ({ id: a.id, slot: a.slot, fileName: a.fileName, size: a.size, mime: a.mime })),
    custom: Object.fromEntries(splitBranch(req.customValues).rest.map((c) => [c.key, c.value])),
    returnedBy: step?.approverName ?? null,
    returnComment: step?.comment ?? null,
  };
}
