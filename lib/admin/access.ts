/**
 * Who works in the Admin area (Module 10, part 1). The Admin department's code is ADMIN in a database made from the Foundation, ADM where the older
 * demo department of the same meaning already existed (lib/org/departments.ts, `sameAs`), so both are the same department here.
 *
 * Level 10 (Admin), Level 11 (Accounts), the AGM and the MD hold the Admin rights everywhere; a head of department (Level 4) and an Assistant Manager
 * (Level 5) hold them only for their own departments, so for anyone outside the Admin department the rights do not apply. A check that asks "may this
 * person work in Admin?" therefore always names these departments.
 */
import { can, type Grants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";

export const ADMIN_DEPT_CODES: readonly string[] = ["ADMIN", "ADM"];

/** May this person use this Admin right? Rights held everywhere count; rights limited to own departments count only in the Admin department. */
export function canAdmin(who: { grants: Grants } | null | undefined, perm: Permission): boolean {
  return can(who, perm, { dept: [...ADMIN_DEPT_CODES] });
}
