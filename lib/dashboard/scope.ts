/** Who sees which cards. Plain functions: server and tests. */
import { can, canAny } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import type { DashboardCard } from "./types";

/** The roles whose rights stop at the person's own departments (a head of department, an assistant manager, the shop floor). */
const OWN_DEPARTMENT_ROLES = new Set(DEFAULT_ROLES.filter((r) => r.scopeOwnDepartments).map((r) => r.name));

/**
 * A head of department or assistant manager sees their own departments' cards; the AGM, MD, Accounts and everyone with a wider role see all of
 * them (each card still follows the rights of the module it reads). A person with a role that is not one of ACDRI's own is not limited here.
 */
export function dashboardDepartments(me: Pick<CurrentUser, "roles" | "departments" | "allDepartments">): string[] | null {
  if (me.allDepartments) return null;
  if (!me.roles.length || !me.roles.every((r) => OWN_DEPARTMENT_ROLES.has(r.name))) return null;
  return [...me.departments];
}

/** The cards this person may see, in the registry's order. A module that is switched off has no permissions, so its cards are not here. */
export function visibleCards(me: CurrentUser, cards: readonly DashboardCard[]): DashboardCard[] {
  const depts = dashboardDepartments(me);
  return cards.filter((c) => canAny(me, c.needs) && (depts === null || c.byDepartment));
}

export const mayOpenDashboard = (me: CurrentUser) => can(me, "dashboard.view");
