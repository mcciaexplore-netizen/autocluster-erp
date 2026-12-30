/**
 * One timeline per project, from the enquiry to payment: the CRM stages the enquiry went through and the project's own events, newest
 * last (the order things happened). Plain functions: the screen and the tests share them.
 */

export interface TimelineItem {
  /** "CRM" for what happened on the enquiry, "PROJECT" for what happened on the project. */
  source: "CRM" | "PROJECT";
  kind: string;
  at: string;
  who: string;
  summary: string;
  reason: string | null;
  /** The promise date at the time, when it is part of the story (a reschedule). */
  promiseDate: string | null;
  /** A special issue (a change after a test started, or a backdated one). */
  special: boolean;
  /** For a step marked done: the earlier steps that were still waiting at the time (it was "skipped ahead"). Empty otherwise. */
  skippedAhead: string[];
}

/** The enquiry events that belong on the project's timeline (stage moves and confirmation), not notes or contact logs. */
export const CRM_TIMELINE_TYPES = ["STAGE", "WON", "LOST", "REOPENED", "CONFIRMED", "QUOTATION", "NEGOTIATION"] as const;

export const PROJECT_KIND_LABEL: Record<string, string> = {
  OPENED: "Project opened",
  STEP_DONE: "Step done",
  STEP_BACK: "Moved back",
  STEP_UNTICKED: "Step unticked",
  PROMISE: "Promise date",
  HOLD: "On hold",
  RESUME: "Resumed",
  CANCEL_ASKED: "Cancellation asked",
  CANCELLED: "Cancelled",
  CANCEL_REFUSED: "Cancellation not approved",
  OUTSOURCED: "In-house or outsourced",
  REFERENCE: "Reference",
  PLAN: "Plan",
  TEST: "Test started",
  PLAN_NOTE: "Planning note",
  INWARD: "Material in",
  CHALLAN: "Challan",
  DELIVERY: "Material out",
  CLOSED: "Closed",
  REOPENED: "Reopened",
};

/** The earlier steps named on a step-done event ("skippedAhead" in its data), as plain text; nothing else is trusted. */
export function skippedAheadFrom(data: Record<string, unknown> | null | undefined): string[] {
  const v = data?.skippedAhead;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
}

export function mergeTimeline(crm: readonly TimelineItem[], project: readonly TimelineItem[]): TimelineItem[] {
  return [...crm, ...project].sort((a, b) => a.at.localeCompare(b.at));
}

/** "On time", "Due in 3 days", "2 days late": how the promise date stands today. Null when there is no promise date. */
export function promiseState(today: string, promiseDate: string | null): { label: string; tone: "ok" | "soon" | "late" } | null {
  if (!promiseDate) return null;
  const days = Math.round((Date.parse(`${promiseDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return { label: `${-days} ${-days === 1 ? "day" : "days"} late`, tone: "late" };
  if (days === 0) return { label: "Due today", tone: "soon" };
  if (days <= 3) return { label: `Due in ${days} ${days === 1 ? "day" : "days"}`, tone: "soon" };
  return { label: "On time", tone: "ok" };
}
