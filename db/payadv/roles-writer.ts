/**
 * The roles of one organisation (pa_roles): list, create, change, copy, delete. Every function
 * takes the organisation id (the signed-in person's own) and only touches roles of that
 * organisation; a role id from the browser that belongs to another organisation is "not found".
 *
 * The system role (key ORG_ADMIN) always has every permission, can't be renamed, limited to a
 * branch or department, or deleted. A role that people hold, or that a workflow stage names as its
 * approver, can't be deleted. A change applies on each person's next click: permissions are read
 * from the role on every request (lib/payadv/context.ts).
 */
import { and, asc, eq, sql } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { appUsers } from "../schema";
import { paMemberRoles, paOrgMembers, paRoles, paWorkflowStages, paWorkflows } from "../schema-payadv";
import { cleanRoleEdit, copyName, ORG_ADMIN_KEY, type RoleEdit } from "../../lib/payadv/admin/roles";
import { ALL_PA_PERMISSIONS, PA_PERMISSIONS, type PaPermission } from "../../lib/payadv/permissions";
import { lockOrg } from "./config-writer";

const NOT_FOUND = "This role could not be found. Please refresh the page.";
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

export async function listOrgRoles(db: DB | Tx, orgId: string) {
  const rows = await db.select().from(paRoles).where(eq(paRoles.orgId, orgId)).orderBy(asc(paRoles.name));
  const counts = await db
    .select({ roleId: paMemberRoles.roleId, total: sql<number>`count(*)::int`, active: sql<number>`count(*) filter (where ${paOrgMembers.isActive})::int` })
    .from(paMemberRoles)
    .innerJoin(paOrgMembers, eq(paOrgMembers.id, paMemberRoles.memberId))
    .where(and(eq(paMemberRoles.orgId, orgId), eq(paOrgMembers.orgId, orgId)))
    .groupBy(paMemberRoles.roleId);
  return rows
    .map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      description: r.description,
      permissions: r.permissions,
      dashboardScope: r.dashboardScope,
      isSystem: r.isSystem,
      peopleActive: counts.find((c) => c.roleId === r.id)?.active ?? 0,
      peopleTotal: counts.find((c) => c.roleId === r.id)?.total ?? 0,
    }))
    .sort((a, b) => Number(b.isSystem) - Number(a.isSystem) || a.name.localeCompare(b.name));
}
export type OrgRoleRow = Awaited<ReturnType<typeof listOrgRoles>>[number];

/** One role of this organisation with the people who hold it, or null (also for another organisation's role). */
export async function getOrgRole(db: DB | Tx, orgId: string, roleId: string) {
  const [role] = await db.select().from(paRoles).where(and(eq(paRoles.id, roleId), eq(paRoles.orgId, orgId)));
  if (!role) return null;
  const holders = await db
    .select({ memberId: paOrgMembers.id, name: appUsers.fullName, isActive: paOrgMembers.isActive, scopeValue: paMemberRoles.scopeValue })
    .from(paMemberRoles)
    .innerJoin(paOrgMembers, eq(paOrgMembers.id, paMemberRoles.memberId))
    .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
    .where(and(eq(paMemberRoles.roleId, roleId), eq(paMemberRoles.orgId, orgId), eq(paOrgMembers.orgId, orgId)))
    .orderBy(asc(appUsers.fullName));
  return { ...role, holders };
}
export type OrgRoleDetail = NonNullable<Awaited<ReturnType<typeof getOrgRole>>>;

async function assertNameFree(tx: Tx, orgId: string, name: string, exceptId: string | null) {
  const rows = await tx.select({ id: paRoles.id }).from(paRoles).where(and(eq(paRoles.orgId, orgId), sql`lower(${paRoles.name}) = lower(${name})`));
  if (rows.some((r) => r.id !== exceptId)) throw new UserFacingError(`There is already a role called "${name}".`);
}

/** Creates (id null) or changes a role. Returns the id and what changed, in words. */
export async function saveOrgRole(db: DB, orgId: string, id: string | null, input: RoleEdit): Promise<{ id: string; created: boolean; changes: string[] }> {
  const cleaned = cleanRoleEdit(input);
  if (!cleaned.ok) throw new UserFacingError(cleaned.message);
  const v = cleaned.role;
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    if (id == null) {
      await assertNameFree(tx, orgId, v.name, null);
      const [row] = await tx.insert(paRoles).values({ orgId, key: null, name: v.name, description: v.description, permissions: v.permissions, dashboardScope: v.dashboardScope, isSystem: false }).returning({ id: paRoles.id });
      return { id: row.id, created: true, changes: ["created"] };
    }
    const [before] = await tx.select().from(paRoles).where(and(eq(paRoles.id, id), eq(paRoles.orgId, orgId))).for("update");
    if (!before) throw new UserFacingError(NOT_FOUND);

    let permissions: PaPermission[] = v.permissions;
    if (before.key === ORG_ADMIN_KEY) {
      if (v.name !== before.name) throw new UserFacingError("The Organisation Administrator role can't be renamed.");
      if (v.dashboardScope) throw new UserFacingError("The Organisation Administrator role always looks at the whole organisation.");
      if (ALL_PA_PERMISSIONS.some((p) => !v.permissions.includes(p))) throw new UserFacingError("The Organisation Administrator role always keeps every permission.");
      permissions = [...ALL_PA_PERMISSIONS];
    }
    await assertNameFree(tx, orgId, v.name, id);

    const holders = await tx
      .select({ memberId: paOrgMembers.id, name: appUsers.fullName, isActive: paOrgMembers.isActive, authorityId: paOrgMembers.authorityId })
      .from(paMemberRoles)
      .innerJoin(paOrgMembers, eq(paOrgMembers.id, paMemberRoles.memberId))
      .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
      .where(and(eq(paMemberRoles.roleId, id), eq(paMemberRoles.orgId, orgId), eq(paOrgMembers.orgId, orgId)));

    // A role the people already hold can't switch to a different kind of limit: they have no branch / department chosen for it.
    const scopeChanged = (before.dashboardScope ?? null) !== v.dashboardScope;
    if (scopeChanged && holders.length && v.dashboardScope) {
      throw new UserFacingError(`${people(holders.length)} already ${holders.length === 1 ? "has" : "have"} this role, and none of them has a ${v.dashboardScope} chosen for it. Use "Copy role", limit the copy to a ${v.dashboardScope}, and give the copy to the people who need it.`);
    }
    // Acting as a Recommending Authority needs the person linked to an authority.
    if (permissions.includes("authority.act") && !before.permissions.includes("authority.act")) {
      const unlinked = holders.filter((h) => h.isActive && !h.authorityId);
      if (unlinked.length) {
        throw new UserFacingError(`${unlinked.map((u) => u.name).join(", ")} ${unlinked.length === 1 ? "has" : "have"} this role but ${unlinked.length === 1 ? "isn't" : "aren't"} linked to a Recommending Authority. Link ${unlinked.length === 1 ? "them" : "each of them"} first (People > the person > Recommending Authority), then add this permission.`);
      }
    }

    const added = permissions.filter((p) => !before.permissions.includes(p));
    const removed = before.permissions.filter((p) => !permissions.includes(p as PaPermission));
    const label = (p: string) => (p in PA_PERMISSIONS ? PA_PERMISSIONS[p as PaPermission].label : p);
    const changes: string[] = [];
    if (v.name !== before.name) changes.push(`renamed from ${before.name}`);
    if (v.description !== before.description) changes.push("description");
    if (scopeChanged) changes.push(`dashboard limit: ${v.dashboardScope ?? "whole organisation"}`);
    if (added.length) changes.push(`added: ${added.map(label).join("; ")}`);
    if (removed.length) changes.push(`removed: ${removed.map(label).join("; ")}`);

    await tx.update(paRoles).set({ name: v.name, description: v.description, permissions, dashboardScope: v.dashboardScope }).where(and(eq(paRoles.id, id), eq(paRoles.orgId, orgId)));
    // No limit any more: the people's branch / department choices for this role no longer mean anything.
    if (scopeChanged && !v.dashboardScope) await tx.update(paMemberRoles).set({ scopeValue: null }).where(and(eq(paMemberRoles.roleId, id), eq(paMemberRoles.orgId, orgId)));
    return { id, created: false, changes };
  });
}

/** "Copy role": the same permissions and limit under a free name. The copy is an ordinary role. */
export async function copyOrgRole(db: DB, orgId: string, id: string): Promise<{ id: string; name: string }> {
  const [r] = await db.select().from(paRoles).where(and(eq(paRoles.id, id), eq(paRoles.orgId, orgId)));
  if (!r) throw new UserFacingError(NOT_FOUND);
  const taken = (await db.select({ name: paRoles.name }).from(paRoles).where(eq(paRoles.orgId, orgId))).map((x) => x.name);
  const name = copyName(r.name, taken);
  const made = await saveOrgRole(db, orgId, null, { name, description: r.description, permissions: r.permissions, dashboardScope: r.dashboardScope });
  return { id: made.id, name };
}

/** Deletes a role nobody holds and no workflow uses. */
export async function deleteOrgRole(db: DB, orgId: string, id: string): Promise<{ name: string }> {
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const [r] = await tx.select().from(paRoles).where(and(eq(paRoles.id, id), eq(paRoles.orgId, orgId))).for("update");
    if (!r) throw new UserFacingError(NOT_FOUND);
    if (r.isSystem || r.key === ORG_ADMIN_KEY) throw new UserFacingError("The Organisation Administrator role can't be deleted.");
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(paMemberRoles).where(and(eq(paMemberRoles.roleId, id), eq(paMemberRoles.orgId, orgId)));
    if (n > 0) throw new UserFacingError(`${people(n)} ${n === 1 ? "has" : "have"} this role. Give them another role first.`);
    const used = await tx
      .select({ name: paWorkflows.name })
      .from(paWorkflowStages)
      .innerJoin(paWorkflows, eq(paWorkflows.id, paWorkflowStages.workflowId))
      .where(and(eq(paWorkflowStages.approverRoleId, id), eq(paWorkflowStages.orgId, orgId)));
    if (used.length) throw new UserFacingError(`This role approves a step in the workflow "${used[0].name}". Change that workflow first.`);
    await tx.delete(paRoles).where(and(eq(paRoles.id, id), eq(paRoles.orgId, orgId)));
    return { name: r.name };
  });
}
