import "server-only";
import { and, asc, count, desc, eq, gte, ilike, lt, or, type SQL } from "drizzle-orm";
import type { AprEventAction, AprRequestStatus, AprRequestType } from "../types";
import { aprApprovalEvents, aprRequests, db } from "./db";

/**
 * Store: reading the history of every request (tables `apr_approval_events` joined to `apr_requests`), for the
 * Approvals tab of the Activity Log. Used by lib/approvals/event-log.ts.
 */

/** One line of the Approvals tab of the Activity Log: an event and the request it belongs to. */
export type ApprovalEventRow = {
  id: number;
  at: Date;
  actorName: string;
  action: AprEventAction;
  stepNo: number | null;
  toStatus: AprRequestStatus | null;
  comment: string | null;
  requestId: string;
  requestNo: string | null;
  requester: string;
  type: AprRequestType;
};

/**
 * What event-log.ts asks for. Every field is already decided by the service code, so the store only has to realise it:
 *  - `actions`: only events whose action is one of these (the log never lists "viewed").
 *  - `qPattern`: when set, an ILIKE pattern (`%text%`, with \, % and _ escaped) that must match the actor's name, the request number
 *    or the requester's name (any one of them).
 *  - `from`: when set, only events at or after this instant (the start of that day in Indian time).
 *  - `toExclusive`: when set, only events before this instant (the start of the day after the chosen end day, in Indian time).
 *  - `dir`: sort by time ascending or descending (ties broken by event id, newest first).
 */
export type ApprovalEventQuery = {
  actions: AprEventAction[];
  qPattern?: string;
  from?: Date;
  toExclusive?: Date;
  dir: "asc" | "desc";
};

/**
 * One page of events with their request, in the requested order.
 *
 * @original lib/approvals/event-log.ts, listApprovalEvents():
 * ```ts
 * const where = and(
 *   action ? eq(aprApprovalEvents.action, action) : or(...APPROVAL_LOG_ACTIONS.map((a) => eq(aprApprovalEvents.action, a))),
 *   f.q ? or(ilike(aprApprovalEvents.actorName, like(f.q)), ilike(aprRequests.requestNo, like(f.q)), ilike(aprRequests.requesterName, like(f.q))) : undefined,
 *   f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from) ? gte(aprApprovalEvents.createdAt, dayStart(f.from)) : undefined,
 *   f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to) ? lt(aprApprovalEvents.createdAt, new Date(dayStart(f.to).getTime() + 86_400_000)) : undefined,
 * ) as SQL | undefined;
 * const base = db.select({
 *   id: aprApprovalEvents.id, at: aprApprovalEvents.createdAt, actorName: aprApprovalEvents.actorName, action: aprApprovalEvents.action,
 *   stepNo: aprApprovalEvents.stepNo, toStatus: aprApprovalEvents.toStatus, comment: aprApprovalEvents.comment,
 *   requestId: aprRequests.id, requestNo: aprRequests.requestNo, requester: aprRequests.requesterName, type: aprRequests.type,
 * }).from(aprApprovalEvents).innerJoin(aprRequests, eq(aprRequests.id, aprApprovalEvents.requestId));
 * base.where(where).orderBy(f.dir === "asc" ? asc(aprApprovalEvents.createdAt) : desc(aprApprovalEvents.createdAt), desc(aprApprovalEvents.id)).limit(PAGE).offset((f.page - 1) * PAGE)
 * ```
 */
/** The original's `where`, built from what the service already decided. */
function eventWhere(q: ApprovalEventQuery): SQL | undefined {
  return and(
    or(...q.actions.map((a) => eq(aprApprovalEvents.action, a))),
    q.qPattern
      ? or(ilike(aprApprovalEvents.actorName, q.qPattern), ilike(aprRequests.requestNo, q.qPattern), ilike(aprRequests.requesterName, q.qPattern))
      : undefined,
    q.from ? gte(aprApprovalEvents.createdAt, q.from) : undefined,
    q.toExclusive ? lt(aprApprovalEvents.createdAt, q.toExclusive) : undefined,
  );
}

export async function listApprovalEventRows(query: ApprovalEventQuery, limit: number, offset: number): Promise<ApprovalEventRow[]> {
  return db
    .select({
      id: aprApprovalEvents.id, at: aprApprovalEvents.createdAt, actorName: aprApprovalEvents.actorName, action: aprApprovalEvents.action,
      stepNo: aprApprovalEvents.stepNo, toStatus: aprApprovalEvents.toStatus, comment: aprApprovalEvents.comment,
      requestId: aprRequests.id, requestNo: aprRequests.requestNo, requester: aprRequests.requesterName, type: aprRequests.type,
    })
    .from(aprApprovalEvents)
    .innerJoin(aprRequests, eq(aprRequests.id, aprApprovalEvents.requestId))
    .where(eventWhere(query))
    .orderBy(query.dir === "asc" ? asc(aprApprovalEvents.createdAt) : desc(aprApprovalEvents.createdAt), desc(aprApprovalEvents.id))
    .limit(limit)
    .offset(offset);
}

/**
 * How many events match the same filter (all pages), for the page count.
 *
 * @original lib/approvals/event-log.ts, listApprovalEvents():
 * ```ts
 * db.select({ n: count() }).from(aprApprovalEvents).innerJoin(aprRequests, eq(aprRequests.id, aprApprovalEvents.requestId)).where(where)
 * ```
 */
export async function countApprovalEventRows(query: ApprovalEventQuery): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(aprApprovalEvents)
    .innerJoin(aprRequests, eq(aprRequests.id, aprApprovalEvents.requestId))
    .where(eventWhere(query));
  return row?.n ?? 0;
}
