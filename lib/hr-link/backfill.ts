import "server-only";
import { and, asc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { db } from "@/db";
import { attendance, leaveRequests, leaveTypes } from "@/db/schema-attendance";
import { dayRowColumns, pushDays } from "./attendance-sync";
import { leaveRowColumns, pushLeaves } from "./leave-sync";
import { runSummary } from "./rules";
import { traceRun } from "./trace";
import type { Outcome, PushOptions } from "./types";

/**
 * Sends everything that is not in HR Studio yet (days and leave from before the link existed, items skipped earlier) and updates or
 * removes what changed. Idempotent: a second run reports everything as "already there". This is the retry: run it by hand with
 * scripts/hr-link-sync.ts (there is no timer: the attendance reminder job is not used for it, see HR-LINK-INTEGRATION.md).
 */
export interface BackfillOptions extends PushOptions {
  from?: string;
  to?: string;
  /** One person (app_users.id). */
  userId?: string;
  /** Skip the leave half, or the attendance half. */
  only?: "attendance" | "leave";
}
export interface BackfillResult {
  outcomes: Outcome[];
  counts: Record<string, number>;
  summary: string;
}

export async function backfillHrLink(opts: BackfillOptions = {}): Promise<BackfillResult> {
  const outcomes: Outcome[] = [];
  if (opts.only !== "leave") {
    const conds = [isNotNull(attendance.checkOutTime), isNotNull(attendance.checkInTime)];
    if (opts.from) conds.push(gte(attendance.date, opts.from));
    if (opts.to) conds.push(lte(attendance.date, opts.to));
    if (opts.userId) conds.push(eq(attendance.userId, opts.userId));
    const rows = await db.select(dayRowColumns).from(attendance).where(and(...conds)).orderBy(asc(attendance.date), asc(attendance.id));
    outcomes.push(...(await pushDays(rows, { trace: false, dryRun: opts.dryRun })));
  }
  if (opts.only !== "attendance") {
    // Approved ones go in; cancelled and rejected ones are looked at too, so that a leave withdrawn after it was sent is taken back out.
    const conds = [inArray(leaveRequests.status, ["approved", "cancelled", "rejected"] as const)];
    if (opts.from) conds.push(gte(leaveRequests.endDate, opts.from));
    if (opts.to) conds.push(lte(leaveRequests.startDate, opts.to));
    if (opts.userId) conds.push(eq(leaveRequests.userId, opts.userId));
    const rows = await db.select(leaveRowColumns).from(leaveRequests).innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId)).where(and(...conds)).orderBy(asc(leaveRequests.startDate), asc(leaveRequests.id));
    outcomes.push(...(await pushLeaves(rows, { trace: false, dryRun: opts.dryRun })));
  }
  const counts: Record<string, number> = {};
  for (const o of outcomes) {
    const key = o.state === "skipped" ? (o.reason ?? "error") : o.state;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  const summary = runSummary(counts);
  if (!opts.dryRun && outcomes.length) await traceRun(summary, { counts, ...(opts.from ? { from: opts.from } : {}), ...(opts.to ? { to: opts.to } : {}) });
  return { outcomes, counts, summary };
}
