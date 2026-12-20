import "server-only";
import { UserFacingError } from "@/db/quote-writer";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { denyMessage } from "@/lib/auth/guard";
import type { Permission } from "@/lib/auth/permissions";

/**
 * Making a sales order, raising an invoice and cancelling are rights for a department: a Level 3 person may do it for the departments they
 * work in. The action checks the right first (anyone with it anywhere), then, once it knows which record it is, this checks the department.
 */
export function needDept(me: CurrentUser, perm: Permission, dept: string | null | undefined): void {
  if (dept === undefined) throw new UserFacingError("This could not be found. It may have been removed.");
  if (!can(me, perm, { dept })) throw new UserFacingError(denyMessage(perm, dept ?? undefined));
}
