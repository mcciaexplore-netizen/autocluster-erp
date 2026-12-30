/**
 * The three answers of the feasibility check, decided by the head of department (ACDRI's flow, 30 Dec 2026):
 *   IN_HOUSE  the lab does all of it: quoted from the facility list
 *   VENDOR    feasible with a vendor's help, for the whole job or for the parts marked on the form: Purchase asks the vendors
 *   NO        not feasible: the enquiry is Lost
 * NO and VENDOR both say why: one value of the "feasibility reason" list (Settings > Lab work) or "Other", which needs a few words of its own.
 * Kept free of database and Next.js imports.
 */
export type FeasibilityAnswer = "" | "IN_HOUSE" | "VENDOR" | "NO";
/** Always offered, whatever the Settings list holds. */
export const WITH_VENDOR = "Feasible, with vendor help";

/** What a decision means. The words are a Settings list: anything that is not a "Not feasible..." and does not name a vendor is done in-house. */
export function feasibilityAnswer(decision: string | null | undefined): FeasibilityAnswer {
  const d = (decision ?? "").trim();
  if (!d) return "";
  if (isNotFeasible(d)) return "NO";
  return /\bvendor/i.test(d) ? "VENDOR" : "IN_HOUSE";
}

/** The list's plain "Feasible" is shown as "Feasible, in-house", so the three answers read apart. The saved word stays the same. */
export const decisionLabel = (decision: string) => (/^\s*feasible\s*$/i.test(decision) ? "Feasible, in-house" : decision);

/** The answers to choose from: the Settings list, with the vendor answer always there (before the first "Not feasible"). */
export function decisionChoices(list: readonly string[]): string[] {
  if (list.some((v) => feasibilityAnswer(v) === "VENDOR")) return [...list];
  const at = list.findIndex(isNotFeasible);
  return at < 0 ? [...list, WITH_VENDOR] : [...list.slice(0, at), WITH_VENDOR, ...list.slice(at)];
}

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
export function cleanReason(input: { reason: string; note: string }, list: readonly string[], opts: { required: boolean; keep?: string; ask?: string }): CleanReason {
  const reason = (input.reason ?? "").trim();
  const note = (input.note ?? "").replace(/\r\n/g, "\n").trim();
  if (!reason) return opts.required ? { problem: opts.ask ?? "Please say why this is not feasible: choose a reason from the list." } : { reason: "", note: "" };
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
