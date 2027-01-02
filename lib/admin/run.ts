import "server-only";
import { UserFacingError } from "@/db/quote-writer";
import { runAction } from "@/lib/actions/run-action";
import type { CurrentUser } from "@/lib/auth/current-user";
import { canAdmin } from "./access";

/**
 * Runs an Admin change: the person must hold admin.manage FOR the Admin department. A head of department's right is limited to their own department, so
 * "holds it somewhere" is not enough: it must hold in Admin. `what` finishes the sentence a person from another department is told ("Only the Admin
 * department can ..."), so it names what they tried (Issue #189). (Lives outside lib/actions/ so the permission matrix does not take it for an action.)
 */
export function runAdmin<T>(fn: (me: CurrentUser) => Promise<T>, perm: "admin.manage" | "admin.rates" = "admin.manage", what = "change tenants, spaces and agreements") {
  return runAction(
    perm,
    async (me) => {
      if (!canAdmin(me, perm)) throw new UserFacingError(perm === "admin.rates" ? "Only the Admin department can ask for a change of rent or electricity." : `Only the Admin department can ${what}.`);
      return fn(me);
    },
    { module: "admin" },
  );
}
