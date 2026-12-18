import "server-only";
import { APR_EVENT_ACTIONS } from "./types";
import { countApprovalEventRows, listApprovalEventRows, type ApprovalEventQuery } from "./store/events";

export type { ApprovalEventRow } from "./store/events";

/** Every recorded step of every request, newest first: for the Approvals tab of the Activity Log. Viewing a request is not listed. */
export type ApprovalEventFilters = { q?: string; action?: string; from?: string; to?: string; dir: "asc" | "desc"; page: number };
export const APPROVAL_LOG_ACTIONS = APR_EVENT_ACTIONS.filter((a) => a !== "viewed");
const PAGE = 50;

/** "2026-10-14" as the start of that day in Indian time. */
const dayStart = (d: string) => new Date(`${d}T00:00:00+05:30`);

export async function listApprovalEvents(f: ApprovalEventFilters) {
  const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const action = APPROVAL_LOG_ACTIONS.find((a) => a === f.action);
  const query: ApprovalEventQuery = {
    actions: action ? [action] : APPROVAL_LOG_ACTIONS,
    qPattern: f.q ? like(f.q) : undefined,
    from: f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from) ? dayStart(f.from) : undefined,
    toExclusive: f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to) ? new Date(dayStart(f.to).getTime() + 86_400_000) : undefined,
    dir: f.dir,
  };
  const [rows, n] = await Promise.all([
    listApprovalEventRows(query, PAGE, (f.page - 1) * PAGE),
    countApprovalEventRows(query),
  ]);
  return { rows, total: n, pages: Math.max(1, Math.ceil(n / PAGE)) };
}
