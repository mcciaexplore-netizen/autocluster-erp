import "server-only";
import { and, desc, eq } from "drizzle-orm";
import type { AprAdminAudit, AprUserRole } from "../types";
import { aprAdminAudit, aprUserRoles, db } from "./db";

/**
 * Store: the module roles granted inside the Approval System (table `apr_user_roles`: viewer and approvals_admin) and the admin audit log
 * (table `apr_admin_audit`: every admin change to masters, rules, roles and settings). Used by host-adapter.ts, roles.ts and audit.ts.
 */

/**
 * The module roles granted to one person (role names such as "viewer" or "approvals_admin"). host-adapter.ts keeps the ones it recognises.
 * Runs on every request (resolveAccess).
 *
 * @original lib/approvals/host-adapter.ts, rolesFor():
 * ```ts
 * const granted = await db.select({ role: aprUserRoles.role }).from(aprUserRoles).where(eq(aprUserRoles.userId, userId));
 * ```
 */
export async function listGrantedRoles(userId: string): Promise<string[]> {
  const granted = await db.select({ role: aprUserRoles.role }).from(aprUserRoles).where(eq(aprUserRoles.userId, userId));
  return granted.map((g) => g.role);
}

/**
 * Every role grant of every person, for the User Permissions screen.
 *
 * @original lib/approvals/roles.ts, listRoleAssignments():
 * ```ts
 * db.select().from(aprUserRoles)
 * ```
 */
export async function listUserRoles(): Promise<AprUserRole[]> {
  return db.select().from(aprUserRoles);
}

/**
 * Grants a module role to a person. Granting twice is harmless (the pair userId + role is unique; a repeat does nothing).
 *
 * @original lib/approvals/roles.ts, setRole():
 * ```ts
 * await db.insert(aprUserRoles).values({ userId, role, grantedById: actor.id }).onConflictDoNothing();
 * ```
 */
export async function insertUserRole(userId: string, role: "viewer" | "approvals_admin", grantedById: string): Promise<void> {
  await db.insert(aprUserRoles).values({ userId, role, grantedById }).onConflictDoNothing();
}

/**
 * Takes a module role away from a person.
 *
 * @original lib/approvals/roles.ts, setRole():
 * ```ts
 * await db.delete(aprUserRoles).where(and(eq(aprUserRoles.userId, userId), eq(aprUserRoles.role, role)));
 * ```
 */
export async function deleteUserRole(userId: string, role: "viewer" | "approvals_admin"): Promise<void> {
  await db.delete(aprUserRoles).where(and(eq(aprUserRoles.userId, userId), eq(aprUserRoles.role, role)));
}

/**
 * The admin audit log, newest first, at most `limit` rows.
 *
 * @original lib/approvals/roles.ts, listAudit():
 * ```ts
 * return db.select().from(aprAdminAudit).orderBy(desc(aprAdminAudit.createdAt)).limit(limit);
 * ```
 */
export async function listAdminAudit(limit: number): Promise<AprAdminAudit[]> {
  return db.select().from(aprAdminAudit).orderBy(desc(aprAdminAudit.createdAt)).limit(limit);
}

/** What recordAudit saves: one row of the admin audit log (`id` and `createdAt` are generated). `before` and `after` are JSON, or null. */
export type AdminAuditInput = {
  actorUserId: string;
  actorName: string;
  entity: string;
  entityId: string | null;
  action: string;
  summary: string;
  before: unknown;
  after: unknown;
};

/**
 * Appends one row to the admin audit log (append only).
 *
 * @original lib/approvals/audit.ts, recordAudit():
 * ```ts
 * await db.insert(aprAdminAudit).values({
 *   actorUserId: actor.id, actorName: actor.name, entity, entityId, action, summary,
 *   before: before === undefined ? null : before, after: after === undefined ? null : after,
 * });
 * ```
 */
export async function insertAdminAudit(entry: AdminAuditInput): Promise<void> {
  await db.insert(aprAdminAudit).values({
    actorUserId: entry.actorUserId, actorName: entry.actorName, entity: entry.entity, entityId: entry.entityId, action: entry.action, summary: entry.summary,
    before: entry.before === undefined ? null : entry.before, after: entry.after === undefined ? null : entry.after,
  });
}
