/**
 * When a change to who holds a place needs a reason (Settings > Organisation: a department's head and Assistant Managers, the AGM, the MD,
 * the HR & Admin head; Settings > Lab work: the alternate authorised signatory). Filling an empty place needs none; changing or removing
 * somebody already there does, and so does any change to a list that already has people. The screens use this to know whether to ask, and
 * the server decides (db/org-writer.ts, db/lab-issuer.ts).
 */
export const placeNeedsReason = (before: string[], after: string[]): boolean => before.length > 0 && !(before.length === after.length && before.every((x) => after.includes(x)));

const one = (id: string | null) => (id ? [id] : []);

export interface DeptPeopleNow {
  head: string | null;
  assistants: string[];
}

export const deptPeopleNeedReason = (before: DeptPeopleNow, after: DeptPeopleNow): boolean => placeNeedsReason(one(before.head), one(after.head)) || placeNeedsReason(before.assistants, after.assistants);

/** The AGM and the MD are saved together: each is looked at on its own. */
export const leadersNeedReason = (before: { AGM: string[]; MD: string[] }, after: { AGM: string[]; MD: string[] }): boolean => placeNeedsReason(before.AGM, after.AGM) || placeNeedsReason(before.MD, after.MD);

/** A place for one person: the HR & Admin head, or a department's alternate authorised signatory. */
export const personNeedsReason = (before: string | null, after: string | null): boolean => placeNeedsReason(one(before), one(after));
