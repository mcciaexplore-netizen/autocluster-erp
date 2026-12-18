/**
 * Enquiries a department-limited person (e.g. an HOD) may see and work: those of their
 * departments, plus any assigned to them. Everyone else: all enquiries (null scope).
 * Uses the ERP's existing department limits (roles marked "Can only act on their own departments").
 */
import "server-only";
import { inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { UserFacingError } from "@/db/quote-writer";
import { leads } from "@/db/schema";
import type { Grants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";

export interface LeadScope {
  depts: string[];
  memberId: string;
}

/** null = every enquiry. */
export function leadScopeOf(me: { grants: Grants; teamMemberId: string }, perm: Extract<Permission, "crm.view" | "crm.edit"> = "crm.view"): LeadScope | null {
  const g = me.grants[perm];
  if (g === true || g === undefined) return null;
  return { depts: g, memberId: me.teamMemberId };
}

/** A condition on the `leads` table (drizzle queries). */
export function leadScopeWhere(scope: LeadScope | null): SQL | undefined {
  if (!scope) return undefined;
  return leadScopeSql(scope, sql`${leads.id}`, sql`${leads.assignedTo}`);
}

/** The same for raw SQL, where the leads table is aliased (e.g. "l"). */
export function leadScopeRaw(scope: LeadScope | null, alias: "l" | "leads"): SQL {
  if (!scope) return sql`true`;
  return leadScopeSql(scope, sql.raw(`${alias}.id`), sql.raw(`${alias}.assigned_to`));
}

function leadScopeSql(scope: LeadScope, idCol: SQL, assignedCol: SQL): SQL {
  const depts = scope.depts.length ? scope.depts : ["-"];
  return sql`(exists (select 1 from lead_departments ld where ld.lead_id = ${idCol} and ld.dept_code = any(${sql.param(depts)}::text[])) or ${assignedCol} = ${scope.memberId})`;
}

export const OUT_OF_SCOPE = "You can only work on enquiries of your own departments, or ones assigned to you. Ask your admin if you need more.";

/** Throws a plain message unless every one of these enquiries is in the person's scope. */
export async function assertLeadsInScope(scope: LeadScope | null, leadIds: string[]) {
  if (!scope || !leadIds.length) return;
  const ids = [...new Set(leadIds)];
  const ok = await db
    .select({ id: leads.id })
    .from(leads)
    .where(sql`${inArray(leads.id, ids)} and ${leadScopeWhere(scope)}`);
  if (ok.length !== ids.length) throw new UserFacingError(OUT_OF_SCOPE);
}

/** For a new or changed enquiry: it must stay in the person's scope (one of their departments, or assigned to them). */
export function assertNewLeadInScope(scope: LeadScope | null, deptCodes: string[], assignedTo: string | null | undefined) {
  if (!scope) return;
  if (assignedTo === scope.memberId) return;
  if (deptCodes.some((d) => scope.depts.includes(d))) return;
  throw new UserFacingError("Please choose one of your departments, or assign the enquiry to yourself, so it stays where you can see it.");
}
