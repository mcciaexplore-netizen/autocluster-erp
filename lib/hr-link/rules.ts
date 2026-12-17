/**
 * The pure rules of the Attendance -> HR Studio link (no database, no HR Studio code), so they can be tested alone.
 */

/** What every record this link writes into HR Studio says about where it came from. */
export const SOURCE = "Attendance module";
/** The HR Studio "actor" for the audit lines of what the link writes (HR Studio's own integration path builds one the same way). */
export const LINK_ACTOR_ID = "attendance-module";

/** HR Studio record externalId for an Attendance day / leave: derived from the Attendance row's id, so a second run finds the first. */
export const externalIdOf = (attendanceId: string) => `att:${attendanceId}`;
export const leaveExternalIdOf = (leaveRequestId: string) => `attleave:${leaveRequestId}`;

export type SkipReason =
  | "no-email"
  | "no-employee"
  | "inactive-employee"
  | "other-employee"
  | "overlap"
  | "invalid-period"
  | "half-day"
  | "no-leave-type"
  | "refused"
  | "no-workspace"
  | "module-off"
  | "store-unavailable"
  | "error";

/** Person-level conditions that stay true until someone acts: logged once a week, not every day. */
const STANDING: SkipReason[] = ["no-email", "no-employee", "inactive-employee"];
/** For how many hours the same skipped item is not written to the Activity log again. */
export const quietHours = (reason: SkipReason) => (STANDING.includes(reason) ? 24 * 7 : 24);
/** Reasons that belong to HR Studio as a whole, not to one person or day. */
export const isGlobalReason = (reason: SkipReason) => reason === "no-workspace" || reason === "module-off" || reason === "store-unavailable";
/** Reasons that belong to one Attendance day or leave request (so the quiet period is per item, not per person). */
export const isItemReason = (reason: SkipReason) => ["overlap", "invalid-period", "half-day", "no-leave-type", "refused", "error", "other-employee"].includes(reason);

/** The same email as HR Studio compares: trimmed, lower case. */
export const normEmail = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

const DAY_MS = 24 * 3600000;

/**
 * HR Studio's own rule for an attendance period that arrives from outside (integration-events.ts and its attendance corrections):
 * completed, up to 24 hours, and not in the future. Returns the two instants, or null when the period would be refused.
 */
export function validPeriod(checkIn: Date | null | undefined, checkOut: Date | null | undefined, now = Date.now()): { start: Date; end: Date } | null {
  if (!checkIn || !checkOut) return null;
  const start = +checkIn;
  const end = +checkOut;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > DAY_MS || end > now) return null;
  return { start: new Date(start), end: new Date(end) };
}

/** Whether the HR Studio record already holds exactly this period (to the millisecond). */
export const samePeriod = (record: { checkInAt?: string; checkOutAt?: string }, start: Date, end: Date) =>
  !!record.checkInAt && !!record.checkOutAt && Date.parse(record.checkInAt) === +start && Date.parse(record.checkOutAt) === +end;

/**
 * The HR Studio leave type for an Attendance leave type: the one with the same name (ignoring case and spaces at the ends), else none.
 * Nothing is invented: a type HR Studio does not have is not mapped, and the leave is skipped with a trace.
 */
export const hrLeaveType = (attName: string, hrTypes: string[]): string | null => hrTypes.find((t) => t.trim().toLowerCase() === attName.trim().toLowerCase()) ?? null;

/** A leave HR Studio can hold: whole days only (its leave days are dates, never halves). */
export const isWholeDays = (halfDay: string, daysCount: number | string) => halfDay === "none" && Number.isInteger(Number(daysCount));

/** What the Activity log says, in plain words, for a skipped item. */
export function skipText(reason: SkipReason, who: string, detail?: string): string {
  switch (reason) {
    case "no-email":
      return `HR Studio sync skipped for ${who}: this person has no email in ERP1, so no HR Studio employee can be matched.`;
    case "no-employee":
      return `HR Studio sync skipped for ${who}: no employee in HR Studio has their email${detail ? ` (${detail})` : ""}. Add the employee in HR Studio with the same email, then run the sync again.`;
    case "inactive-employee":
      return `HR Studio sync skipped for ${who}: the HR Studio employee with their email is not Active.`;
    case "other-employee":
      return `HR Studio sync skipped for ${who}: the record already in HR Studio belongs to a different employee. Nothing was changed.`;
    case "overlap":
      return `HR Studio sync skipped for ${who}: ${detail ? `${detail} ` : "this period "}overlaps another record in HR Studio. Nothing was changed.`;
    case "invalid-period":
      return `HR Studio sync skipped for ${who}: ${detail || "the period is not a completed period of up to 24 hours that has already ended"}.`;
    case "half-day":
      return `HR Studio sync skipped for ${who}: ${detail ? `${detail} is ` : "this leave is "}a half-day leave, and HR Studio leave is whole days only.`;
    case "no-leave-type":
      return `HR Studio sync skipped for ${who}: HR Studio has no leave type named "${detail ?? "?"}" (types are matched by name, and none is created).`;
    case "refused":
      return `HR Studio sync skipped for ${who}: HR Studio did not accept this leave${detail ? ` (${detail})` : ""}. Nothing was changed.`;
    case "no-workspace":
      return "HR Studio sync skipped: HR Studio has no workspace for this company yet (an Admin opens HR Studio once to create it).";
    case "module-off":
      return "HR Studio sync skipped: the Attendance and leave module is switched off in HR Studio.";
    case "store-unavailable":
      return "HR Studio sync skipped: HR Studio's database could not be opened.";
    default:
      return `HR Studio sync failed for ${who}${detail ? `: ${detail}` : ""}. It can be run again.`;
  }
}

/** One line for a whole run (the script, or a retry): "12 sent, 3 already there, 5 skipped (4 no employee, 1 overlap)". */
export function runSummary(counts: Record<string, number>): string {
  const skipped = Object.entries(counts).filter(([k]) => !["created", "updated", "removed", "unchanged", "not-complete", "not-approved"].includes(k));
  const nSkipped = skipped.reduce((s, [, n]) => s + n, 0);
  const changed = (counts.created ?? 0) + (counts.updated ?? 0);
  const parts = [`${changed} sent${counts.updated ? ` (${counts.updated} changed)` : ""}`];
  if (counts.removed) parts.push(`${counts.removed} removed`);
  parts.push(`${counts.unchanged ?? 0} already there`);
  if (nSkipped) parts.push(`${nSkipped} skipped (${skipped.map(([k, n]) => `${n} ${k.replace(/-/g, " ")}`).join(", ")})`);
  return parts.join(", ");
}

// ---- "Add to HR Studio": a hired candidate becomes an HR Studio employee (lib/hr-link/employee.ts) ----------------------------------

/** The HR Studio "actor" for the audit lines of an employee added from Recruitment. */
export const RECRUITMENT_ACTOR_ID = "recruitment-module";
export const RECRUITMENT_SOURCE = "Recruitment module";

const squash = (value: string | null | undefined) => (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The HR Studio department whose name equals the candidate's Recruitment department (ignoring case, spaces at the ends and repeated
 * spaces), else null: the person adding them must then choose from HR Studio's own list. Nothing is ever added to that list.
 */
export const matchDepartment = (recruitmentDepartment: string, hrDepartments: string[]): string | null => {
  const want = squash(recruitmentDepartment);
  return want ? (hrDepartments.find((d) => squash(d) === want) ?? null) : null;
};

/** Today in India (the ERP's calendar), as YYYY-MM-DD. */
export const todayIST = (now = Date.now()) => new Date(now + 5.5 * 3600000).toISOString().slice(0, 10);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDay = (value: unknown): value is string => typeof value === "string" && ISO_DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** The joining date to suggest: the accepted offer's, else the day of pressing. */
export const joiningDateFor = (acceptedOfferJoining: string | null | undefined, now = Date.now()) => (isIsoDay(acceptedOfferJoining) ? acceptedOfferJoining : todayIST(now));
