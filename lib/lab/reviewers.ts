/**
 * Who may be named "Reviewed By" on a test report (Issue #106), the part that needs no database: the words shown, the one obvious pick, and the
 * choice of the reviewer from the list the database gave. See db/lab-reviewers.ts for how the list is made.
 */

export interface ReviewerChoice {
  id: string;
  name: string;
  /** An Assistant Manager of the department, or its head. */
  kind: "ASSISTANT" | "HEAD";
}

export const NO_REVIEWER =
  "Nobody else in this report's department can review it yet: an Assistant Manager or the head, with the review right, other than the person who tested it. Ask your admin to set them in Settings > Organisation.";
export const CHOOSE_REVIEWER = "Please choose who reviewed the report.";
export const WRONG_REVIEWER =
  "The reviewer must be an Assistant Manager or the head of this report's department who holds the review right, and not the person who tested it. Please choose from the list.";

/** The one obvious pick: the department's only Assistant Manager who may review. Otherwise nobody is picked beforehand: a person must choose. */
export function defaultReviewer(list: readonly ReviewerChoice[]): string | null {
  const assistants = list.filter((c) => c.kind === "ASSISTANT");
  return assistants.length === 1 ? assistants[0].id : null;
}

/** The reviewer to use: the one asked for if allowed, else the obvious pick; a plain sentence when none can be used. */
export function pickReviewer(list: readonly ReviewerChoice[], asked: string | null | undefined): { id: string; name: string } | { problem: string } {
  if (!list.length) return { problem: NO_REVIEWER };
  if (asked) {
    const one = list.find((c) => c.id === asked);
    return one ? { id: one.id, name: one.name } : { problem: WRONG_REVIEWER };
  }
  const id = defaultReviewer(list);
  const one = list.find((c) => c.id === id);
  return one ? { id: one.id, name: one.name } : { problem: CHOOSE_REVIEWER };
}
