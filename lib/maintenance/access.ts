/**
 * Which departments' maintenance requests a person sees (Pratik's answer 4 for Module 9): a head of department, an Assistant Manager and
 * the Execution Team see only their own departments' requests (and any they raised themselves); Admin, the AGM, the MD, Purchase, Store and
 * Manager see all. It is the department limit the role already carries, applied to maintenance.view. null means every department.
 */
export function requestDepts(who: { grants: Grants }): string[] | null {
  const g = who.grants["maintenance.view"];
  if (g === true) return null;
  return g ?? [];
}

/** May this person see this request? Their department's, or one they raised, or any when they see all. */
export function mayViewRequest(depts: string[] | null, userId: string, r: { deptCode: string; raisedBy: string | null }): boolean {
  return depts === null || depts.includes(r.deptCode) || r.raisedBy === userId;
}

/** Which departments a person may use a scoped Maintenance permission in (used to fill the department list of a form). Pure. */
import type { Grants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";

/** Every department code when the permission is held everywhere, else only the person's own departments that are in `all`. Empty: not held. */
export function deptsFor(who: { grants: Grants }, perm: Permission, all: readonly string[]): string[] {
  const g = who.grants[perm];
  if (!g) return [];
  return g === true ? [...all] : all.filter((d) => g.includes(d));
}
