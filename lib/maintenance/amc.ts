/** Where an AMC contract stands, from its dates (India time) and whether it was cancelled. Pure: safe in the browser, the server and the tests. */
import { daysBetween } from "../tickets";
import { formatDate } from "../format";

export type AmcState = "ACTIVE" | "ENDING_SOON" | "NOT_STARTED" | "ENDED" | "CANCELLED";
export interface AmcStatus {
  state: AmcState;
  label: string;
  tone: "ok" | "soon" | "late" | "cancelled" | "info";
}

export const AMC_ORDER: Record<AmcState, number> = { ENDING_SOON: 0, ACTIVE: 1, NOT_STARTED: 2, ENDED: 3, CANCELLED: 4 };

/**
 * A contract is Ending soon from `leadDays` before its last day (on the last day too), Ended the day after, and Not started before its
 * first day. A cancelled contract is Cancelled whatever its dates say.
 */
export function amcStatus(a: { status: string; startsOn: string; endsOn: string }, today: string, leadDays: number): AmcStatus {
  if (a.status === "CANCELLED") return { state: "CANCELLED", label: "Cancelled", tone: "cancelled" };
  if (a.endsOn < today) return { state: "ENDED", label: "Ended", tone: "late" };
  const left = daysBetween(today, a.endsOn);
  if (left <= leadDays) return { state: "ENDING_SOON", label: left === 0 ? "Ends today" : `Ends in ${left} ${left === 1 ? "day" : "days"}`, tone: "soon" };
  if (a.startsOn > today) return { state: "NOT_STARTED", label: `Starts ${formatDate(a.startsOn)}`, tone: "info" };
  return { state: "ACTIVE", label: "Active", tone: "ok" };
}
