/**
 * Who may SEE which requests (the port of the original `dashboard-scope.ts` + `attachment-access.ts`).
 * One place, so a list, a detail page, a PDF, an attachment download and an Excel export can never
 * disagree about a row. Every query that lists or opens a `pa_requests` row must use `requestScopeWhere`
 * (list) or `canViewRequestRow` (one row). The organisation is always part of the condition.
 *
 * A person sees a request when ANY of these holds (all inside their own organisation):
 *  - they hold `finance.view` (Finance: every request);
 *  - they submitted it (their sign-in email, or their membership, is the submitter);
 *  - they hold `authority.act` and are linked to the Recommending Authority it names;
 *  - they hold `view.branch` and its branch is one of their role's branches (case-insensitive);
 *  - they hold `view.department` and the submitter's department is one of their role's departments (case-insensitive).
 * Approval levels (workflow stages assigned to a person) are checked by `canViewRequest` below, because
 * they depend on the request's own stage plan.
 * Anyone else gets "not found" (404), never "forbidden", so ids can't be probed.
 */
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { DB, Tx } from "@/db/client";
import { paRequestApprovals, paRequests, type PaRequest } from "@/db/schema-payadv";
import type { PaContext } from "@/lib/payadv/context";
import { paCan } from "@/lib/payadv/context";

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

export type ScopeRow = Pick<PaRequest, "submittedByEmail" | "submittedByMemberId" | "branch" | "submittedByDepartment" | "recommendingAuthorityId">;

/** True when this person may see the request, from the request's own fields (no stage plan). */
export function canViewRequestRow(ctx: PaContext, row: ScopeRow): boolean {
  if (paCan(ctx, "finance.view")) return true;
  if (same(row.submittedByEmail, ctx.user.email) || (row.submittedByMemberId && row.submittedByMemberId === ctx.member.id)) return true;
  if (paCan(ctx, "authority.act") && ctx.member.authorityId && row.recommendingAuthorityId === ctx.member.authorityId) return true;
  if (paCan(ctx, "view.branch") && ctx.scopes.branches.some((b) => same(b, row.branch))) return true;
  if (paCan(ctx, "view.department") && ctx.scopes.departments.some((d) => same(d, row.submittedByDepartment))) return true;
  return false;
}

/**
 * The WHERE condition for a LIST: this organisation's requests that the person may see. AND any filters
 * and search on top of it, never instead of it. `approverRequestIds` are the requests where the person has
 * an assigned approval level or has already acted on one (see `requestIdsActedOnBy`).
 */
export function requestScopeWhere(ctx: PaContext, approverRequestIds: readonly string[] = []): SQL {
  const inOrg = eq(paRequests.orgId, ctx.org.id);
  if (paCan(ctx, "finance.view")) return inOrg;
  const parts: SQL[] = [
    eq(sql`lower(${paRequests.submittedByEmail})`, ctx.user.email.trim().toLowerCase()),
    eq(paRequests.submittedByMemberId, ctx.member.id),
  ];
  if (paCan(ctx, "authority.act") && ctx.member.authorityId) parts.push(eq(paRequests.recommendingAuthorityId, ctx.member.authorityId));
  if (paCan(ctx, "view.branch") && ctx.scopes.branches.length) parts.push(inArray(sql`lower(${paRequests.branch})`, ctx.scopes.branches.map((b) => b.trim().toLowerCase())));
  if (paCan(ctx, "view.department") && ctx.scopes.departments.length) parts.push(inArray(sql`lower(${paRequests.submittedByDepartment})`, ctx.scopes.departments.map((d) => d.trim().toLowerCase())));
  if (approverRequestIds.length) parts.push(inArray(paRequests.id, [...approverRequestIds]));
  return and(inOrg, or(...parts))!;
}

/** Requests of this organisation on which the member has already recorded an approval-level decision (they keep seeing them). */
export async function requestIdsActedOnBy(db: DB | Tx, ctx: PaContext): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: paRequestApprovals.requestId })
    .from(paRequestApprovals)
    .where(and(eq(paRequestApprovals.orgId, ctx.org.id), eq(paRequestApprovals.actedByMemberId, ctx.member.id)));
  return rows.map((r) => r.id).filter((x): x is string => !!x);
}

/**
 * One request, full check: the row-level rule above, plus "the person is an assigned approver of one of
 * this request's approval levels, or has acted on it". Use this for detail pages, PDFs and downloads.
 */
export async function canViewRequest(db: DB | Tx, ctx: PaContext, row: ScopeRow & Pick<PaRequest, "id" | "stagePlan">): Promise<boolean> {
  if (canViewRequestRow(ctx, row)) return true;
  if (!paCan(ctx, "approval.act")) return false;
  const [acted] = await db
    .select({ id: paRequestApprovals.id })
    .from(paRequestApprovals)
    .where(and(eq(paRequestApprovals.orgId, ctx.org.id), eq(paRequestApprovals.requestId, row.id), eq(paRequestApprovals.actedByMemberId, ctx.member.id)))
    .limit(1);
  if (acted) return true;
  const { canMemberActOnStage } = await import("@/db/payadv/approval-writer");
  for (const stage of row.stagePlan.filter((s) => s.kind === "APPROVAL")) {
    if (await canMemberActOnStage(db, ctx.org.id, ctx.member.id, stage, { submittedByMemberId: row.submittedByMemberId, submittedByEmail: row.submittedByEmail, submittedByDepartment: row.submittedByDepartment, recommendingAuthorityId: row.recommendingAuthorityId })) return true;
  }
  return false;
}
