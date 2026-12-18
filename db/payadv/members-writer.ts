/**
 * The people of one organisation: listing, adding, changing roles and links, switching their
 * membership on and off, and resetting a password. Every function takes the organisation id (the
 * signed-in person's own) and checks that each id that came from the browser belongs to it.
 *
 * Two things are deliberately never done here:
 *  - the ERP sign-in is never switched off or deleted (it may be shared with another organisation);
 *  - a password, name or email is only changed when the sign-in belongs to this organisation alone
 *    (see signInOwnedBy), so an organisation administrator can never take over an ERP user.
 */
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Auth } from "../../lib/auth/better-auth";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { appUsers, authSessions, authUsers, roles, teamMembers, userRoles } from "../schema";
import { paAuthorities, paBranches, paDepartments, paEmployees, paMemberRoles, paOrgMembers, paOrganizations, paRoles } from "../schema-payadv";
import { resetUserPassword } from "../user-writer";
import { FieldProblem, checkRoleChoice, cleanPersonEmail, cleanPersonMobile, cleanPersonName } from "../../lib/payadv/admin/members";
import { ORG_ADMIN_KEY } from "../../lib/payadv/admin/roles";
import { PAYDESK_ERP_ROLE } from "../../lib/payadv/permissions";
import { lockOrg } from "./config-writer";
import { addOrgMember } from "./org-writer";

const NOT_FOUND = "This person could not be found. Please refresh the page.";
export const LAST_ADMIN_MESSAGE = "There must always be at least one active Organisation Administrator. Make someone else an administrator first.";

/** Runs a pure cleaner and turns its FieldProblem into the message a person sees. */
function clean<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof FieldProblem) throw new UserFacingError(e.message);
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

export interface MemberRole {
  id: string;
  key: string | null;
  name: string;
  dashboardScope: string | null;
  scopeValue: string | null;
}

export interface MemberRow {
  memberId: string;
  appUserId: string;
  name: string;
  email: string | null;
  mobile: string | null;
  /** The membership of THIS organisation (not the ERP sign-in). */
  isActive: boolean;
  canSignIn: boolean;
  lastSignInAt: Date | null;
  mustChangePassword: boolean;
  employeeId: string | null;
  employeeName: string | null;
  authorityId: string | null;
  authorityName: string | null;
  roles: MemberRole[];
  /** True when the sign-in belongs to this organisation alone: only then may its password, name and email be changed here. */
  ownSignIn: boolean;
}

/** Which of these sign-ins belong to this organisation alone: no membership elsewhere and no ERP role other than "Payment Desk". */
export async function signInOwnedBy(db: DB | Tx, orgId: string, appUserIds: string[]): Promise<Set<string>> {
  if (!appUserIds.length) return new Set();
  const [elsewhere, otherRoles] = await Promise.all([
    db.select({ id: paOrgMembers.appUserId }).from(paOrgMembers).where(and(inArray(paOrgMembers.appUserId, appUserIds), ne(paOrgMembers.orgId, orgId))),
    db.select({ id: userRoles.userId }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(inArray(userRoles.userId, appUserIds), ne(roles.name, PAYDESK_ERP_ROLE))),
  ]);
  const shared = new Set([...elsewhere.map((r) => r.id), ...otherRoles.map((r) => r.id)]);
  return new Set(appUserIds.filter((id) => !shared.has(id)));
}

async function loadMembers(db: DB | Tx, orgId: string, onlyMemberId?: string): Promise<MemberRow[]> {
  const rows = await db
    .select({
      memberId: paOrgMembers.id,
      appUserId: paOrgMembers.appUserId,
      isActive: paOrgMembers.isActive,
      employeeId: paOrgMembers.employeeId,
      authorityId: paOrgMembers.authorityId,
      name: appUsers.fullName,
      email: appUsers.email,
      mobile: appUsers.mobile,
      canSignIn: appUsers.canSignIn,
      lastSignInAt: appUsers.lastSignInAt,
      mustChangePassword: appUsers.mustChangePassword,
    })
    .from(paOrgMembers)
    .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
    .where(and(eq(paOrgMembers.orgId, orgId), onlyMemberId ? eq(paOrgMembers.id, onlyMemberId) : undefined))
    .orderBy(desc(paOrgMembers.isActive), asc(appUsers.fullName));
  if (!rows.length) return [];
  const [roleRows, employees, authorities, owned] = await Promise.all([
    db
      .select({ memberId: paMemberRoles.memberId, id: paRoles.id, key: paRoles.key, name: paRoles.name, dashboardScope: paRoles.dashboardScope, scopeValue: paMemberRoles.scopeValue })
      .from(paMemberRoles)
      .innerJoin(paRoles, eq(paRoles.id, paMemberRoles.roleId))
      .where(and(eq(paMemberRoles.orgId, orgId), eq(paRoles.orgId, orgId)))
      .orderBy(asc(paRoles.name)),
    db.select({ id: paEmployees.id, name: paEmployees.fullName }).from(paEmployees).where(eq(paEmployees.orgId, orgId)),
    db.select({ id: paAuthorities.id, name: paAuthorities.name }).from(paAuthorities).where(eq(paAuthorities.orgId, orgId)),
    signInOwnedBy(db, orgId, rows.map((r) => r.appUserId)),
  ]);
  return rows.map((r) => ({
    ...r,
    employeeName: employees.find((e) => e.id === r.employeeId)?.name ?? null,
    authorityName: authorities.find((a) => a.id === r.authorityId)?.name ?? null,
    roles: roleRows.filter((x) => x.memberId === r.memberId).map((x) => ({ id: x.id, key: x.key, name: x.name, dashboardScope: x.dashboardScope, scopeValue: x.scopeValue })),
    ownSignIn: owned.has(r.appUserId),
  }));
}

export const listOrgMembers = (db: DB | Tx, orgId: string) => loadMembers(db, orgId);

export async function getOrgMember(db: DB | Tx, orgId: string, memberId: string): Promise<MemberRow | null> {
  return (await loadMembers(db, orgId, memberId))[0] ?? null;
}

/** What the add / edit form can choose from: this organisation's roles and (active) branches, departments, staff and authorities. */
export async function memberFormOptions(db: DB | Tx, orgId: string) {
  const [orgRoles, branches, departments, employees, authorities] = await Promise.all([
    db.select({ id: paRoles.id, key: paRoles.key, name: paRoles.name, description: paRoles.description, permissions: paRoles.permissions, dashboardScope: paRoles.dashboardScope }).from(paRoles).where(eq(paRoles.orgId, orgId)).orderBy(asc(paRoles.name)),
    db.select({ name: paBranches.name, isActive: paBranches.isActive }).from(paBranches).where(eq(paBranches.orgId, orgId)).orderBy(asc(paBranches.sortOrder), asc(paBranches.name)),
    db.select({ name: paDepartments.name, isActive: paDepartments.isActive }).from(paDepartments).where(eq(paDepartments.orgId, orgId)).orderBy(asc(paDepartments.sortOrder), asc(paDepartments.name)),
    db.select({ id: paEmployees.id, name: paEmployees.fullName, isActive: paEmployees.isActive }).from(paEmployees).where(eq(paEmployees.orgId, orgId)).orderBy(asc(paEmployees.fullName)),
    db.select({ id: paAuthorities.id, name: paAuthorities.name, isExecutive: paAuthorities.isExecutive, isActive: paAuthorities.isActive }).from(paAuthorities).where(eq(paAuthorities.orgId, orgId)).orderBy(asc(paAuthorities.name)),
  ]);
  return { roles: orgRoles, branches, departments, employees, authorities };
}
export type MemberFormOptions = Awaited<ReturnType<typeof memberFormOptions>>;

/** Members who are active, hold the Organisation Administrator role and can sign in. */
export async function activeAdminMemberIds(db: DB | Tx, orgId: string): Promise<string[]> {
  const rows = await db
    .select({ id: paOrgMembers.id })
    .from(paOrgMembers)
    .innerJoin(paMemberRoles, eq(paMemberRoles.memberId, paOrgMembers.id))
    .innerJoin(paRoles, eq(paRoles.id, paMemberRoles.roleId))
    .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
    .where(and(eq(paOrgMembers.orgId, orgId), eq(paOrgMembers.isActive, true), eq(paRoles.orgId, orgId), eq(paRoles.key, ORG_ADMIN_KEY), eq(appUsers.canSignIn, true), isNull(appUsers.deactivatedAt)));
  return [...new Set(rows.map((r) => r.id))];
}

// ---------------------------------------------------------------------------------------------
// Checks on what the browser sent
// ---------------------------------------------------------------------------------------------

export interface MemberLinks {
  roleIds: string[];
  employeeId?: string | null;
  authorityId?: string | null;
  /** roleId -> branch / department name. */
  scopes?: Record<string, string>;
}

const loadOrgRoles = (db: DB | Tx, orgId: string) =>
  db.select({ id: paRoles.id, key: paRoles.key, name: paRoles.name, permissions: paRoles.permissions, dashboardScope: paRoles.dashboardScope }).from(paRoles).where(eq(paRoles.orgId, orgId));

/**
 * Every role, the staff member, the authority and each branch / department named must belong to
 * THIS organisation. Returns the chosen roles with the scope values to store.
 */
async function checkLinks(db: DB | Tx, orgId: string, input: MemberLinks, selfMemberId: string | null) {
  const orgRoles = await loadOrgRoles(db, orgId);
  const choice = checkRoleChoice(orgRoles, { roleIds: input.roleIds, authorityId: input.authorityId, scopes: input.scopes });
  if (!choice.ok) throw new UserFacingError(choice.message);
  const chosen = orgRoles.filter((r) => choice.chosen.some((c) => c.id === r.id));

  if (input.employeeId) {
    const [e] = await db.select({ id: paEmployees.id }).from(paEmployees).where(and(eq(paEmployees.id, input.employeeId), eq(paEmployees.orgId, orgId)));
    if (!e) throw new UserFacingError("The staff member you chose could not be found. Please refresh the page.");
    const holders = await db
      .select({ name: appUsers.fullName, memberId: paOrgMembers.id })
      .from(paOrgMembers)
      .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
      .where(and(eq(paOrgMembers.orgId, orgId), eq(paOrgMembers.employeeId, input.employeeId), eq(paOrgMembers.isActive, true)));
    const other = holders.find((h) => h.memberId !== selfMemberId);
    if (other) throw new UserFacingError(`${other.name} is already linked to that staff member. Choose someone else, or switch ${other.name} off first.`);
  }
  if (input.authorityId) {
    const [a] = await db.select({ id: paAuthorities.id }).from(paAuthorities).where(and(eq(paAuthorities.id, input.authorityId), eq(paAuthorities.orgId, orgId)));
    if (!a) throw new UserFacingError("The Recommending Authority you chose could not be found. Please refresh the page.");
  }

  const scopes: Record<string, string> = {};
  for (const r of chosen.filter((x) => x.dashboardScope)) {
    const value = input.scopes![r.id].trim();
    const hit =
      r.dashboardScope === "branch"
        ? (await db.select({ id: paBranches.id }).from(paBranches).where(and(eq(paBranches.orgId, orgId), eq(paBranches.name, value))))[0]
        : (await db.select({ id: paDepartments.id }).from(paDepartments).where(and(eq(paDepartments.orgId, orgId), eq(paDepartments.name, value))))[0];
    if (!hit) throw new UserFacingError(`"${value}" is not one of this organisation's ${r.dashboardScope === "branch" ? "branches" : "departments"}. Add it first, or choose another.`);
    scopes[r.id] = value;
  }
  return { chosen, scopes };
}

// ---------------------------------------------------------------------------------------------
// Adding
// ---------------------------------------------------------------------------------------------

export interface MemberCreate extends MemberLinks {
  name: string;
  email: string;
  mobile?: string | null;
}

/**
 * Adds a person: a new ERP sign-in with a temporary password (it carries only the ERP role "Payment
 * Desk") and the membership with the roles. Everything is checked BEFORE the sign-in is made, so a
 * mistake in the form never leaves a sign-in without a membership. `addOrgMember` does the work.
 */
export async function createOrgMember(db: DB, auth: Auth, orgId: string, input: MemberCreate, makeTempPassword: () => string): Promise<{ memberId: string; appUserId: string; tempPassword: string; name: string }> {
  const name = clean(() => cleanPersonName(input.name));
  const email = clean(() => cleanPersonEmail(input.email));
  const mobile = clean(() => cleanPersonMobile(input.mobile));
  const [org] = await db.select({ id: paOrganizations.id }).from(paOrganizations).where(eq(paOrganizations.id, orgId));
  if (!org) throw new UserFacingError("This organisation could not be found. Please refresh the page.");
  const { chosen, scopes } = await checkLinks(db, orgId, input, null);
  const authorityId = input.authorityId ?? null;

  // `addOrgMember` (foundation) demands an authority link for ANY role holding authority.act, which
  // includes the Organisation Administrator role (it holds every permission). That role is exempt
  // here (roleNeedsAuthorityLink), so such a role is attached right after the sign-in is made.
  const deferred = chosen.filter((c) => c.permissions.includes("authority.act") && !authorityId);
  let first = chosen.filter((c) => !deferred.includes(c));
  if (deferred.length && !first.length) {
    const orgRoles = await loadOrgRoles(db, orgId);
    const plain = orgRoles.find((x) => x.key === "EMPLOYEE" && !x.dashboardScope && !x.permissions.includes("authority.act")) ?? orgRoles.find((x) => !x.dashboardScope && !x.permissions.includes("authority.act"));
    if (!plain) throw new UserFacingError("This organisation has no ordinary role to start a new person with. Create one under Roles first.");
    first = [plain];
  }
  const r = await addOrgMember(db, auth, orgId, { name, email, mobile, roleIds: first.map((c) => c.id), employeeId: input.employeeId ?? null, authorityId, scopes }, makeTempPassword);
  if (deferred.length) {
    await db.transaction(async (tx) => {
      await tx.delete(paMemberRoles).where(and(eq(paMemberRoles.memberId, r.memberId), eq(paMemberRoles.orgId, orgId)));
      await tx.insert(paMemberRoles).values(chosen.map((c) => ({ orgId, memberId: r.memberId, roleId: c.id, scopeValue: scopes[c.id] ?? null })));
    });
  }
  return { ...r, name };
}

// ---------------------------------------------------------------------------------------------
// Changing
// ---------------------------------------------------------------------------------------------

export interface MemberEdit extends MemberLinks {
  /** Only for a sign-in that belongs to this organisation alone; leave out to keep. */
  name?: string;
  mobile?: string | null;
  email?: string;
}

export async function updateOrgMember(db: DB, orgId: string, memberId: string, input: MemberEdit): Promise<{ name: string; changes: string[] }> {
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const [m] = await tx
      .select({ memberId: paOrgMembers.id, appUserId: paOrgMembers.appUserId, isActive: paOrgMembers.isActive, employeeId: paOrgMembers.employeeId, authorityId: paOrgMembers.authorityId, authUserId: appUsers.authUserId, teamMemberId: appUsers.teamMemberId, name: appUsers.fullName, email: appUsers.email, mobile: appUsers.mobile, canSignIn: appUsers.canSignIn, deactivatedAt: appUsers.deactivatedAt })
      .from(paOrgMembers)
      .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
      .where(and(eq(paOrgMembers.id, memberId), eq(paOrgMembers.orgId, orgId)));
    if (!m) throw new UserFacingError(NOT_FOUND);

    const { chosen, scopes } = await checkLinks(tx, orgId, input, memberId);
    const before = await tx
      .select({ roleId: paMemberRoles.roleId, scopeValue: paMemberRoles.scopeValue, key: paRoles.key, name: paRoles.name })
      .from(paMemberRoles)
      .innerJoin(paRoles, eq(paRoles.id, paMemberRoles.roleId))
      .where(and(eq(paMemberRoles.memberId, memberId), eq(paMemberRoles.orgId, orgId), eq(paRoles.orgId, orgId)));

    // The organisation must keep an active administrator.
    const wasAdmin = m.isActive && m.canSignIn && !m.deactivatedAt && before.some((b) => b.key === ORG_ADMIN_KEY);
    if (wasAdmin && !chosen.some((c) => c.key === ORG_ADMIN_KEY)) {
      const others = (await activeAdminMemberIds(tx, orgId)).filter((id) => id !== memberId);
      if (!others.length) throw new UserFacingError(LAST_ADMIN_MESSAGE);
    }

    const changes: string[] = [];
    let name = m.name;

    // Name, mobile and email belong to the sign-in: only when it belongs to this organisation alone.
    const wantsName = input.name !== undefined ? clean(() => cleanPersonName(input.name!)) : undefined;
    const wantsMobile = input.mobile !== undefined ? clean(() => cleanPersonMobile(input.mobile)) : undefined;
    const wantsEmail = input.email !== undefined ? clean(() => cleanPersonEmail(input.email!)) : undefined;
    const nameChanged = wantsName !== undefined && wantsName !== m.name;
    const mobileChanged = wantsMobile !== undefined && (wantsMobile ?? null) !== (m.mobile ?? null);
    const emailChanged = wantsEmail !== undefined && wantsEmail !== (m.email ?? "");
    if (nameChanged || mobileChanged || emailChanged) {
      if (!(await signInOwnedBy(tx, orgId, [m.appUserId])).has(m.appUserId)) {
        throw new UserFacingError("This person's sign-in is also used outside this organisation, so only they can change their name, mobile or email. You can still change their roles and links.");
      }
      if (emailChanged) {
        const taken = await tx.select({ id: appUsers.id }).from(appUsers).where(and(eq(appUsers.email, wantsEmail!), ne(appUsers.id, m.appUserId)));
        const takenAuth = await tx.select({ id: authUsers.id }).from(authUsers).where(and(eq(authUsers.email, wantsEmail!), m.authUserId ? ne(authUsers.id, m.authUserId) : undefined));
        if (taken.length || takenAuth.length) throw new UserFacingError("Someone already uses this email address.");
      }
      await tx
        .update(appUsers)
        .set({ ...(nameChanged ? { fullName: wantsName! } : {}), ...(mobileChanged ? { mobile: wantsMobile ?? null } : {}), ...(emailChanged ? { email: wantsEmail! } : {}), updatedAt: new Date() })
        .where(eq(appUsers.id, m.appUserId));
      await tx
        .update(teamMembers)
        .set({ ...(nameChanged ? { name: wantsName! } : {}), ...(mobileChanged ? { phone: wantsMobile ?? null } : {}), ...(emailChanged ? { email: wantsEmail! } : {}) })
        .where(eq(teamMembers.id, m.teamMemberId));
      if (m.authUserId && (nameChanged || emailChanged)) {
        await tx.update(authUsers).set({ ...(nameChanged ? { name: wantsName! } : {}), ...(emailChanged ? { email: wantsEmail! } : {}), updatedAt: new Date() }).where(eq(authUsers.id, m.authUserId));
        // A new sign-in email: they sign in again with it.
        if (emailChanged) await tx.delete(authSessions).where(eq(authSessions.userId, m.authUserId));
      }
      if (nameChanged) {
        changes.push("name");
        name = wantsName!;
      }
      if (mobileChanged) changes.push("mobile");
      if (emailChanged) changes.push("email");
    }

    const oldRoles = before.map((b) => `${b.roleId}:${b.scopeValue ?? ""}`).sort().join("|");
    const newRoles = chosen.map((c) => `${c.id}:${scopes[c.id] ?? ""}`).sort().join("|");
    if (oldRoles !== newRoles) {
      await tx.delete(paMemberRoles).where(and(eq(paMemberRoles.memberId, memberId), eq(paMemberRoles.orgId, orgId)));
      await tx.insert(paMemberRoles).values(chosen.map((c) => ({ orgId, memberId, roleId: c.id, scopeValue: scopes[c.id] ?? null })));
      changes.push(`roles: ${chosen.map((c) => c.name).join(", ")}`);
    }
    const employeeId = input.employeeId ?? null;
    const authorityId = input.authorityId ?? null;
    if (employeeId !== m.employeeId) changes.push("staff roster link");
    if (authorityId !== m.authorityId) changes.push("Recommending Authority link");
    if (employeeId !== m.employeeId || authorityId !== m.authorityId) {
      await tx.update(paOrgMembers).set({ employeeId, authorityId }).where(and(eq(paOrgMembers.id, memberId), eq(paOrgMembers.orgId, orgId)));
    }
    return { name, changes };
  });
}

/** Switches a person's membership of THIS organisation on or off. The ERP sign-in is not touched. */
export async function setOrgMemberActive(db: DB, orgId: string, memberId: string, active: boolean, actorMemberId: string | null): Promise<{ name: string }> {
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const [m] = await tx
      .select({ id: paOrgMembers.id, isActive: paOrgMembers.isActive, name: appUsers.fullName })
      .from(paOrgMembers)
      .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
      .where(and(eq(paOrgMembers.id, memberId), eq(paOrgMembers.orgId, orgId)));
    if (!m) throw new UserFacingError(NOT_FOUND);
    if (!active && m.isActive) {
      if (actorMemberId && memberId === actorMemberId) throw new UserFacingError("You can't switch off your own access. Ask another administrator.");
      const admins = await activeAdminMemberIds(tx, orgId);
      if (admins.includes(memberId) && admins.length === 1) throw new UserFacingError(LAST_ADMIN_MESSAGE);
    }
    await tx.update(paOrgMembers).set({ isActive: active }).where(and(eq(paOrgMembers.id, memberId), eq(paOrgMembers.orgId, orgId)));
    return { name: m.name };
  });
}

/** A new temporary password (shown once). Only for a sign-in that belongs to this organisation alone, and never for oneself. */
export async function resetOrgMemberPassword(db: DB, auth: Auth, orgId: string, memberId: string, makeTempPassword: () => string, actorMemberId: string | null): Promise<{ name: string; tempPassword: string }> {
  const [m] = await db
    .select({ appUserId: paOrgMembers.appUserId, name: appUsers.fullName })
    .from(paOrgMembers)
    .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
    .where(and(eq(paOrgMembers.id, memberId), eq(paOrgMembers.orgId, orgId)));
  if (!m) throw new UserFacingError(NOT_FOUND);
  if (actorMemberId && memberId === actorMemberId) throw new UserFacingError("Use the change password page in your own profile to change your own password.");
  if (!(await signInOwnedBy(db, orgId, [m.appUserId])).has(m.appUserId)) {
    throw new UserFacingError(`${m.name}'s sign-in is also used outside this organisation, so only they can change its password.`);
  }
  return resetUserPassword(db, auth, m.appUserId, makeTempPassword);
}
