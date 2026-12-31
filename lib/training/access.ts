/** Who works in Skill Development (Module 10): rights limited to own departments count only in the Skill Development department (as Admin's, lib/admin/access.ts). */
import { can, type Grants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";

export const SKILL_DEPT_CODES: readonly string[] = ["SKILL"];

export const canTraining = (who: { grants: Grants } | null | undefined, perm: Permission): boolean => can(who, perm, { dept: [...SKILL_DEPT_CODES] });
