import "server-only";
import type {
  AprApprovalEvent, AprAttachment, AprExpenditureDetails, AprHrDetails, AprRequest, AprRequestStatus, AprRequestStep, BudgetDetails,
} from "../types";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  aprApprovalEvents, aprAttachments, aprBranches, aprCategories, aprExpenditureDetails, aprHrCategories, aprHrDetails, aprPublications,
  aprPublicationTypes, aprRequestSteps, aprRequests, db,
} from "./db";
import { visibilitySql, type RequestVisibility } from "./request-reads";

/**
 * Store: one request and what hangs off it (its details, steps, history, files, budget versions). These are the reads of
 * lib/approvals/request-queries.ts behind the detail page, the budget history, the attachment download and the correction form.
 * Each function runs the original App Hub query quoted in its `@original` block against the apr_* tables (./db).
 *
 * Who may see a request is the same rule as in ./request-reads.ts: where a function takes a {@link RequestVisibility}, the request is
 * returned only when the rule lets that person see it (the SQL is quoted on RequestVisibility and built by visibilitySql), otherwise it is as if it did not exist.
 *
 * The `@original` quotes are the App Hub's Drizzle code verbatim; `*\/` inside a quote stands for the
 * end of a block comment of the original, which cannot be written inside a comment.
 */

/* ------------------------------------------------------------------ the request, if this person may see it */

/**
 * Whether the request exists and this person may see it (drafts are never visible).
 *
 * @original request-queries.ts canSeeRequest (the visibility SQL is quoted in full on RequestVisibility in ./request-reads.ts)
 * ```ts
 * export const canSeeRequest = async (user: ApprovalsUser, requestId: string): Promise<boolean> => {
 *   const [row] = await db.select({ id: aprRequests.id }).from(aprRequests).where(and(eq(aprRequests.id, requestId), visibility(user, await watchRules(user.id)))).limit(1);
 *   return !!row;
 * };
 * ```
 */
export async function requestVisibleTo(requestId: string, visibility: RequestVisibility): Promise<boolean> {
  const [row] = await db.select({ id: aprRequests.id }).from(aprRequests).where(and(eq(aprRequests.id, requestId), visibilitySql(visibility))).limit(1);
  return !!row;
}

/**
 * The request's own row, or null when it does not exist or this person may not see it.
 *
 * @original request-queries.ts getRequestDetail (the visibility SQL is quoted in full on RequestVisibility in ./request-reads.ts)
 * ```ts
 * /** Everything the detail page shows, or null when the request does not exist or this person may not see it. *\/
 * export async function getRequestDetail(requestId: string, user: ApprovalsUser): Promise<RequestDetail | null> {
 *   const [req] = await db.select().from(aprRequests).where(and(eq(aprRequests.id, requestId), visibility(user, await watchRules(user.id))));
 *   if (!req) return null;
 * ```
 */
export async function selectVisibleRequest(requestId: string, visibility: RequestVisibility): Promise<AprRequest | null> {
  const [req] = await db.select().from(aprRequests).where(and(eq(aprRequests.id, requestId), visibilitySql(visibility)));
  return req ?? null;
}

/* ------------------------------------------------------------------ what hangs off one request */

/**
 * An HR request's details with its HR category's name (null when the request has none).
 *
 * @original request-queries.ts getRequestDetail
 * ```ts
 *     db
 *       .select({ d: aprHrDetails, categoryName: aprHrCategories.name })
 *       .from(aprHrDetails).innerJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId)).where(eq(aprHrDetails.requestId, requestId)).then((r) => r[0] ?? null),
 * ```
 */
export async function selectHrDetailWithCategory(requestId: string): Promise<{ d: AprHrDetails; categoryName: string } | null> {
  const [row] = await db
    .select({ d: aprHrDetails, categoryName: aprHrCategories.name })
    .from(aprHrDetails)
    .innerJoin(aprHrCategories, eq(aprHrCategories.id, aprHrDetails.hrCategoryId))
    .where(eq(aprHrDetails.requestId, requestId));
  return row ?? null;
}

/**
 * An expenditure's details with its expense category's name and, for an old request, the branch it was raised with (null when the request has no details).
 *
 * @original request-queries.ts getRequestDetail
 * ```ts
 *     db
 *       .select({ d: aprExpenditureDetails, categoryName: aprCategories.name, branchName: aprBranches.name })
 *       .from(aprExpenditureDetails)
 *       .innerJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
 *       .leftJoin(aprBranches, eq(aprBranches.id, aprExpenditureDetails.branchId))
 *       .where(eq(aprExpenditureDetails.requestId, requestId)).then((r) => r[0] ?? null),
 * ```
 */
export async function selectExpenditureDetailWithCategory(requestId: string): Promise<{ d: AprExpenditureDetails; categoryName: string; branchName: string | null } | null> {
  const [row] = await db
    .select({ d: aprExpenditureDetails, categoryName: aprCategories.name, branchName: aprBranches.name })
    .from(aprExpenditureDetails)
    .innerJoin(aprCategories, eq(aprCategories.id, aprExpenditureDetails.categoryId))
    .leftJoin(aprBranches, eq(aprBranches.id, aprExpenditureDetails.branchId))
    .where(eq(aprExpenditureDetails.requestId, requestId));
  return row ?? null;
}

/**
 * The name of an expenditure's publication type (null when it has none or it is gone).
 *
 * @original request-queries.ts getRequestDetail
 * ```ts
 *     const [type, pub] = await Promise.all([
 *       exp.d.publicationTypeId ? db.select({ name: aprPublicationTypes.name }).from(aprPublicationTypes).where(eq(aprPublicationTypes.id, exp.d.publicationTypeId)).then((r) => r[0]?.name ?? null) : null,
 * ```
 */
export async function selectPublicationTypeName(publicationTypeId: string): Promise<string | null> {
  const [row] = await db.select({ name: aprPublicationTypes.name }).from(aprPublicationTypes).where(eq(aprPublicationTypes.id, publicationTypeId));
  return row?.name ?? null;
}

/**
 * The name of an expenditure's publication (null when it has none or it is gone).
 *
 * @original request-queries.ts getRequestDetail
 * ```ts
 *       exp.d.publicationId ? db.select({ name: aprPublications.name }).from(aprPublications).where(eq(aprPublications.id, exp.d.publicationId)).then((r) => r[0]?.name ?? null) : null,
 * ```
 */
export async function selectPublicationName(publicationId: string): Promise<string | null> {
  const [row] = await db.select({ name: aprPublications.name }).from(aprPublications).where(eq(aprPublications.id, publicationId));
  return row?.name ?? null;
}

/**
 * The request's approval steps, in step order.
 *
 * @original request-queries.ts getRequestDetail
 * ```ts
 *     db.select().from(aprRequestSteps).where(eq(aprRequestSteps.requestId, requestId)).orderBy(asc(aprRequestSteps.stepNo)),
 * ```
 */
export async function selectRequestSteps(requestId: string): Promise<AprRequestStep[]> {
  return db.select().from(aprRequestSteps).where(eq(aprRequestSteps.requestId, requestId)).orderBy(asc(aprRequestSteps.stepNo));
}

/**
 * The request's history (append-only events), oldest first (then by id).
 *
 * @original request-queries.ts getRequestDetail
 * ```ts
 *     db.select().from(aprApprovalEvents).where(eq(aprApprovalEvents.requestId, requestId)).orderBy(asc(aprApprovalEvents.createdAt), asc(aprApprovalEvents.id)),
 * ```
 */
export async function selectRequestEvents(requestId: string): Promise<AprApprovalEvent[]> {
  return db.select().from(aprApprovalEvents).where(eq(aprApprovalEvents.requestId, requestId)).orderBy(asc(aprApprovalEvents.createdAt), asc(aprApprovalEvents.id));
}

/**
 * The request's attached files, in the order they were uploaded.
 *
 * @original request-queries.ts getRequestDetail / getEditValues
 * ```ts
 *     db.select().from(aprAttachments).where(eq(aprAttachments.requestId, requestId)).orderBy(asc(aprAttachments.uploadedAt)),
 *     db.select().from(aprAttachments).where(eq(aprAttachments.requestId, requestId)).orderBy(asc(aprAttachments.uploadedAt)),
 * ```
 */
export async function selectRequestAttachments(requestId: string): Promise<AprAttachment[]> {
  return db.select().from(aprAttachments).where(eq(aprAttachments.requestId, requestId)).orderBy(asc(aprAttachments.uploadedAt));
}

/**
 * An uploaded file's record (its request, stored key, name and type), or null when there is none. Whether this person may download it is
 * decided by the service with requestVisibleTo on its request.
 *
 * @original request-queries.ts attachmentForDownload
 * ```ts
 * /** Who may download an attachment: the same people who may see its request. Returns the stored file's id, or null. *\/
 * export async function attachmentForDownload(user: ApprovalsUser, attachmentId: string): Promise<{ storageKey: string; fileName: string; mime: string } | null> {
 *   const [a] = await db.select().from(aprAttachments).where(eq(aprAttachments.id, attachmentId));
 *   if (!a || !(await canSeeRequest(user, a.requestId))) return null;
 *   return { storageKey: a.storageKey, fileName: a.fileName, mime: a.mime };
 * }
 * ```
 */
export async function selectAttachmentById(attachmentId: string): Promise<AprAttachment | null> {
  const [a] = await db.select().from(aprAttachments).where(eq(aprAttachments.id, attachmentId));
  return a ?? null;
}

/* ------------------------------------------------------------------ a budget and its revisions */

/** A budget's chain: the original (`originalId`) and every revision of it (the original's `chain`). */
const budgetChain = (originalId: string) => sql`(${aprRequests.id} = ${originalId} or ${aprRequests.parentRequestId} = ${originalId})`;

/** One version of a budget (the original or a revision) as the history query gives it. */
export type BudgetVersionRead = {
  id: string;
  requestNo: string | null;
  revisionNo: number | null;
  amountPaise: number | null;
  status: AprRequestStatus;
  requestedAt: Date;
  decidedAt: Date | null;
  details: BudgetDetails | null;
  requesterUserId: string;
};

/**
 * Every version of the budget whose original request is `originalId`: the original and each revision (requests whose parent is the
 * original), drafts left out, the original first and then the revisions in order (revision_no, null counting as 0). No visibility rule here:
 * what this person may open is selectVisibleBudgetChainIds.
 *
 * @original request-queries.ts budgetViewOf (the `versions` query)
 * ```ts
 * async function budgetViewOf(req: typeof aprRequests.$inferSelect, user: ApprovalsUser, steps: (typeof aprRequestSteps.$inferSelect)[]): Promise<BudgetRequestView | null> {
 *   if (req.type !== "budget" || !req.budgetDetails) return null;
 *   const originalId = req.parentRequestId ?? req.id;
 *   const chain = sql`(${aprRequests.id} = ${originalId} or ${aprRequests.parentRequestId} = ${originalId})`;
 *   // Plain columns only: a correlated subquery in the select list of a one-table query would name the request's id without its table.
 *   const [versions, visibleRows] = await Promise.all([
 *     db
 *       .select({
 *         id: aprRequests.id, requestNo: aprRequests.requestNo, revisionNo: aprRequests.revisionNo, amountPaise: aprRequests.amountPaise, status: aprRequests.status,
 *         requestedAt: aprRequests.requestedAt, decidedAt: aprRequests.decidedAt, details: aprRequests.budgetDetails, requesterUserId: aprRequests.requesterUserId,
 *       })
 *       .from(aprRequests)
 *       .where(and(chain, ne(aprRequests.status, "draft")))
 *       .orderBy(sql`coalesce(${aprRequests.revisionNo}, 0)`),
 * ```
 */
export async function selectBudgetVersions(originalId: string): Promise<BudgetVersionRead[]> {
  return db
    .select({
      id: aprRequests.id, requestNo: aprRequests.requestNo, revisionNo: aprRequests.revisionNo, amountPaise: aprRequests.amountPaise, status: aprRequests.status,
      requestedAt: aprRequests.requestedAt, decidedAt: aprRequests.decidedAt, details: aprRequests.budgetDetails, requesterUserId: aprRequests.requesterUserId,
    })
    .from(aprRequests)
    .where(and(budgetChain(originalId), ne(aprRequests.status, "draft")))
    .orderBy(sql`coalesce(${aprRequests.revisionNo}, 0)`);
}

/**
 * The ids of the budget's versions (the original and its revisions) this person may see: the same visibility rule as everywhere else (quoted
 * in full on RequestVisibility in ./request-reads.ts), within the budget's chain. Gives the history its "open" links.
 *
 * @original request-queries.ts budgetViewOf (the `visibleRows` query)
 * ```ts
 *   const originalId = req.parentRequestId ?? req.id;
 *   const chain = sql`(${aprRequests.id} = ${originalId} or ${aprRequests.parentRequestId} = ${originalId})`;
 *     db.select({ id: aprRequests.id }).from(aprRequests).where(and(chain, visibility(user, await watchRules(user.id)))),
 * ```
 */
export async function selectVisibleBudgetChainIds(originalId: string, visibility: RequestVisibility): Promise<{ id: string }[]> {
  return db.select({ id: aprRequests.id }).from(aprRequests).where(and(budgetChain(originalId), visibilitySql(visibility)));
}

/**
 * The approver named on each of these requests' steps (a budget has one approver per version): who decided it, or who it waits for.
 *
 * @original request-queries.ts budgetViewOf (the `versionSteps` query)
 * ```ts
 *   // Each version has one step (a budget has one approver): who decided it, or who it waits for.
 *   const versionSteps = versions.length
 *     ? await db.select({ requestId: aprRequestSteps.requestId, approverName: aprRequestSteps.approverName }).from(aprRequestSteps).where(inArray(aprRequestSteps.requestId, versions.map((v) => v.id)))
 *     : [];
 * ```
 */
export async function selectStepApproverNames(requestIds: string[]): Promise<{ requestId: string; approverName: string }[]> {
  if (!requestIds.length) return [];
  return db
    .select({ requestId: aprRequestSteps.requestId, approverName: aprRequestSteps.approverName })
    .from(aprRequestSteps)
    .where(inArray(aprRequestSteps.requestId, requestIds));
}

/* ------------------------------------------------------------------ the correction form of a returned request */

/**
 * The request, but only when it is Returned and `userId` is the person who raised it: nobody else may open the correction form.
 *
 * @original request-queries.ts getEditValues
 * ```ts
 * /** Null unless the request is returned and this person is the one who raised it: nobody else may open the correction form. *\/
 * export async function getEditValues(requestId: string, user: ApprovalsUser): Promise<EditValues | null> {
 *   const [req] = await db.select().from(aprRequests).where(and(eq(aprRequests.id, requestId), eq(aprRequests.requesterUserId, user.id), eq(aprRequests.status, "returned")));
 *   if (!req) return null;
 * ```
 */
export async function selectReturnedRequestOf(requestId: string, userId: string): Promise<AprRequest | null> {
  const [req] = await db
    .select()
    .from(aprRequests)
    .where(and(eq(aprRequests.id, requestId), eq(aprRequests.requesterUserId, userId), eq(aprRequests.status, "returned")));
  return req ?? null;
}

/**
 * An HR request's own details row (null when it has none).
 *
 * @original request-queries.ts getEditValues
 * ```ts
 *     db.select().from(aprHrDetails).where(eq(aprHrDetails.requestId, requestId)),
 * ```
 */
export async function selectHrDetails(requestId: string): Promise<AprHrDetails | null> {
  const [row] = await db.select().from(aprHrDetails).where(eq(aprHrDetails.requestId, requestId));
  return row ?? null;
}

/**
 * An expenditure's own details row (null when it has none).
 *
 * @original request-queries.ts getEditValues
 * ```ts
 *     db.select().from(aprExpenditureDetails).where(eq(aprExpenditureDetails.requestId, requestId)),
 * ```
 */
export async function selectExpenditureDetails(requestId: string): Promise<AprExpenditureDetails | null> {
  const [row] = await db.select().from(aprExpenditureDetails).where(eq(aprExpenditureDetails.requestId, requestId));
  return row ?? null;
}

/**
 * The request's step number `stepNo` (the step it is at, for the person who returned it), or null when there is none.
 *
 * @original request-queries.ts getEditValues
 * ```ts
 *     db.select().from(aprRequestSteps).where(and(eq(aprRequestSteps.requestId, requestId), eq(aprRequestSteps.stepNo, req.currentStep))),
 * ```
 */
export async function selectRequestStepAt(requestId: string, stepNo: number): Promise<AprRequestStep | null> {
  const [row] = await db.select().from(aprRequestSteps).where(and(eq(aprRequestSteps.requestId, requestId), eq(aprRequestSteps.stepNo, stepNo)));
  return row ?? null;
}
