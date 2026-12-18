/**
 * Walks up the reporting chain from `managerId` to see whether it would loop back to `personId`. `managerOf` maps a person to their
 * manager. Copied from the App Hub's src/lib/rbac.ts (wouldCreateCycle).
 */
export function wouldCreateCycle(personId: string, managerId: string | null, managerOf: (id: string) => string | null | undefined): boolean {
  const seen = new Set<string>();
  let cur: string | null | undefined = managerId;
  while (cur) {
    if (cur === personId) return true;
    if (seen.has(cur)) return true; // an existing loop above them: refuse rather than extend it
    seen.add(cur);
    cur = managerOf(cur);
  }
  return false;
}
