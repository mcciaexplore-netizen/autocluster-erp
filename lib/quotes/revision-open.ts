/** A revision that is not decided yet, and why the quotation cannot be marked accepted while one is. Safe in the browser, the server and the tests. */

/** Not decided yet: waiting for an answer, or for the head of the department to ask. */
export const REVISION_OPEN = ["WAITING", "TO_ASK"] as const;
/** The kinds that change the quotation itself. A supplementary quotation is kept beside it. */
export const REVISION_CHANGES = ["REVISION", "AMENDMENT"] as const;

export const acceptBlockedText = (label: string): string => `Revision ${label} is waiting for approval, so this quotation cannot be marked accepted yet. Once the revision is approved or refused, it can be.`;

/** The sentence to show, or null when nothing is waiting. */
export function acceptBlock(revisions: readonly { kind: string; status: string; label: string }[]): string | null {
  const open = revisions.find((r) => (REVISION_OPEN as readonly string[]).includes(r.status) && (REVISION_CHANGES as readonly string[]).includes(r.kind));
  return open ? acceptBlockedText(open.label) : null;
}
