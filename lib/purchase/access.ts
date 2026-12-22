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
 * The head of a department writes the purchase requests (Pratik's answer 5): a person whose purchase.request right is limited to their own
 * departments (a head of department, Level 4). The Purchase team sees requests, quotes, orders and receives, but does not write them.
 * Admin writes the urgent ones (see `writeRefusal`).
 */
export const canWriteRequests = (me: Who): boolean => can(me, "purchase.request") && me.grants["purchase.request"] !== true;

/** What an Admin may do with one request: it must be urgent, and only the Admin who wrote it changes it (the head of the department's own drafts are only sent). */
export interface AdminRaise {
  /** Is this person Admin (Level 10, or the Admin role)? Decided on the server (db/purchase-request-writer.ts isUrgentRaiser). */
  adminRaiser: boolean;
  /** How urgent the request is (what is being saved, or what is stored). */
  urgency?: string;
  /** Did this person write the request being changed? Leave out for a new one. */
  own?: boolean;
}

/** May this person write a new request at all: a head of department, or Admin (urgent ones only). */
export const mayWriteSomeRequest = (me: Who, adminRaiser: boolean): boolean => canWriteRequests(me) || (adminRaiser && can(me, "purchase.request"));

/** A refusal in plain words when this person may not write a request for that department; null when they may. */
export function writeRefusal(me: Who, deptCode: string, admin?: AdminRaise): string | null {
  const base = deptRefusal(me, deptCode);
  if (base) return base;
  if (canWriteRequests(me)) return null;
  if (admin?.adminRaiser) {
    if (admin.own === false) return "Only the person who wrote this request changes it. Admin can send an urgent request for approval, and the head of the department changes the rest.";
    if (admin.urgency !== "URGENT") return "Admin writes the urgent purchase requests. Ask the head of the department to write one that is not urgent.";
    return null;
  }
  return `Only the head of the department writes a purchase request. Ask the head of ${deptCode} to write it. Admin writes the urgent ones.`;
}

/** A refusal in plain words when this person may not ask for purchases for that department; null when they may. */
export function deptRefusal(me: Who, deptCode: string): string | null {
  if (can(me, "purchase.request", { dept: deptCode })) return null;
  return can(me, "purchase.request") ? `You can only ask for purchases for your own departments, and this is ${deptCode}. Ask your admin if you need it.` : "You don't have permission to ask for purchases. Ask your admin if you need it.";
}
