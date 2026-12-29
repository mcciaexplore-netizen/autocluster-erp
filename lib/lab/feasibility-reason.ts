/**
 * Why a job is not feasible in-house: one value of the "feasibility reason" list (Settings > Lab work; it starts empty, ACDRI fills it)
 * or "Other", which needs a few words of its own. Used by the feasibility form and by "Move to Outsource" on an enquiry, so both ask the
 * same way. Kept free of database and Next.js imports.
 */

/** Always offered, after the list. */
export const OTHER_REASON = "Other";
const NOTE_MIN = 3;
const NOTE_MAX = 500;

/** The decision list's own wording is "Not feasible"; a value an admin added that starts with those words counts too ("Not feasible here"). */
export function isNotFeasible(decision: string): boolean {
  return /^\s*not feasible/i.test(decision);
}

export type CleanReason = { reason: string; note: string } | { problem: string };

/**
 * Checks a reason against the list. With `required` the reason must be there; "Other" needs words; any other choice drops the words.
 * A reason that is not on the list is refused (a switched-off value is still accepted when it is the one already saved: pass it in `keep`).
 */
export function cleanReason(input: { reason: string; note: string }, list: readonly string[], opts: { required: boolean; keep?: string }): CleanReason {
  const reason = (input.reason ?? "").trim();
  const note = (input.note ?? "").replace(/\r\n/g, "\n").trim();
  if (!reason) return opts.required ? { problem: "Please say why this is not feasible: choose a reason from the list." } : { reason: "", note: "" };
  if (reason !== OTHER_REASON && !list.includes(reason) && reason !== opts.keep) return { problem: "Please choose the reason from the list." };
  if (reason === OTHER_REASON) {
    if (note.replace(/\s/g, "").length < NOTE_MIN) return { problem: "You chose Other, so please write the reason in a few words." };
    if (note.length > NOTE_MAX) return { problem: `Please keep the reason to ${NOTE_MAX} characters or fewer.` };
    return { reason, note };
  }
  return { reason, note: "" };
}

/** One line for History and the enquiry page: "Why" in words. */
export function describeReason(reason: string, note: string): string {
  if (!reason) return "";
  return reason === OTHER_REASON ? `Other: ${note}` : reason;
}
