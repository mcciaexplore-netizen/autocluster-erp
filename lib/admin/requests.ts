/**
 * Admin maintenance requests (Module 10, part 1, stage A6): the pure parts. The statuses and how a request may move between them, the number people quote,
 * the counts shown at the top, and what an update says in plain words. No database, no Next.js.
 */

export const REQUEST_STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const STATUS_LABEL: Record<RequestStatus, string> = { OPEN: "Open", IN_PROGRESS: "In progress", DONE: "Done", CANCELLED: "Cancelled" };

export const isRequestStatus = (v: unknown): v is RequestStatus => typeof v === "string" && (REQUEST_STATUSES as readonly string[]).includes(v);

/** What the Admin department may move a request to from where it is. Done and Cancelled are final: a request that was closed by mistake is raised again. */
export function nextStatuses(status: RequestStatus): RequestStatus[] {
  switch (status) {
    case "OPEN":
      return ["IN_PROGRESS", "DONE", "CANCELLED"];
    case "IN_PROGRESS":
      return ["DONE", "CANCELLED"];
    default:
      return [];
  }
}

/** The number people quote: ADM-0012. */
export const requestNo = (no: number) => `ADM-${String(no).padStart(4, "0")}`;

export interface RequestCounts {
  open: number;
  inProgress: number;
  done: number;
  cancelled: number;
}

export function requestCounts(statuses: readonly string[]): RequestCounts {
  const c: RequestCounts = { open: 0, inProgress: 0, done: 0, cancelled: 0 };
  for (const s of statuses) {
    if (s === "OPEN") c.open++;
    else if (s === "IN_PROGRESS") c.inProgress++;
    else if (s === "DONE") c.done++;
    else if (s === "CANCELLED") c.cancelled++;
  }
  return c;
}

/**
 * The categories a database starts with (the same five as db/manual/2026-12-admin-requests.sql, which a test keeps equal). They are only a starting list that
 * Admin changes in Settings > Admin, not demo data. A database that has had the SQL file already holds them; one built from the schema alone (a local
 * reset, the demo loader) gets them from `ensureRequestCategories`.
 */
export const STARTING_REQUEST_CATEGORIES = ["Building", "Housekeeping", "Electrical", "Civil", "Other"] as const;

/** The longest a request's title may be. */
export const REQUEST_TITLE_MAX = 120;
/** The longest a list entry's name may be. */
export const REQUEST_LIST_NAME_MAX = 60;
