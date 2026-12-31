/** Who works in Incubation (Module 10): rights limited to own departments count only in the Incubation department (as Admin's, lib/admin/access.ts). */
import { can, type Grants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";

export const INC_DEPT_CODES: readonly string[] = ["INC"];
type Who = { grants: Grants } | null | undefined;

export const canIncubation = (who: Who, perm: Permission): boolean => can(who, perm, { dept: [...INC_DEPT_CODES] });

/** A service request is worked on by the department it was sent to (its head and assistant managers) and by Incubation. */
export const canWorkRequest = (who: Who, deptCode: string): boolean => canIncubation(who, "incubation.manage") || can(who, "incubation.manage", { dept: [deptCode] });
