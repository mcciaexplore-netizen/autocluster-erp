/**
 * When a change to a department's head or Assistant Managers needs a reason (Settings > Organisation). Filling an empty place for the
 * first time needs none; changing or removing somebody already there does, and so does any change to a list of Assistant Managers that
 * already has people. The screen uses this to know whether to ask, and the server decides (db/org-writer.ts).
 */
export interface DeptPeopleNow {
  head: string | null;
  assistants: string[];
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function deptPeopleNeedReason(before: DeptPeopleNow, after: DeptPeopleNow): boolean {
  const headChanged = !!before.head && before.head !== after.head;
  const assistantsChanged = before.assistants.length > 0 && !same(before.assistants, after.assistants);
  return headChanged || assistantsChanged;
}

/** The same rule for a department's one alternate authorised signatory (Settings > Lab work). */
export const signatoryNeedsReason = (before: string | null, after: string | null): boolean => !!before && before !== after;
