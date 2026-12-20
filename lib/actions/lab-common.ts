import "server-only";
import { UserFacingError } from "@/db/quote-writer";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { denyMessage } from "@/lib/auth/guard";
import type { Permission } from "@/lib/auth/permissions";

/** A scoped lab permission only works on the person's own departments: refuse in plain words when the form's department is not theirs. */
export function inDept(me: CurrentUser, perm: Permission, dept: string | null | undefined) {
  if (dept === undefined) throw new UserFacingError("This could not be found. It may have been removed.");
  if (!can(me, perm, { dept })) throw new UserFacingError(denyMessage(perm, dept ?? undefined));
}
