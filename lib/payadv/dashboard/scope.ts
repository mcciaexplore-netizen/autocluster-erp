/**
 * Which tab of the Authority / Team dashboard shows which requests (port of the original
 * lib/advice/dashboard-scope.ts). In the original ONE page served every dashboard account and picked a
 * "grant" (AUTHORITY, BRANCH, DEPARTMENT, SELF); here the same views live on three pages, by permission:
 *
 *   approvals  (authority.act / approval.act)   Pending, History   (+ the executive dashboard)
 *   requests   (view.own)                       My requests (the original "My Submissions")
 *   team       (view.branch / view.department)  Team (the original "Team Submissions"), one branch or department at a time
 *
 * This file only builds the BASE condition of each tab. The loaders AND it with `requestScopeWhere`
 * (lib/payadv/access/request-scope.ts: the organisation and who may see what) and the filters
 * (./filters.ts), and the Excel report builds its WHERE through the same functions, so the report can
 * never hold a row the table would not show. Pure: no database, no clock.
 */
import { and, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { paRequests } from "../../../db/schema-payadv";
import type { PaContext } from "../context";
import { hasPaPermission } from "../permissions";

export type ApprovalsTab = "pending" | "history" | "executive";
export type DashboardKind = "history" | "requests" | "team";

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

// ---------------------------------------------------------------------------------------------
// Approvals: the Recommending Authority's queue and the approval levels' queue
// ---------------------------------------------------------------------------------------------

/**
 * Which tab an authority's request lands on, decided on the server. An executive authority (the original "DG")
 * opens on the executive dashboard when no tab is named (the original `isDg && (!view || view === "executive")`);
 * everyone else opens on Pending. `executive` is only ever granted to an executive authority.
 */
export function resolveApprovalsTab(requested: string | undefined, isExecutive: boolean): ApprovalsTab {
  if (isExecutive && (!requested || requested === "executive")) return "executive";
  return requested === "history" ? "history" : "pending";
}

/** Waiting for this authority: SUBMITTED and neither recommended nor sent back by them (the original). */
export function authorityPendingWhere(authorityId: string): SQL {
  return and(
    eq(paRequests.recommendingAuthorityId, authorityId),
    eq(paRequests.status, "SUBMITTED"),
    isNull(paRequests.authorityApprovedAt),
    isNull(paRequests.authorityRejectedAt),
  )!;
}

/** What this authority has already decided: recommended, sent back, or the request is finally rejected (the original History tab). */
export function authorityHistoryWhere(authorityId: string): SQL {
  return and(
    eq(paRequests.recommendingAuthorityId, authorityId),
    or(isNotNull(paRequests.authorityApprovedAt), isNotNull(paRequests.authorityRejectedAt), eq(paRequests.status, "REJECTED")),
  )!;
}

export interface ApprovalsScope {
  /** The authority the signed-in person acts as; only used when `canAuthority`. */
  authorityId: string | null;
  canAuthority: boolean;
  /** Requests whose CURRENT step is an approval level the person may act on (pendingApprovalsForMember). */
  pendingLevelRequestIds: readonly string[];
  /** Requests on which the person has recorded an approval-level decision (requestIdsActedOnBy). */
  actedRequestIds: readonly string[];
}

const nothing = sql`false`;

/** The base condition of the Pending or History tab. The organisation and the viewer's visibility are ANDed on top by the caller. */
export function approvalsWhere(tab: "pending" | "history", scope: ApprovalsScope): SQL {
  const parts: SQL[] = [];
  if (scope.canAuthority && scope.authorityId) parts.push(tab === "pending" ? authorityPendingWhere(scope.authorityId) : authorityHistoryWhere(scope.authorityId));
  const ids = tab === "pending" ? scope.pendingLevelRequestIds : scope.actedRequestIds;
  if (ids.length) parts.push(inArray(paRequests.id, [...ids]));
  return parts.length ? or(...parts)! : nothing;
}

// ---------------------------------------------------------------------------------------------
// My requests
// ---------------------------------------------------------------------------------------------

/** The original My Submissions: what this person submitted (their sign-in e-mail, or their membership). */
export function ownRequestsWhere(ctx: Pick<PaContext, "user" | "member">): SQL {
  return or(eq(sql`lower(${paRequests.submittedByEmail})`, ctx.user.email.trim().toLowerCase()), eq(paRequests.submittedByMemberId, ctx.member.id))!;
}

// ---------------------------------------------------------------------------------------------
// Team: one branch or one department at a time
// ---------------------------------------------------------------------------------------------

export interface TeamGrant {
  kind: "branch" | "department";
  /** The exact branch / department name the person's role was given. */
  value: string;
  /** Address-bar form: "branch:Pune". */
  key: string;
}

export const teamGrantLabel = (grant: TeamGrant) => `${grant.kind === "branch" ? "Branch" : "Department"}: ${grant.value}`;

/** The branches and departments this person may see the team of, in the order their roles were given (a name once, whatever its case). */
export function teamGrantsFor(ctx: Pick<PaContext, "perms" | "scopes">): TeamGrant[] {
  const grants: TeamGrant[] = [];
  const add = (kind: TeamGrant["kind"], value: string) => {
    if (!grants.some((g) => g.kind === kind && same(g.value, value))) grants.push({ kind, value, key: `${kind}:${value}` });
  };
  if (hasPaPermission(ctx.perms, "view.branch")) for (const b of ctx.scopes.branches) add("branch", b);
  if (hasPaPermission(ctx.perms, "view.department")) for (const d of ctx.scopes.departments) add("department", d);
  return grants;
}

/** The grant the address names (`?scope=branch:Pune`), else the first. A name the person has no grant for is ignored, never trusted. */
export function resolveTeamGrant(grants: readonly TeamGrant[], requested: string | undefined): TeamGrant | undefined {
  return grants.find((g) => same(g.key, requested)) ?? grants[0];
}

/** The base condition of the Team tab: case-insensitive, like the original. */
export function teamGrantWhere(grant: TeamGrant): SQL {
  const column = grant.kind === "branch" ? paRequests.branch : paRequests.submittedByDepartment;
  return sql`lower(${column}) = lower(${grant.value})`;
}
