/**
 * Platform administration of the Payment Desk (ERP1's `payadv.platform` permission): creating an
 * organisation together with its first administrator, listing organisations, editing their
 * details, switching them off and on, adding administrators, and the one-time grant that lets the
 * ERP1 "Admin" role use the Payment Desk on databases that existed before the module.
 *
 * Nothing here reads an organisation's business data: only counts. Writers take `DB | Tx`, never
 * import Next.js, and throw UserFacingError for anything a person can fix.
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Auth } from "../../lib/auth/better-auth";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { ensureDefaultRoles } from "../role-writer";
import { appUsers, authUsers, rolePermissions, roles } from "../schema";
import { paMemberRoles, paOrgMembers, paOrganizations, paRefundRequests, paRequests, paRoles, type PaOrganization } from "../schema-payadv";
import { FieldProblem, cleanPersonEmail, cleanPersonMobile, cleanPersonName } from "../../lib/payadv/admin/members";
import { ORG_ADMIN_KEY } from "../../lib/payadv/admin/roles";
import { cleanOrgInput, createOrganization, updateOrganization, type OrgInput } from "./org-writer";
import { createOrgMember, resetOrgMemberPassword, signInOwnedBy } from "./members-writer";

/** What the ERP1 "Admin" role needs to open the Payment Desk's platform screens. */
export const PLATFORM_PERMISSIONS = ["payadv.access", "payadv.platform"] as const;

/** The permissions the ERP1 Admin role lacks (empty when it has them all, or when there is no Admin role yet). */
export async function adminPlatformAccessMissing(db: DB | Tx): Promise<string[]> {
  const [admin] = await db.select({ id: roles.id }).from(roles).where(eq(roles.name, "Admin"));
  if (!admin) return [];
  const have = new Set((await db.select({ p: rolePermissions.permission }).from(rolePermissions).where(eq(rolePermissions.roleId, admin.id))).map((r) => r.p));
  return PLATFORM_PERMISSIONS.filter((p) => !have.has(p));
}

/** Gives the ERP1 "Admin" role `payadv.access` and `payadv.platform` when it lacks them. Safe to repeat. Returns what was added. */
export async function ensureAdminPlatformAccess(db: DB | Tx): Promise<{ added: string[] }> {
  let [admin] = await db.select({ id: roles.id }).from(roles).where(eq(roles.name, "Admin"));
  if (!admin) {
    // A database with no roles at all: the defaults (which already include both permissions) are created.
    await ensureDefaultRoles(db);
    [admin] = await db.select({ id: roles.id }).from(roles).where(eq(roles.name, "Admin"));
  }
  const have = new Set((await db.select({ p: rolePermissions.permission }).from(rolePermissions).where(eq(rolePermissions.roleId, admin.id))).map((r) => r.p));
  const added = PLATFORM_PERMISSIONS.filter((p) => !have.has(p));
  if (added.length) await db.insert(rolePermissions).values(added.map((permission) => ({ roleId: admin.id, permission })));
  return { added: [...added] };
}

/** Names of the ERP roles that can't open the Payment Desk (they lack `payadv.access`), in the order the ERP lists roles. */
export async function rolesLackingPaymentDeskAccess(db: DB | Tx): Promise<string[]> {
  const rows = await db
    .select({ name: roles.name })
    .from(roles)
    .where(sql`not exists (select 1 from ${rolePermissions} where ${rolePermissions.roleId} = ${roles.id} and ${rolePermissions.permission} = 'payadv.access')`)
    .orderBy(asc(roles.sortOrder), asc(roles.name));
  return rows.map((r) => r.name);
}

/**
 * For ERP databases made before every role carried the Payment Desk door: adds `payadv.access` to
 * every ERP role that lacks it. Only the Admin role also gets `payadv.platform` (as ensureAdminPlatformAccess).
 * Safe to repeat. Returns the names of the roles that were changed.
 */
export async function ensureAllRolesPaymentDeskAccess(db: DB | Tx): Promise<{ rolesChanged: string[] }> {
  const admin = await ensureAdminPlatformAccess(db);
  const lacking = await db
    .select({ id: roles.id, name: roles.name })
    .from(roles)
    .where(sql`not exists (select 1 from ${rolePermissions} where ${rolePermissions.roleId} = ${roles.id} and ${rolePermissions.permission} = 'payadv.access')`)
    .orderBy(asc(roles.sortOrder), asc(roles.name));
  if (lacking.length) await db.insert(rolePermissions).values(lacking.map((r) => ({ roleId: r.id, permission: "payadv.access" }))).onConflictDoNothing();
  const changed = new Set<string>(admin.added.length ? ["Admin"] : []);
  for (const r of lacking) changed.add(r.name);
  return { rolesChanged: [...changed] };
}

// ---------------------------------------------------------------------------------------------
// Reading (counts only, never an organisation's business data)
// ---------------------------------------------------------------------------------------------

export async function listOrganizations(db: DB | Tx) {
  return db
    .select({
      id: paOrganizations.id,
      name: paOrganizations.name,
      code: paOrganizations.code,
      isActive: paOrganizations.isActive,
      createdAt: paOrganizations.createdAt,
      people: sql<number>`(select count(*)::int from ${paOrgMembers} where ${paOrgMembers.orgId} = ${paOrganizations.id} and ${paOrgMembers.isActive})`,
    })
    .from(paOrganizations)
    .orderBy(desc(paOrganizations.isActive), asc(paOrganizations.name));
}
export type OrganizationRow = Awaited<ReturnType<typeof listOrganizations>>[number];

/** One organisation: its details, its administrators and counts. */
export async function getOrganizationSummary(db: DB | Tx, orgId: string) {
  const [org] = await db.select().from(paOrganizations).where(eq(paOrganizations.id, orgId));
  if (!org) return null;
  const admins = await db
    .select({ memberId: paOrgMembers.id, appUserId: paOrgMembers.appUserId, name: appUsers.fullName, email: appUsers.email, isActive: paOrgMembers.isActive, lastSignInAt: appUsers.lastSignInAt, mustChangePassword: appUsers.mustChangePassword })
    .from(paOrgMembers)
    .innerJoin(paMemberRoles, eq(paMemberRoles.memberId, paOrgMembers.id))
    .innerJoin(paRoles, eq(paRoles.id, paMemberRoles.roleId))
    .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
    .where(and(eq(paOrgMembers.orgId, orgId), eq(paRoles.orgId, orgId), eq(paRoles.key, ORG_ADMIN_KEY)))
    .orderBy(desc(paOrgMembers.isActive), asc(appUsers.fullName));
  const owned = await signInOwnedBy(db, orgId, admins.map((a) => a.appUserId));
  const [[members], [requests], [refunds]] = await Promise.all([
    db.select({ active: sql<number>`count(*) filter (where ${paOrgMembers.isActive})::int`, total: sql<number>`count(*)::int` }).from(paOrgMembers).where(eq(paOrgMembers.orgId, orgId)),
    db.select({ n: sql<number>`count(*)::int` }).from(paRequests).where(eq(paRequests.orgId, orgId)),
    db.select({ n: sql<number>`count(*)::int` }).from(paRefundRequests).where(eq(paRefundRequests.orgId, orgId)),
  ]);
  return {
    org,
    admins: admins.map((a) => ({ ...a, ownSignIn: owned.has(a.appUserId) })),
    counts: { peopleActive: members.active, peopleTotal: members.total, requests: requests.n + refunds.n },
  };
}
export type OrganizationSummary = NonNullable<Awaited<ReturnType<typeof getOrganizationSummary>>>;

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

export interface FirstAdminInput {
  name: string;
  email: string;
  mobile?: string | null;
}

function cleanAdmin(v: FirstAdminInput) {
  try {
    return { name: cleanPersonName(v.name), email: cleanPersonEmail(v.email), mobile: cleanPersonMobile(v.mobile) };
  } catch (e) {
    if (e instanceof FieldProblem) throw new UserFacingError(e.message);
    throw e;
  }
}

async function emailInUse(db: DB | Tx, email: string): Promise<boolean> {
  const [a] = await db.select({ id: appUsers.id }).from(appUsers).where(eq(appUsers.email, email));
  const [b] = await db.select({ id: authUsers.id }).from(authUsers).where(eq(authUsers.email, email));
  return !!(a || b);
}

async function orgAdminRoleId(db: DB | Tx, orgId: string): Promise<string> {
  const [r] = await db.select({ id: paRoles.id }).from(paRoles).where(and(eq(paRoles.orgId, orgId), eq(paRoles.key, ORG_ADMIN_KEY)));
  if (!r) throw new UserFacingError("This organisation has no Organisation Administrator role. Please contact the person who set up the Payment Desk.");
  return r.id;
}

/**
 * Creates an organisation with its defaults AND its first administrator in one step. The details and
 * the administrator's email are checked before anything is written. The administrator gets a
 * temporary password (returned once, never stored in plain text).
 */
export async function createOrganizationWithAdmin(db: DB, auth: Auth, input: OrgInput, admin: FirstAdminInput, makeTempPassword: () => string): Promise<{ org: PaOrganization; admin: { memberId: string; name: string; email: string; tempPassword: string } }> {
  cleanOrgInput(input); // throws for anything wrong with the organisation's details
  const a = cleanAdmin(admin);
  if (await emailInUse(db, a.email)) throw new UserFacingError("Someone already uses this email address. The administrator needs an email address that no one in the ERP uses yet.");
  const org = await createOrganization(db, input);
  try {
    const r = await createOrgMember(db, auth, org.id, { name: a.name, email: a.email, mobile: a.mobile, roleIds: [await orgAdminRoleId(db, org.id)] }, makeTempPassword);
    return { org, admin: { memberId: r.memberId, name: r.name, email: a.email, tempPassword: r.tempPassword } };
  } catch (e) {
    const why = e instanceof UserFacingError ? e.message : "an unexpected problem";
    throw new UserFacingError(`${org.name} was created, but its administrator could not be added: ${why} Open ${org.name} under Organisations to add an administrator.`);
  }
}

/** Another administrator for an organisation (a new sign-in with a temporary password). */
export async function addOrganizationAdmin(db: DB, auth: Auth, orgId: string, admin: FirstAdminInput, makeTempPassword: () => string) {
  const a = cleanAdmin(admin);
  return createOrgMember(db, auth, orgId, { name: a.name, email: a.email, mobile: a.mobile, roleIds: [await orgAdminRoleId(db, orgId)] }, makeTempPassword);
}

/** Edits the organisation's details. The code is fixed once the organisation exists. */
export async function updateOrganizationDetails(db: DB, orgId: string, input: Omit<OrgInput, "code">): Promise<PaOrganization> {
  return updateOrganization(db, orgId, input);
}

/** Switches an organisation off (nobody in it can open the Payment Desk; nothing is deleted) or back on. */
export async function setOrganizationActive(db: DB, orgId: string, active: boolean): Promise<PaOrganization> {
  const [org] = await db.update(paOrganizations).set({ isActive: active }).where(eq(paOrganizations.id, orgId)).returning();
  if (!org) throw new UserFacingError("This organisation could not be found. Please refresh the page.");
  return org;
}

/** Resets the password of one of the organisation's administrators (only when the sign-in belongs to that organisation alone). */
export async function resetOrganizationAdminPassword(db: DB, auth: Auth, orgId: string, memberId: string, makeTempPassword: () => string) {
  const [isAdmin] = await db
    .select({ id: paOrgMembers.id })
    .from(paOrgMembers)
    .innerJoin(paMemberRoles, eq(paMemberRoles.memberId, paOrgMembers.id))
    .innerJoin(paRoles, eq(paRoles.id, paMemberRoles.roleId))
    .where(and(eq(paOrgMembers.id, memberId), eq(paOrgMembers.orgId, orgId), eq(paRoles.orgId, orgId), eq(paRoles.key, ORG_ADMIN_KEY)));
  if (!isAdmin) throw new UserFacingError("This administrator could not be found. Please refresh the page.");
  return resetOrgMemberPassword(db, auth, orgId, memberId, makeTempPassword, null);
}

