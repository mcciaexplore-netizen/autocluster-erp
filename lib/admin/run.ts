import "server-only";
import { UserFacingError } from "@/db/quote-writer";
import { runAction } from "@/lib/actions/run-action";
import type { CurrentUser } from "@/lib/auth/current-user";
import { canAdmin } from "./access";

/**
 * Runs an Admin change: the person must hold admin.manage FOR the Admin department. A head of department's right is limited to their own department, so
 * "holds it somewhere" is not enough: it must hold in Admin. (Lives outside lib/actions/ so the permission matrix does not take it for an action.)
 */
export function runAdmin<T>(fn: (me: CurrentUser) => Promise<T>) {
  return runAction(
    "admin.manage",
    async (me) => {
      if (!canAdmin(me, "admin.manage")) throw new UserFacingError("Only the Admin department can change tenants, spaces and agreements.");
      return fn(me);
    },
    { module: "admin" },
  );
}
