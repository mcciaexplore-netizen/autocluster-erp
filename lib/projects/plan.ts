/**
 * The plan of a department for a project: who may change it and how. Plain functions (no database), so the screens and the tests share them.
 *
 * - Only the head of the department changes the plan, and every change has a reason (kept in the History pop-up).
 * - "Start test" stamps the date and time and LOCKS the plan.
 * - Nothing is changed in the past. A change after a test started, or a change on a day that has already passed, is a "special issue":
 *   the Execution team asks for it through the approval table (row 7: Execution team, the head, the AGM) and Management sees it as such.
 * - Any other change the Execution team wants goes through row 6 (Execution team, the head, the AGM).
 */

export type PlanOp = "ADD" | "MOVE" | "REMOVE";

export interface PlanChange {
  op: PlanOp;
  /** The activity changed (MOVE, REMOVE). */
  entryId?: string;
  facilityId?: string | null;
  activity?: string;
  /** The day the activity is on after the change (ADD, MOVE). */
  planDate?: string;
  startsAt?: string | null;
  endsAt?: string | null;
  note?: string | null;
}

export type PlanRoute = "DIRECT" | "NORMAL_REQUEST" | "SPECIAL_REQUEST";

export const OP_LABEL: Record<PlanOp, string> = { ADD: "Add an activity", MOVE: "Move an activity", REMOVE: "Remove an activity" };

const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const isoTime = /^([01]\d|2[0-3]):[0-5]\d$/;

/** What is wrong with the times of an activity, in plain words; null when fine. */
export function timeProblem(startsAt: string | null | undefined, endsAt: string | null | undefined): string | null {
  if (startsAt && !isoTime.test(startsAt)) return "Please give the start time as hours and minutes, for example 09:30.";
  if (endsAt && !isoTime.test(endsAt)) return "Please give the end time as hours and minutes, for example 17:00.";
  if (startsAt && endsAt && endsAt <= startsAt) return "The end time must be after the start time.";
  return null;
}

/** What is wrong with a plan change before anything else is checked; null when fine. */
export function changeProblem(c: PlanChange): string | null {
  if (c.op !== "ADD" && !c.entryId) return "Please choose the activity.";
  if (c.op !== "REMOVE") {
    if (!c.planDate || !isoDay.test(c.planDate)) return "Please choose the date.";
    const t = timeProblem(c.startsAt, c.endsAt);
    if (t) return t;
  }
  if (c.op === "ADD" && !(c.activity ?? "").trim()) return "Please write what is planned.";
  return null;
}

/** True when the change touches a day that has already passed (the day the activity is on now, or the day it moves to). */
export function isBackdated(today: string, days: readonly (string | null | undefined)[]): boolean {
  return days.some((d) => !!d && d < today);
}

/**
 * How a change gets made. The head of the department makes an ordinary change straight away. A locked plan or a backdated change is always a
 * special issue (row 7), for anyone. Anyone else who may ask (the Execution team) asks the ordinary way (row 6).
 */
export function routeOf(p: { isHead: boolean; started: boolean; backdated: boolean }): PlanRoute {
  if (p.started || p.backdated) return "SPECIAL_REQUEST";
  return p.isHead ? "DIRECT" : "NORMAL_REQUEST";
}

/** The approval table row a request goes through. */
export const RULE_OF_ROUTE: Record<Exclude<PlanRoute, "DIRECT">, "planning_change" | "backdated_change"> = { NORMAL_REQUEST: "planning_change", SPECIAL_REQUEST: "backdated_change" };

/** Marks a request as a special issue (shown to Management in My approvals and on the project). */
export const SPECIAL_PREFIX = "Special issue: ";
export const isSpecialSummary = (summary: string): boolean => summary.startsWith(SPECIAL_PREFIX);

/** One line saying what the change is, for the approval request and the history. */
export function describeChange(c: PlanChange, facilityName: string, current?: { activity: string; planDate: string; facilityName: string }): string {
  const where = facilityName ? ` on ${facilityName}` : "";
  if (c.op === "ADD") return `Add “${(c.activity ?? "").trim()}”${where} on ${c.planDate}`;
  if (c.op === "MOVE") return `Move “${current?.activity ?? "an activity"}”${current ? ` from ${current.planDate}` : ""} to ${c.planDate}${where}`;
  return `Remove “${current?.activity ?? "an activity"}”${current ? ` (${current.planDate})` : ""}`;
}
