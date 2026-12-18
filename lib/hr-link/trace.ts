import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { activityLog } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { isGlobalReason, isItemReason, quietHours, skipText, type SkipReason } from "./rules";

/**
 * The visible trace of what the link did not send: one line in the ERP Activity log (area "Attendance", action "HR Studio sync skipped").
 * The same item is written once per quiet period, not on every attempt, so a person who is simply not in HR Studio gives one line a week
 * and a broken HR Studio one line a day, never one per check-out. Never throws: a log line must not break what called it.
 */
export const SKIPPED_ACTION = "HR Studio sync skipped";
export const RUN_ACTION = "HR Studio sync run";

export interface Skipped {
  reason: SkipReason;
  /** app_users.id, when the item is about one person. */
  personId?: string | null;
  personName?: string | null;
  /** The att_attendance or att_leave_requests id, for items about one day or one leave. */
  itemId?: string | null;
  itemType?: "attendance" | "leave";
  detail?: string;
}

/** What identifies "the same item" for the quiet period. */
function keyOf(s: Skipped): { entityType: string; entityId: string } {
  if (isGlobalReason(s.reason)) return { entityType: "hr-studio", entityId: s.reason };
  if (s.itemId && isItemReason(s.reason)) return { entityType: s.itemType === "leave" ? "leave" : "attendance", entityId: s.itemId };
  return { entityType: "person", entityId: s.personId ?? "unknown" };
}

/** Writes the trace line unless the same one was written within its quiet period. Returns whether a line was written. */
export async function traceSkipped(s: Skipped): Promise<boolean> {
  try {
    const { entityType, entityId } = keyOf(s);
    const since = new Date(Date.now() - quietHours(s.reason) * 3600000);
    const [recent] = await db
      .select({ id: activityLog.id })
      .from(activityLog)
      .where(and(eq(activityLog.area, "Attendance"), eq(activityLog.action, SKIPPED_ACTION), eq(activityLog.entityType, entityType), eq(activityLog.entityId, entityId), sql`${activityLog.data}->>'reason' = ${s.reason}`, gte(activityLog.createdAt, since)))
      .limit(1);
    if (recent) return false;
    await logActivity({
      area: "Attendance",
      action: SKIPPED_ACTION,
      summary: skipText(s.reason, s.personName || "a person", s.detail),
      entityType,
      entityId,
      data: { reason: s.reason, ...(s.itemId ? { itemId: s.itemId, itemType: s.itemType ?? "attendance" } : {}) },
      userId: null,
      onBehalfOfUserId: s.personId ?? null,
    });
    return true;
  } catch (e) {
    console.error("[hr-link] could not write the Activity log line:", e instanceof Error ? e.message : "unknown error");
    return false;
  }
}

/** One line for a whole run of the script (or a retry). */
export async function traceRun(summary: string, data: Record<string, unknown>): Promise<void> {
  try {
    await logActivity({ area: "Attendance", action: RUN_ACTION, summary: `HR Studio sync: ${summary}.`, entityType: "hr-studio", entityId: "run", data, userId: null });
  } catch (e) {
    console.error("[hr-link] could not write the Activity log line:", e instanceof Error ? e.message : "unknown error");
  }
}
