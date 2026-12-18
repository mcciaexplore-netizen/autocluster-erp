import "server-only";
import type {
  AprAttachment, AprAttachmentSlot, AprBranch, AprCategory, AprEventAction, AprHrCategory, AprPublication, AprRequest, AprRequestStatus,
  AprRequestStep, AprRequestType, BudgetDetails, CustomValue,
} from "../types";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  aprApprovalEvents, aprAttachments, aprBranches, aprCategories, aprCounters, aprExpenditureDetails, aprHrCategories, aprHrDetails, aprPublications,
  aprRequests, aprRequestSteps, db,
} from "./db";

/**
 * Store: everything lib/approvals/requests.ts reads and writes (tables `apr_requests`, `apr_request_steps`, `apr_hr_details`,
 * `apr_expenditure_details`, `apr_attachments`, `apr_approval_events`, `apr_counters`, plus the masters it checks a form against).
 * Each function runs the original App Hub query (its @original block) against the ERP database (./db).
 *
 * Two rules of the original flows that this implementation keeps:
 *  - The database driver of the App Hub has no multi-statement transactions. Each flow is ordered to be safe on its own: a new request is
 *    written as a "draft" nobody can see and flips to "pending" in its last write; a decision is claimed by one conditional update on
 *    the approver's step (only the first of two simultaneous clicks gets a row back). The conditional updates below return the rows they
 *    changed (`{ id }[]`) so the service code can tell "nothing changed" (an empty array) from success.
 *  - Unique violations are reported with the Postgres error code 23505 (the service code looks at `code` or `cause.code`).
 */

/* ---------------------------------------------------------------- shapes of what is written */

/** The columns the original gave a new request row (`insert(aprRequests).values(...)`); the rest take the table's defaults. */
export type NewDraftRequest = {
  type: AprRequestType;
  status: "draft";
  requesterUserId: string;
  requesterName: string;
  requesterEmail: string;
  requestedAt: Date;
  financialYear: string;
  currentStep: number;
  totalSteps: number;
  amountPaise: number | null;
  overBudget: boolean;
  customValues: CustomValue[];
  budgetDetails: BudgetDetails | null;
  parentRequestId: string | null;
  revisionNo: number | null;
};

/** The columns of an HR request's details (`apr_hr_details`) besides its request id. */
export type HrDetailsValues = {
  firstName: string;
  lastName: string;
  hrCategoryId: string;
  description: string | null;
  branchId: null;
  budgetCategoryId: null;
  budgetAllocatedPaise: null;
  budgetAvailablePaise: null;
  budgetRemainingPaise: null;
};

/** The columns of an expenditure's details (`apr_expenditure_details`) besides its request id. */
export type ExpenditureDetailsValues = {
  categoryId: string;
  branchId: string | null;
  natureOfExpenditure: string | null;
  vendorName: string | null;
  budgetAllocatedPaise: null;
  budgetAvailablePaise: null;
  budgetRemainingPaise: null;
  differencePaise: null;
  taxInvoiceDate: string | null;
  expenseDate: string | null;
  publicationTypeId: string | null;
  publicationId: string | null;
};

/** A step of the plan a request is created with (the first is "pending", the others "waiting"). */
export type NewRequestStep = {
  requestId: string;
  stepNo: number;
  stepLabel: string;
  approverUserId: string;
  approverName: string;
  status: "pending" | "waiting";
  assignedAt: Date | null;
};

export type NewAttachment = {
  requestId: string;
  slot: AprAttachmentSlot;
  fileName: string;
  mime: string;
  size: number;
  storageKey: string;
  uploadedBy: string;
};

/** A row of the request's history (`apr_approval_events`); the id and the time are the table's. */
export type NewApprovalEvent = {
  requestId: string;
  action: AprEventAction;
  stepNo?: number | null;
  actorUserId?: string | null;
  actorName: string;
  fromStatus?: AprRequestStatus | null;
  toStatus?: AprRequestStatus | null;
  comment?: string | null;
};

/** One version of a budget (the original or a revision), as reviseBudget reads them. */
export type BudgetVersionRow = {
  id: string;
  revisionNo: number | null;
  status: AprRequestStatus;
  details: BudgetDetails | null;
  requestNo: string | null;
  approverUserId: string | null;
};

/** What recordViewed needs of a request. */
export type RequestViewState = { status: AprRequestStatus; approver: string | null; step: number };

/* ---------------------------------------------------------------- masters a form is checked against */

/**
 * One HR category (apr_hr_categories), or null when there is none with that id.
 *
 * @original requests.ts submitHrRequest, resubmitRequest
 * ```ts
 * const [category] = await db.select().from(aprHrCategories).where(eq(aprHrCategories.id, input.hrCategoryId));
 * ```
 */
export async function getHrCategory(id: string): Promise<AprHrCategory | null> {
  const [category] = await db.select().from(aprHrCategories).where(eq(aprHrCategories.id, id));
  return category ?? null;
}

/**
 * One expense category (apr_categories), or null when there is none with that id.
 *
 * @original requests.ts prepareExpenditure
 * ```ts
 * db.select().from(aprCategories).where(eq(aprCategories.id, input.categoryId))
 * ```
 */
export async function getCategory(id: string): Promise<AprCategory | null> {
  const [category] = await db.select().from(aprCategories).where(eq(aprCategories.id, id));
  return category ?? null;
}

/**
 * One branch of the Approval System (apr_branches), or null when there is none with that id. Only asked for when the form names a branch.
 *
 * @original requests.ts prepareExpenditure
 * ```ts
 * input.branchId ? db.select().from(aprBranches).where(eq(aprBranches.id, input.branchId)) : Promise.resolve([])
 * ```
 */
export async function getBranch(id: string): Promise<AprBranch | null> {
  const [branch] = await db.select().from(aprBranches).where(eq(aprBranches.id, id));
  return branch ?? null;
}

/**
 * One publication (apr_publications), or null when there is none with that id.
 *
 * @original requests.ts prepareExpenditure
 * ```ts
 * const [pub] = await db.select().from(aprPublications).where(eq(aprPublications.id, small.publicationId));
 * ```
 */
export async function getPublication(id: string): Promise<AprPublication | null> {
  const [pub] = await db.select().from(aprPublications).where(eq(aprPublications.id, id));
  return pub ?? null;
}

/* ---------------------------------------------------------------- numbering */

/**
 * The next number of a prefix and financial year (counter key "EXP-2026-27"): ONE ATOMIC STATEMENT, so two requests never get the same
 * number. The first use of a key answers 1.
 *
 * @original requests.ts nextSerial
 * ```ts
 * const [row] = await db
 *   .insert(aprCounters)
 *   .values({ key: `${prefix}-${financialYear}`, lastValue: 1 })
 *   .onConflictDoUpdate({ target: aprCounters.key, set: { lastValue: sql`${aprCounters.lastValue} + 1` } })
 *   .returning({ n: aprCounters.lastValue });
 * return row?.n ?? 1;
 * ```
 */
export async function nextCounterValue(key: string): Promise<number> {
  const [row] = await db
    .insert(aprCounters)
    .values({ key, lastValue: 1 })
    .onConflictDoUpdate({ target: aprCounters.key, set: { lastValue: sql`${aprCounters.lastValue} + 1` } })
    .returning({ n: aprCounters.lastValue });
  return row?.n ?? 1;
}

/* ---------------------------------------------------------------- creating a request (createRequest) */

/**
 * Writes a new request as a "draft" (nobody can see a draft) and returns its id. A unique violation (code 23505) means a second open
 * revision of the same budget was sent at the same moment (one open revision per budget, one row per revision number).
 *
 * @original requests.ts createRequest
 * ```ts
 * [draft] = await db
 *   .insert(aprRequests)
 *   .values({
 *     type: p.type, status: "draft", requesterUserId: actor.id, requesterName: p.requesterName, requesterEmail: p.requesterEmail,
 *     requestedAt: p.requestedAt, financialYear: fy, currentStep: 0, totalSteps: plan.steps.length, amountPaise: p.amountPaise, overBudget: p.overBudget,
 *     customValues: p.customValues, budgetDetails: p.budgetDetails ?? null,
 *     parentRequestId: p.revisionOf?.parentRequestId ?? null, revisionNo: p.revisionOf?.revisionNo ?? null,
 *   })
 *   .returning({ id: aprRequests.id });
 * ```
 */
export async function insertDraftRequest(values: NewDraftRequest): Promise<{ id: string }> {
  const [draft] = await db.insert(aprRequests).values(values).returning({ id: aprRequests.id });
  return draft;
}

/**
 * Writes the details row of an HR request.
 *
 * @original requests.ts submitHrRequest
 * ```ts
 * await db.insert(aprHrDetails).values({ requestId, ...hrDetailsValues(input) });
 * ```
 */
export async function insertHrDetails(requestId: string, values: HrDetailsValues): Promise<void> {
  await db.insert(aprHrDetails).values({ requestId, ...values });
}

/**
 * Writes the details row of an expenditure.
 *
 * @original requests.ts submitExpenditure
 * ```ts
 * await db.insert(aprExpenditureDetails).values({ requestId, ...expenditureDetailsValues(input, small) });
 * ```
 */
export async function insertExpenditureDetails(requestId: string, values: ExpenditureDetailsValues): Promise<void> {
  await db.insert(aprExpenditureDetails).values({ requestId, ...values });
}

/**
 * Writes the steps of a new request's plan.
 *
 * @original requests.ts createRequest
 * ```ts
 * await db.insert(aprRequestSteps).values(plan.steps.map((s, i) => ({
 *   requestId: draft.id, stepNo: s.stepNo, stepLabel: s.stepLabel, approverUserId: s.approverUserId,
 *   approverName: approvers.get(s.approverUserId)!.name, status: i === 0 ? ("pending" as const) : ("waiting" as const), assignedAt: i === 0 ? new Date() : null,
 * })));
 * ```
 */
export async function insertRequestSteps(rows: NewRequestStep[]): Promise<void> {
  if (!rows.length) return;
  await db.insert(aprRequestSteps).values(rows);
}

/**
 * Writes attachment rows (a request's files, with the details of the uploaded file each one points at).
 *
 * @original requests.ts createRequest, resubmitRequest
 * ```ts
 * await db.insert(aprAttachments).values(p.files.map((f) => {
 *   const meta = stored.get(f.fileId)!;
 *   return { requestId: draft.id, slot: f.slot, fileName: meta.fileName, mime: meta.mime, size: meta.size, storageKey: meta.id, uploadedBy: actor.id };
 * }));
 * ```
 */
export async function insertAttachments(rows: NewAttachment[]): Promise<void> {
  if (!rows.length) return;
  await db.insert(aprAttachments).values(rows);
}

/**
 * THE LAST WRITE of a new request: the draft becomes "pending", gets its number and its first approver. Only a row that is still a
 * "draft" is changed; an empty answer means nothing was flipped.
 *
 * @original requests.ts createRequest
 * ```ts
 * const flipped = await db
 *   .update(aprRequests)
 *   .set({ status: "pending", requestNo, currentStep: 1, currentApproverUserId: first.approverUserId, updatedAt: new Date() })
 *   .where(and(eq(aprRequests.id, draft.id), eq(aprRequests.status, "draft")))
 *   .returning({ id: aprRequests.id });
 * ```
 */
export async function flipDraftToPending(
  requestId: string,
  set: { requestNo: string | null; currentApproverUserId: string; updatedAt: Date },
): Promise<{ id: string }[]> {
  return db
    .update(aprRequests)
    .set({ status: "pending", requestNo: set.requestNo, currentStep: 1, currentApproverUserId: set.currentApproverUserId, updatedAt: set.updatedAt })
    .where(and(eq(aprRequests.id, requestId), eq(aprRequests.status, "draft")))
    .returning({ id: aprRequests.id });
}

/**
 * Deletes a request that is still a "draft" (a half-saved request is never left behind). Rows that belong to it go with it.
 *
 * @original requests.ts createRequest
 * ```ts
 * await db.delete(aprRequests).where(and(eq(aprRequests.id, draft.id), eq(aprRequests.status, "draft")));
 * ```
 */
export async function deleteDraftRequest(requestId: string): Promise<void> {
  await db.delete(aprRequests).where(and(eq(aprRequests.id, requestId), eq(aprRequests.status, "draft")));
}

/**
 * The expense category an expenditure was raised under (apr_expenditure_details.category_id), or null when there is none.
 *
 * @original requests.ts createRequest
 * ```ts
 * (await db.select({ c: aprExpenditureDetails.categoryId }).from(aprExpenditureDetails).where(eq(aprExpenditureDetails.requestId, draft.id)))[0]?.c ?? null
 * ```
 */
export async function getExpenditureCategoryId(requestId: string): Promise<string | null> {
  const [row] = await db.select({ c: aprExpenditureDetails.categoryId }).from(aprExpenditureDetails).where(eq(aprExpenditureDetails.requestId, requestId));
  return row?.c ?? null;
}

/* ---------------------------------------------------------------- history */

/**
 * Appends a row to the request's history (apr_approval_events). Append only.
 *
 * @original requests.ts addEvent
 * ```ts
 * await db.insert(aprApprovalEvents).values(e);
 * ```
 */
export async function insertApprovalEvent(e: NewApprovalEvent): Promise<void> {
  await db.insert(aprApprovalEvents).values(e);
}

/**
 * The "viewed" row, if this approver has already opened the request at this step (recordViewed notes it once).
 *
 * @original requests.ts recordViewed
 * ```ts
 * const [seen] = await db
 *   .select({ id: aprApprovalEvents.id })
 *   .from(aprApprovalEvents)
 *   .where(and(eq(aprApprovalEvents.requestId, requestId), eq(aprApprovalEvents.action, "viewed"), eq(aprApprovalEvents.actorUserId, actor.id), eq(aprApprovalEvents.stepNo, req.step)))
 *   .limit(1);
 * ```
 */
export async function findViewedEvent(requestId: string, actorUserId: string, stepNo: number): Promise<{ id: number } | null> {
  const [seen] = await db
    .select({ id: aprApprovalEvents.id })
    .from(aprApprovalEvents)
    .where(
      and(
        eq(aprApprovalEvents.requestId, requestId),
        eq(aprApprovalEvents.action, "viewed"),
        eq(aprApprovalEvents.actorUserId, actorUserId),
        eq(aprApprovalEvents.stepNo, stepNo),
      ),
    )
    .limit(1);
  return seen ?? null;
}

/* ---------------------------------------------------------------- reading a request */

/**
 * One request (any status, drafts included), or null when there is none with that id.
 *
 * @original requests.ts reviseBudget, assignBudgetIds, decideRequest, resubmitRequest, withdrawRequest
 * ```ts
 * const [req] = await db.select().from(aprRequests).where(eq(aprRequests.id, requestId));
 * ```
 */
export async function getRequest(requestId: string): Promise<AprRequest | null> {
  const [req] = await db.select().from(aprRequests).where(eq(aprRequests.id, requestId));
  return req ?? null;
}

/**
 * One step of a request, by its number, or null when there is none.
 *
 * @original requests.ts decideRequest, resubmitRequest
 * ```ts
 * const [step] = await db.select().from(aprRequestSteps).where(and(eq(aprRequestSteps.requestId, requestId), eq(aprRequestSteps.stepNo, req.currentStep)));
 * [next] = await db.select().from(aprRequestSteps).where(and(eq(aprRequestSteps.requestId, requestId), eq(aprRequestSteps.stepNo, step.stepNo + 1)));
 * ```
 */
export async function getStep(requestId: string, stepNo: number): Promise<AprRequestStep | null> {
  const [step] = await db.select().from(aprRequestSteps).where(and(eq(aprRequestSteps.requestId, requestId), eq(aprRequestSteps.stepNo, stepNo)));
  return step ?? null;
}

/**
 * The files attached to a request.
 *
 * @original requests.ts resubmitRequest
 * ```ts
 * const existing = await db.select().from(aprAttachments).where(eq(aprAttachments.requestId, requestId));
 * ```
 */
export async function listAttachments(requestId: string): Promise<AprAttachment[]> {
  return db.select().from(aprAttachments).where(eq(aprAttachments.requestId, requestId));
}

/**
 * What recordViewed needs of a request: its status, the approver it waits for and its current step. Null when there is none.
 *
 * @original requests.ts recordViewed
 * ```ts
 * const [req] = await db.select({ status: aprRequests.status, approver: aprRequests.currentApproverUserId, step: aprRequests.currentStep }).from(aprRequests).where(eq(aprRequests.id, requestId));
 * ```
 */
export async function getRequestViewState(requestId: string): Promise<RequestViewState | null> {
  const [req] = await db
    .select({ status: aprRequests.status, approver: aprRequests.currentApproverUserId, step: aprRequests.currentStep })
    .from(aprRequests)
    .where(eq(aprRequests.id, requestId));
  return req ?? null;
}

/* ---------------------------------------------------------------- budgets: revisions and the Budget ID */

/**
 * Every version of a budget that is not a draft: the original and its revisions (`id = original or parent_request_id = original`).
 *
 * @original requests.ts reviseBudget
 * ```ts
 * const versions = await db
 *   .select({ id: aprRequests.id, revisionNo: aprRequests.revisionNo, status: aprRequests.status, details: aprRequests.budgetDetails, requestNo: aprRequests.requestNo, approverUserId: aprRequests.currentApproverUserId })
 *   .from(aprRequests)
 *   .where(and(sql`${aprRequests.id} = ${original.id} or ${aprRequests.parentRequestId} = ${original.id}`, sql`${aprRequests.status} <> 'draft'`));
 * ```
 */
export async function listBudgetVersions(originalId: string): Promise<BudgetVersionRow[]> {
  return db
    .select({
      id: aprRequests.id,
      revisionNo: aprRequests.revisionNo,
      status: aprRequests.status,
      details: aprRequests.budgetDetails,
      requestNo: aprRequests.requestNo,
      approverUserId: aprRequests.currentApproverUserId,
    })
    .from(aprRequests)
    .where(and(sql`${aprRequests.id} = ${originalId} or ${aprRequests.parentRequestId} = ${originalId}`, sql`${aprRequests.status} <> 'draft'`));
}

/**
 * Withdraws a revision that a new revision replaces. Only a revision still pending or returned is changed; an empty answer means it was
 * decided in the meantime.
 *
 * @original requests.ts replaceWaitingRevision
 * ```ts
 * const now = new Date();
 * const done = await db
 *   .update(aprRequests)
 *   .set({ status: "withdrawn", decidedAt: now, decisionComment: `Replaced by Rev ${by}`, currentApproverUserId: null, updatedAt: now })
 *   .where(and(eq(aprRequests.id, r.id), inArray(aprRequests.status, ["pending", "returned"])))
 *   .returning({ id: aprRequests.id });
 * ```
 */
export async function withdrawReplacedRevision(requestId: string, by: number, now: Date): Promise<{ id: string }[]> {
  return db
    .update(aprRequests)
    .set({ status: "withdrawn", decidedAt: now, decisionComment: `Replaced by Rev ${by}`, currentApproverUserId: null, updatedAt: now })
    .where(and(eq(aprRequests.id, requestId), inArray(aprRequests.status, ["pending", "returned"])))
    .returning({ id: aprRequests.id });
}

/**
 * Marks the steps of a replaced revision that were still pending or waiting as "skipped", and says which they were (so they can be put back).
 *
 * @original requests.ts replaceWaitingRevision
 * ```ts
 * const skipped = await db.update(aprRequestSteps).set({ status: "skipped" }).where(and(eq(aprRequestSteps.requestId, r.id), inArray(aprRequestSteps.status, ["pending", "waiting"]))).returning({ id: aprRequestSteps.id });
 * ```
 */
export async function skipOpenStepsOfReplacedRevision(requestId: string): Promise<{ id: string }[]> {
  return db
    .update(aprRequestSteps)
    .set({ status: "skipped" })
    .where(and(eq(aprRequestSteps.requestId, requestId), inArray(aprRequestSteps.status, ["pending", "waiting"])))
    .returning({ id: aprRequestSteps.id });
}

/**
 * Puts a replaced revision back as it was (its status and approver), when the new revision could not be saved.
 *
 * @original requests.ts replaceWaitingRevision (the undo it returns)
 * ```ts
 * await db.update(aprRequests).set({ status: r.status, decidedAt: null, decisionComment: null, currentApproverUserId: r.approverUserId, updatedAt: new Date() }).where(eq(aprRequests.id, r.id));
 * ```
 */
export async function putBackReplacedRevision(requestId: string, status: AprRequestStatus, approverUserId: string | null, updatedAt: Date): Promise<void> {
  await db
    .update(aprRequests)
    .set({ status, decidedAt: null, decisionComment: null, currentApproverUserId: approverUserId, updatedAt })
    .where(eq(aprRequests.id, requestId));
}

/**
 * Sets steps to "pending" by id (the undo of skipOpenStepsOfReplacedRevision).
 *
 * @original requests.ts replaceWaitingRevision (the undo it returns)
 * ```ts
 * if (skipped.length) await db.update(aprRequestSteps).set({ status: "pending" }).where(inArray(aprRequestSteps.id, skipped.map((x) => x.id)));
 * ```
 */
export async function setStepsPending(stepIds: string[]): Promise<void> {
  if (!stepIds.length) return;
  await db.update(aprRequestSteps).set({ status: "pending" }).where(inArray(aprRequestSteps.id, stepIds));
}

/**
 * The original budgets (no parent) of a financial year that already have a Budget ID, as the request numbers they hold: `BUD-2627-0001`
 * style numbers matching the pattern (the prefix of the year, then `%`).
 *
 * @original requests.ts assignBudgetIds
 * ```ts
 * db.select({ no: aprRequests.requestNo }).from(aprRequests).where(and(eq(aprRequests.type, "budget"), sql`${aprRequests.parentRequestId} is null`, sql`${aprRequests.requestNo} like ${budgetRequestNo(fy, 0).slice(0, -4) + "%"}`))
 * ```
 */
export async function listGivenBudgetNos(likePattern: string): Promise<{ no: string | null }[]> {
  return db
    .select({ no: aprRequests.requestNo })
    .from(aprRequests)
    .where(and(eq(aprRequests.type, "budget"), sql`${aprRequests.parentRequestId} is null`, sql`${aprRequests.requestNo} like ${likePattern}`));
}

/**
 * Gives an original budget its Budget ID, only while it has none (CLAIM-ONCE: an empty answer means another approval in the same budget
 * gave it its ID at the same moment). A unique violation (code 23505) means the number was just taken by another budget: the caller
 * tries the next number.
 *
 * @original requests.ts assignBudgetIds
 * ```ts
 * const set = await db.update(aprRequests).set({ requestNo: no }).where(and(eq(aprRequests.id, originalId), sql`${aprRequests.requestNo} is null`)).returning({ id: aprRequests.id });
 * ```
 */
export async function setBudgetRequestNoIfUnset(originalId: string, no: string): Promise<{ id: string }[]> {
  return db
    .update(aprRequests)
    .set({ requestNo: no })
    .where(and(eq(aprRequests.id, originalId), sql`${aprRequests.requestNo} is null`))
    .returning({ id: aprRequests.id });
}

/**
 * The request number of one request, or null when it has none (or there is no such request).
 *
 * @original requests.ts assignBudgetIds
 * ```ts
 * (await db.select({ no: aprRequests.requestNo }).from(aprRequests).where(eq(aprRequests.id, originalId)))[0]?.no ?? null
 * (await db.select({ no: aprRequests.requestNo }).from(aprRequests).where(eq(aprRequests.id, versionId)))[0]?.no ?? null
 * ```
 */
export async function getRequestNo(requestId: string): Promise<string | null> {
  const [row] = await db.select({ no: aprRequests.requestNo }).from(aprRequests).where(eq(aprRequests.id, requestId));
  return row?.no ?? null;
}

/**
 * Gives every revision of an original budget that has no number yet its number: the Budget ID with `-R<revision no>` after it.
 *
 * @original requests.ts assignBudgetIds
 * ```ts
 * await db
 *   .update(aprRequests)
 *   .set({ requestNo: sql`${base} || '-R' || ${aprRequests.revisionNo}` })
 *   .where(and(eq(aprRequests.parentRequestId, originalId), sql`${aprRequests.requestNo} is null`, sql`${aprRequests.revisionNo} is not null`));
 * ```
 */
export async function giveRevisionsTheirNumbers(originalId: string, base: string): Promise<void> {
  await db
    .update(aprRequests)
    .set({ requestNo: sql`${base} || '-R' || ${aprRequests.revisionNo}` })
    .where(and(eq(aprRequests.parentRequestId, originalId), sql`${aprRequests.requestNo} is null`, sql`${aprRequests.revisionNo} is not null`));
}

/* ---------------------------------------------------------------- deciding (decideRequest) */

/** The original's `stillPending`: the request is still pending at that step (not withdrawn or moved on in the meantime). */
function stillPending(requestId: string, stepNo: number) {
  return and(eq(aprRequests.id, requestId), eq(aprRequests.status, "pending"), eq(aprRequests.currentStep, stepNo));
}

/**
 * THE CLAIM: moves the approver's step out of "pending" with their decision. Only the step still "pending" is changed, so only the first
 * of two people deciding at the same moment gets a row back; an empty answer means someone else already decided.
 *
 * @original requests.ts decideRequest
 * ```ts
 * const claimed = await db
 *   .update(aprRequestSteps)
 *   .set({ status: decision, comment: input.comment, decidedAt: new Date() })
 *   .where(and(eq(aprRequestSteps.id, step.id), eq(aprRequestSteps.status, "pending")))
 *   .returning({ id: aprRequestSteps.id });
 * ```
 */
export async function claimStepDecision(stepId: string, decision: "approved" | "rejected" | "returned", comment: string | null, decidedAt: Date): Promise<{ id: string }[]> {
  return db
    .update(aprRequestSteps)
    .set({ status: decision, comment, decidedAt })
    .where(and(eq(aprRequestSteps.id, stepId), eq(aprRequestSteps.status, "pending")))
    .returning({ id: aprRequestSteps.id });
}

/**
 * Gives a claimed step back: "pending" again, or "skipped" when the request was withdrawn while it was being decided.
 *
 * @original requests.ts decideRequest (the undo of the claim)
 * ```ts
 * () => db.update(aprRequestSteps).set({ status: gone ? "skipped" : "pending", comment: null, decidedAt: null }).where(eq(aprRequestSteps.id, step.id))
 * ```
 */
export async function revertStepClaim(stepId: string, status: "pending" | "skipped"): Promise<void> {
  await db.update(aprRequestSteps).set({ status, comment: null, decidedAt: null }).where(eq(aprRequestSteps.id, stepId));
}

/**
 * Rejects the request. Applies only while the request is still pending at that step (so a request withdrawn at the same moment is not
 * rejected); an empty answer means it was withdrawn.
 *
 * @original requests.ts decideRequest
 * ```ts
 * const stillPending = and(eq(aprRequests.id, requestId), eq(aprRequests.status, "pending"), eq(aprRequests.currentStep, step.stepNo));
 * const moved = await db.update(aprRequests).set({ status: "rejected", decidedAt: now, decisionComment: input.comment, currentApproverUserId: null, updatedAt: now }).where(stillPending).returning({ id: aprRequests.id });
 * ```
 */
export async function markRequestRejected(requestId: string, stepNo: number, comment: string | null, now: Date): Promise<{ id: string }[]> {
  return db
    .update(aprRequests)
    .set({ status: "rejected", decidedAt: now, decisionComment: comment, currentApproverUserId: null, updatedAt: now })
    .where(stillPending(requestId, stepNo))
    .returning({ id: aprRequests.id });
}

/**
 * Marks the steps after a rejection that were still "waiting" as "skipped" (not needed), and says which they were.
 *
 * @original requests.ts decideRequest
 * ```ts
 * const skipped = await db.update(aprRequestSteps).set({ status: "skipped" }).where(and(eq(aprRequestSteps.requestId, requestId), eq(aprRequestSteps.status, "waiting"))).returning({ id: aprRequestSteps.id });
 * ```
 */
export async function skipWaitingSteps(requestId: string): Promise<{ id: string }[]> {
  return db
    .update(aprRequestSteps)
    .set({ status: "skipped" })
    .where(and(eq(aprRequestSteps.requestId, requestId), eq(aprRequestSteps.status, "waiting")))
    .returning({ id: aprRequestSteps.id });
}

/**
 * Sets steps back to "waiting" by id (the undo of skipWaitingSteps).
 *
 * @original requests.ts decideRequest (the undo)
 * ```ts
 * () => (skipped.length ? db.update(aprRequestSteps).set({ status: "waiting" }).where(inArray(aprRequestSteps.id, skipped.map((r) => r.id))) : Promise.resolve())
 * ```
 */
export async function setStepsWaiting(stepIds: string[]): Promise<void> {
  if (!stepIds.length) return;
  await db.update(aprRequestSteps).set({ status: "waiting" }).where(inArray(aprRequestSteps.id, stepIds));
}

/**
 * Returns the request to the person who raised it. The request keeps its step and its approver. Applies only while the request is still
 * pending at that step; an empty answer means it was withdrawn.
 *
 * @original requests.ts decideRequest
 * ```ts
 * const moved = await db.update(aprRequests).set({ status: "returned", updatedAt: now }).where(stillPending).returning({ id: aprRequests.id });
 * ```
 */
export async function markRequestReturned(requestId: string, stepNo: number, now: Date): Promise<{ id: string }[]> {
  return db.update(aprRequests).set({ status: "returned", updatedAt: now }).where(stillPending(requestId, stepNo)).returning({ id: aprRequests.id });
}

/**
 * Sets a request that was returned by a failed decision back to "pending".
 *
 * @original requests.ts decideRequest (the undo)
 * ```ts
 * undo.unshift(() => db.update(aprRequests).set({ status: "pending" }).where(eq(aprRequests.id, requestId)));
 * ```
 */
export async function markRequestPending(requestId: string): Promise<void> {
  await db.update(aprRequests).set({ status: "pending" }).where(eq(aprRequests.id, requestId));
}

/**
 * Moves the request on to the next step and its approver. Applies only while the request is still pending at the current step; an empty
 * answer means it was withdrawn.
 *
 * @original requests.ts decideRequest
 * ```ts
 * const moved = await db.update(aprRequests).set({ currentStep: next.stepNo, currentApproverUserId: next.approverUserId, updatedAt: now }).where(stillPending).returning({ id: aprRequests.id });
 * ```
 */
export async function moveRequestToStep(requestId: string, fromStepNo: number, next: { stepNo: number; approverUserId: string }, now: Date): Promise<{ id: string }[]> {
  return db
    .update(aprRequests)
    .set({ currentStep: next.stepNo, currentApproverUserId: next.approverUserId, updatedAt: now })
    .where(stillPending(requestId, fromStepNo))
    .returning({ id: aprRequests.id });
}

/**
 * Moves the request back to the step it was on, with that approver (the undo of moveRequestToStep).
 *
 * @original requests.ts decideRequest (the undo)
 * ```ts
 * undo.unshift(() => db.update(aprRequests).set({ currentStep: step.stepNo, currentApproverUserId: actor.id }).where(eq(aprRequests.id, requestId)));
 * ```
 */
export async function moveRequestBackToStep(requestId: string, stepNo: number, approverUserId: string): Promise<void> {
  await db.update(aprRequests).set({ currentStep: stepNo, currentApproverUserId: approverUserId }).where(eq(aprRequests.id, requestId));
}

/**
 * Makes the next step "pending" (assigned now), only while it is still "waiting".
 *
 * @original requests.ts decideRequest
 * ```ts
 * await db.update(aprRequestSteps).set({ status: "pending", assignedAt: now }).where(and(eq(aprRequestSteps.id, next.id), eq(aprRequestSteps.status, "waiting")));
 * ```
 */
export async function activateStep(stepId: string, now: Date): Promise<void> {
  await db
    .update(aprRequestSteps)
    .set({ status: "pending", assignedAt: now })
    .where(and(eq(aprRequestSteps.id, stepId), eq(aprRequestSteps.status, "waiting")));
}

/**
 * Approves the request (the last step was approved). Applies only while the request is still pending at that step; an empty answer
 * means it was withdrawn.
 *
 * @original requests.ts decideRequest
 * ```ts
 * const approve = { status: "approved" as const, decidedAt: now, decisionComment: input.comment, currentApproverUserId: null, updatedAt: now };
 * const moved = await db.update(aprRequests).set(approve).where(stillPending).returning({ id: aprRequests.id });
 * ```
 */
export async function markRequestApproved(requestId: string, stepNo: number, comment: string | null, now: Date): Promise<{ id: string }[]> {
  return db
    .update(aprRequests)
    .set({ status: "approved", decidedAt: now, decisionComment: comment, currentApproverUserId: null, updatedAt: now })
    .where(stillPending(requestId, stepNo))
    .returning({ id: aprRequests.id });
}

/**
 * Sets a request that a failed decision had rejected or approved back to "pending" with that approver and no decision.
 *
 * @original requests.ts decideRequest (the undo, after a rejection and after a final approval)
 * ```ts
 * undo.unshift(() => db.update(aprRequests).set({ status: "pending", decidedAt: null, decisionComment: null, currentApproverUserId: actor.id }).where(eq(aprRequests.id, requestId)));
 * ```
 */
export async function reopenDecidedRequest(requestId: string, approverUserId: string): Promise<void> {
  await db
    .update(aprRequests)
    .set({ status: "pending", decidedAt: null, decisionComment: null, currentApproverUserId: approverUserId })
    .where(eq(aprRequests.id, requestId));
}

/* ---------------------------------------------------------------- correcting and resubmitting (resubmitRequest) */

/**
 * Rewrites the details row of an HR request that was returned.
 *
 * @original requests.ts resubmitRequest
 * ```ts
 * writeDetails = () => db.update(aprHrDetails).set(hrDetailsValues(input)).where(eq(aprHrDetails.requestId, requestId));
 * ```
 */
export async function updateHrDetails(requestId: string, values: HrDetailsValues): Promise<void> {
  await db.update(aprHrDetails).set(values).where(eq(aprHrDetails.requestId, requestId));
}

/**
 * Rewrites the details row of an expenditure that was returned.
 *
 * @original requests.ts resubmitRequest
 * ```ts
 * writeDetails = () => db.update(aprExpenditureDetails).set(expenditureDetailsValues(input, small)).where(eq(aprExpenditureDetails.requestId, requestId));
 * ```
 */
export async function updateExpenditureDetails(requestId: string, values: ExpenditureDetailsValues): Promise<void> {
  await db.update(aprExpenditureDetails).set(values).where(eq(aprExpenditureDetails.requestId, requestId));
}

/**
 * Deletes attachment rows by id (the files a correction dropped or replaced).
 *
 * @original requests.ts resubmitRequest
 * ```ts
 * await db.delete(aprAttachments).where(inArray(aprAttachments.id, dropped.map((a) => a.id)));
 * ```
 */
export async function deleteAttachments(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await db.delete(aprAttachments).where(inArray(aprAttachments.id, ids));
}

/**
 * Saves what the person changed on a returned request (name, email, amount, extra answers). Applies only while the request is "returned".
 *
 * @original requests.ts resubmitRequest
 * ```ts
 * await db.update(aprRequests).set({ requesterName, requesterEmail, amountPaise, overBudget: false, customValues, updatedAt: now }).where(and(eq(aprRequests.id, requestId), eq(aprRequests.status, "returned")));
 * ```
 */
export async function updateReturnedRequest(
  requestId: string,
  set: { requesterName: string; requesterEmail: string; amountPaise: number | null; customValues: CustomValue[]; updatedAt: Date },
): Promise<void> {
  await db
    .update(aprRequests)
    .set({
      requesterName: set.requesterName,
      requesterEmail: set.requesterEmail,
      amountPaise: set.amountPaise,
      overBudget: false,
      customValues: set.customValues,
      updatedAt: set.updatedAt,
    })
    .where(and(eq(aprRequests.id, requestId), eq(aprRequests.status, "returned")));
}

/**
 * The second last write of a correction: the request goes from "returned" to "pending" (its decision comment cleared). Applies only while
 * the request is "returned" at that step; an empty answer means it was withdrawn in the meantime.
 *
 * @original requests.ts resubmitRequest
 * ```ts
 * const flipped = await db
 *   .update(aprRequests)
 *   .set({ status: "pending", decisionComment: null, updatedAt: now })
 *   .where(and(eq(aprRequests.id, requestId), eq(aprRequests.status, "returned"), eq(aprRequests.currentStep, step.stepNo)))
 *   .returning({ id: aprRequests.id });
 * ```
 */
export async function flipReturnedToPending(requestId: string, stepNo: number, now: Date): Promise<{ id: string }[]> {
  return db
    .update(aprRequests)
    .set({ status: "pending", decisionComment: null, updatedAt: now })
    .where(and(eq(aprRequests.id, requestId), eq(aprRequests.status, "returned"), eq(aprRequests.currentStep, stepNo)))
    .returning({ id: aprRequests.id });
}

/**
 * The last write of a correction: the step that was returned goes back to "pending" for the approver who returned it. Only a step still
 * "returned" is changed (CLAIM-ONCE); an empty answer means nothing changed.
 *
 * @original requests.ts resubmitRequest
 * ```ts
 * const back = await db
 *   .update(aprRequestSteps)
 *   .set({ status: "pending", comment: null, decidedAt: null, assignedAt: now })
 *   .where(and(eq(aprRequestSteps.id, step.id), eq(aprRequestSteps.status, "returned")))
 *   .returning({ id: aprRequestSteps.id });
 * ```
 */
export async function resumeReturnedStep(stepId: string, now: Date): Promise<{ id: string }[]> {
  return db
    .update(aprRequestSteps)
    .set({ status: "pending", comment: null, decidedAt: null, assignedAt: now })
    .where(and(eq(aprRequestSteps.id, stepId), eq(aprRequestSteps.status, "returned")))
    .returning({ id: aprRequestSteps.id });
}

/**
 * Sets a request back to "returned" (when its step could not be put back to pending).
 *
 * @original requests.ts resubmitRequest
 * ```ts
 * await db.update(aprRequests).set({ status: "returned" }).where(eq(aprRequests.id, requestId));
 * ```
 */
export async function markRequestReturnedAgain(requestId: string): Promise<void> {
  await db.update(aprRequests).set({ status: "returned" }).where(eq(aprRequests.id, requestId));
}

/* ---------------------------------------------------------------- withdrawing (withdrawRequest) */

/**
 * Withdraws the request. Only a request still pending or returned is changed; an empty answer means it was already decided.
 *
 * @original requests.ts withdrawRequest
 * ```ts
 * const done = await db
 *   .update(aprRequests)
 *   .set({ status: "withdrawn", decidedAt: now, currentApproverUserId: null, updatedAt: now })
 *   .where(and(eq(aprRequests.id, requestId), inArray(aprRequests.status, ["pending", "returned"])))
 *   .returning({ id: aprRequests.id });
 * ```
 */
export async function withdrawOpenRequest(requestId: string, now: Date): Promise<{ id: string }[]> {
  return db
    .update(aprRequests)
    .set({ status: "withdrawn", decidedAt: now, currentApproverUserId: null, updatedAt: now })
    .where(and(eq(aprRequests.id, requestId), inArray(aprRequests.status, ["pending", "returned"])))
    .returning({ id: aprRequests.id });
}

/**
 * Marks the steps of a withdrawn request that were pending, waiting or returned as "skipped".
 *
 * @original requests.ts withdrawRequest
 * ```ts
 * await db.update(aprRequestSteps).set({ status: "skipped" }).where(and(eq(aprRequestSteps.requestId, requestId), inArray(aprRequestSteps.status, ["pending", "waiting", "returned"])));
 * ```
 */
export async function skipOpenStepsOfWithdrawnRequest(requestId: string): Promise<void> {
  await db
    .update(aprRequestSteps)
    .set({ status: "skipped" })
    .where(and(eq(aprRequestSteps.requestId, requestId), inArray(aprRequestSteps.status, ["pending", "waiting", "returned"])));
}
