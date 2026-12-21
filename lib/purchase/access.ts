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

/**
 * Only the head of a department writes a purchase request (Pratik's answer 5): a person whose purchase.request right is limited to their own
 * departments (a head of department, Level 4). Admin and the Purchase team see requests, quote, order and receive, but do not write them.
 */
export const canWriteRequests = (me: Who): boolean => can(me, "purchase.request") && me.grants["purchase.request"] !== true;

/** A refusal in plain words when this person may not write a request for that department; null when they may. */
export function writeRefusal(me: Who, deptCode: string): string | null {
  const base = deptRefusal(me, deptCode);
  if (base) return base;
  if (!canWriteRequests(me)) return `Only the head of the department writes a purchase request. Ask the head of ${deptCode} to write it. Admin can still send an urgent one once it is written.`;
  return null;
}

/** A refusal in plain words when this person may not ask for purchases for that department; null when they may. */
export function deptRefusal(me: Who, deptCode: string): string | null {
  if (can(me, "purchase.request", { dept: deptCode })) return null;
  return can(me, "purchase.request") ? `You can only ask for purchases for your own departments, and this is ${deptCode}. Ask your admin if you need it.` : "You don't have permission to ask for purchases. Ask your admin if you need it.";
}
