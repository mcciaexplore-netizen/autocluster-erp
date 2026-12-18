/**
 * The warn-then-confirm rule for switching off a staff member or a Recommending Authority that open
 * requests still depend on (ported from the original lib/advice/deactivation-safety.ts and its
 * 409 "confirm" flow). Pure: the counting queries live in db/payadv/staff-writer.ts.
 *
 * "In progress" = the request's status is still SUBMITTED (every pre-final stage). SENT_BACK,
 * REJECTED and APPROVED are closed out for this purpose.
 */
export const IN_PROGRESS_STATUS = "SUBMITTED";

/** The wording is the original's. */
export function inProgressWarning(kind: "staff" | "authority", count: number): string {
  const who = kind === "staff" ? "This staff member" : "This authority";
  return `${who} has ${count} submission(s) still in progress that depend on them - deactivating won't affect those submissions, but confirm you want to proceed.`;
}
