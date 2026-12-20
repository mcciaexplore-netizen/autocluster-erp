/**
 * Who sees which purchase request, and the plain-words refusal for a department that is not theirs. The Purchase team (quotations,
 * orders, receipts, vendors, set-up), and everyone who only has the view right (Accounts, the AGM, the MD, Material Planning, Viewer)
 * see every request; a person who can only ask for purchases for their own departments (a HOD) sees those departments' requests and the
 * ones they raised themselves. Plain functions, safe in the browser, the server and the tests.
 */
import { can, canAny, type Grants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";

type Who = { id: string; grants: Grants };

/** The rights that make someone part of the Purchase team: they see every request. */
export const TEAM_PERMISSIONS: Permission[] = ["purchase.quotes", "purchase.po", "purchase.grn", "purchase.vendors", "purchase.import", "purchase.settings", "purchase.emergency"];

export type RequestScope = { all: true } | { all: false; userId: string; depts: string[] };

/** The requests this person sees; null when they may not see Purchase at all. */
export function requestScopeOf(me: Who): RequestScope | null {
  if (!can(me, "purchase.view")) return null;
  const ask = me.grants["purchase.request"];
  if (canAny(me, TEAM_PERMISSIONS) || !ask || ask === true) return { all: true };
  return { all: false, userId: me.id, depts: ask };
}

export function mayViewRequest(scope: RequestScope | null, r: { deptCode: string; requestedBy: string | null }): boolean {
  if (!scope) return false;
  return scope.all || scope.depts.includes(r.deptCode) || r.requestedBy === scope.userId;
}

/** A refusal in plain words when this person may not ask for purchases for that department; null when they may. */
export function deptRefusal(me: Who, deptCode: string): string | null {
  if (can(me, "purchase.request", { dept: deptCode })) return null;
  return can(me, "purchase.request") ? `You can only ask for purchases for your own departments, and this is ${deptCode}. Ask your admin if you need it.` : "You don't have permission to ask for purchases. Ask your admin if you need it.";
}
