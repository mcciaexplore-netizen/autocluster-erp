/**
 * Putting people who ALREADY have an ERP sign-in into an organisation: the platform administrator's
 * job (ERP1's `payadv.platform`), never an organisation administrator's, because the list of ERP
 * sign-ins shows other organisations' people.
 *
 * What is never touched: the person's ERP roles, their team-member row, their password and their
 * sign-in. Only a membership of THIS organisation and its role are written. A person who is already
 * an active member keeps their roles. A person may belong to several organisations.
 */
import { and, asc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { appUsers, rolePermissions, roles, userRoles } from "../schema";
import { paAuditLog, paMemberRoles, paOrgMembers, paOrganizations, paRoles } from "../schema-payadv";
import { isDemoMode } from "../../lib/auth/demo-mode";
import { likeEscape } from "../../lib/payadv/admin/audit-filters";
import { ENROL_MAX_IDS, defaultEnrolRoleId, enrolRoleProblem } from "../../lib/payadv/admin/enrol";
import { isUuid } from "../../lib/payadv/admin/member-filters";
import { lockOrg, type AuditActor } from "./config-writer";
import { attachMember } from "./org-writer";

export const ALREADY_MEMBER = "already a member";
export const NO_ERP_SIGN_IN = "has no active ERP sign-in";
export const NOT_FOUND_PERSON = "could not be found";

/** An ERP sign-in that can be put into an organisation: it has a sign-in account, may sign in, and is not deactivated (demo accounts only on the demo site). */
const eligible = () => [isNotNull(appUsers.authUserId), eq(appUsers.canSignIn, true), isNull(appUsers.deactivatedAt), isDemoMode() ? undefined : eq(appUsers.isDemo, false)];
const notActiveHere = (orgId: string) => sql`not exists (select 1 from ${paOrgMembers} where ${paOrgMembers.appUserId} = ${appUsers.id} and ${paOrgMembers.orgId} = ${orgId} and ${paOrgMembers.isActive})`;
const activeElsewhere = (orgId: string) => sql`exists (select 1 from ${paOrgMembers} where ${paOrgMembers.appUserId} = ${appUsers.id} and ${paOrgMembers.orgId} <> ${orgId} and ${paOrgMembers.isActive})`;

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

export interface EnrollableUser {
  appUserId: string;
  name: string;
  email: string | null;
  erpRoles: string[];
  /** False when none of their ERP roles allows the Payment Desk (the ERP role must carry "payadv.access"). */
  erpRoleAllowsDesk: boolean;
  /** Organisations (other than this one) the person already belongs to. */
  otherOrganisations: string[];
  /** They were a member of this organisation before and are switched off: adding them switches them back on. */
  switchedOffHere: boolean;
}

/** ERP role names (and whether any carries the Payment Desk permission) for these people. */
async function erpRolesOf(db: DB | Tx, appUserIds: string[]) {
  const rows = appUserIds.length
    ? await db
        .select({ userId: userRoles.userId, name: roles.name, allowsDesk: sql<boolean>`exists (select 1 from ${rolePermissions} where ${rolePermissions.roleId} = ${roles.id} and ${rolePermissions.permission} = 'payadv.access')` })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(inArray(userRoles.userId, appUserIds))
        .orderBy(asc(roles.sortOrder), asc(roles.name))
    : [];
  return (id: string) => {
    const mine = rows.filter((r) => r.userId === id);
    return { names: mine.map((r) => r.name), allowsDesk: mine.some((r) => r.allowsDesk) };
  };
}

/**
 * The ERP sign-ins that could be added to this organisation (not already ACTIVE members of it),
 * by name, with the roles they have in the ERP. `matching` counts the search, `everyone` ignores it,
 * `everyoneElsewhere` is how many of everyone already belong to another organisation.
 */
export async function listEnrollableErpUsers(db: DB | Tx, orgId: string, opts: { q?: string; limit?: number } = {}) {
  const q = opts.q?.trim();
  const base = [...eligible(), notActiveHere(orgId)];
  const search = q ? or(ilike(appUsers.fullName, `%${likeEscape(q)}%`), ilike(appUsers.email, `%${likeEscape(q)}%`)) : undefined;
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 500);

  const [rows, [matching], [everyone], [elsewhere]] = await Promise.all([
    db.select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email }).from(appUsers).where(and(...base, search)).orderBy(asc(appUsers.fullName), asc(appUsers.id)).limit(limit),
    db.select({ n: sql<number>`count(*)::int` }).from(appUsers).where(and(...base, search)),
    db.select({ n: sql<number>`count(*)::int` }).from(appUsers).where(and(...base)),
    db.select({ n: sql<number>`count(*)::int` }).from(appUsers).where(and(...base, activeElsewhere(orgId))),
  ]);
  const ids = rows.map((r) => r.id);
  const [erp, others, here] = await Promise.all([
    erpRolesOf(db, ids),
    ids.length
      ? db
          .select({ appUserId: paOrgMembers.appUserId, org: paOrganizations.name })
          .from(paOrgMembers)
          .innerJoin(paOrganizations, eq(paOrganizations.id, paOrgMembers.orgId))
          .where(and(inArray(paOrgMembers.appUserId, ids), ne(paOrgMembers.orgId, orgId), eq(paOrgMembers.isActive, true)))
          .orderBy(asc(paOrganizations.name))
      : [],
    ids.length ? db.select({ appUserId: paOrgMembers.appUserId }).from(paOrgMembers).where(and(inArray(paOrgMembers.appUserId, ids), eq(paOrgMembers.orgId, orgId))) : [],
  ]);
  const users: EnrollableUser[] = rows.map((r) => {
    const e = erp(r.id);
    return {
      appUserId: r.id,
      name: r.name,
      email: r.email,
      erpRoles: e.names,
      erpRoleAllowsDesk: e.allowsDesk,
      otherOrganisations: others.filter((o) => o.appUserId === r.id).map((o) => o.org),
      switchedOffHere: here.some((h) => h.appUserId === r.id),
    };
  });
  return { users, matching: matching.n, everyone: everyone.n, everyoneElsewhere: elsewhere.n };
}

export interface PlatformMemberRow {
  memberId: string;
  appUserId: string;
  name: string;
  email: string | null;
  isActive: boolean;
  erpRoles: string[];
  orgRoles: string[];
}

/** Who belongs to this organisation (active first), with their ERP roles and their roles in the organisation. */
export async function listPlatformMembers(db: DB | Tx, orgId: string, limit = 100): Promise<{ members: PlatformMemberRow[]; total: number }> {
  const [rows, [total]] = await Promise.all([
    db
      .select({ memberId: paOrgMembers.id, appUserId: paOrgMembers.appUserId, name: appUsers.fullName, email: appUsers.email, isActive: paOrgMembers.isActive })
      .from(paOrgMembers)
      .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
      .where(eq(paOrgMembers.orgId, orgId))
      .orderBy(sql`${paOrgMembers.isActive} desc`, asc(appUsers.fullName), asc(paOrgMembers.id))
      .limit(limit),
    db.select({ n: sql<number>`count(*)::int` }).from(paOrgMembers).where(eq(paOrgMembers.orgId, orgId)),
  ]);
  const memberIds = rows.map((r) => r.memberId);
  const [erp, orgRoles] = await Promise.all([
    erpRolesOf(db, rows.map((r) => r.appUserId)),
    memberIds.length
      ? db
          .select({ memberId: paMemberRoles.memberId, name: paRoles.name })
          .from(paMemberRoles)
          .innerJoin(paRoles, eq(paRoles.id, paMemberRoles.roleId))
          .where(and(inArray(paMemberRoles.memberId, memberIds), eq(paMemberRoles.orgId, orgId), eq(paRoles.orgId, orgId)))
          .orderBy(asc(paRoles.name))
      : [],
  ]);
  return {
    members: rows.map((r) => ({ ...r, erpRoles: erp(r.appUserId).names, orgRoles: orgRoles.filter((o) => o.memberId === r.memberId).map((o) => o.name) })),
    total: total.n,
  };
}

export interface EnrolRoleChoice {
  id: string;
  key: string | null;
  name: string;
  description: string;
}

/** The organisation's roles that can be given from here (plain roles: no branch / department limit, no authority link needed), and the one to start with. */
export async function enrolRoleChoices(db: DB | Tx, orgId: string): Promise<{ roles: EnrolRoleChoice[]; defaultRoleId: string | null }> {
  const rows = await db.select({ id: paRoles.id, key: paRoles.key, name: paRoles.name, description: paRoles.description, permissions: paRoles.permissions, dashboardScope: paRoles.dashboardScope }).from(paRoles).where(eq(paRoles.orgId, orgId)).orderBy(asc(paRoles.name));
  const usable = rows.filter((r) => !enrolRoleProblem(r)).map((r) => ({ id: r.id, key: r.key, name: r.name, description: r.description }));
  return { roles: usable, defaultRoleId: defaultEnrolRoleId(usable) };
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

export interface EnrolInput {
  /** The people ticked, or "ALL" for everyone who could be added. */
  appUserIds: string[] | "ALL";
  roleId: string;
  /** With "ALL": how many people the person was shown. The request is refused when that number has changed meanwhile. */
  expectedCount?: number;
}

export interface EnrolResult {
  /** People added or switched back on. */
  enrolled: number;
  /** Of those, how many had been switched off before. */
  reactivated: number;
  enrolledNames: string[];
  skipped: { name: string; reason: string }[];
  /** Of those enrolled, how many already belong to another organisation (they keep it). */
  alsoInOtherOrganisations: number;
  role: { id: string; name: string };
}

/**
 * Gives the people a membership of this organisation with the one role chosen, in ONE transaction.
 *  - already an active member: skipped, their roles are kept;
 *  - a membership that was switched off: switched back on with the chosen role (their staff-roster link is kept);
 *  - everything else about the person (ERP roles, team-member row, password, sign-in) is left alone.
 * Writes one ERP_USER_ENROLLED audit row per person and, for more than one person, an ERP_USERS_ENROLLED summary row.
 */
export async function enrolErpUsers(db: DB, orgId: string, input: EnrolInput, actor: AuditActor): Promise<EnrolResult> {
  if (input.appUserIds !== "ALL") {
    if (!input.appUserIds.length) throw new UserFacingError("Choose at least one person.");
    if (input.appUserIds.length > ENROL_MAX_IDS) throw new UserFacingError(`Choose at most ${ENROL_MAX_IDS} people at a time, or use "Add everyone".`);
  }
  if (!isUuid(orgId)) throw new UserFacingError("This organisation could not be found. Please refresh the page.");

  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const [role] = isUuid(input.roleId)
      ? await tx.select({ id: paRoles.id, key: paRoles.key, name: paRoles.name, permissions: paRoles.permissions, dashboardScope: paRoles.dashboardScope }).from(paRoles).where(and(eq(paRoles.id, input.roleId), eq(paRoles.orgId, orgId)))
      : [];
    if (!role) throw new UserFacingError("The role you chose could not be found. Please refresh the page.");
    const problem = enrolRoleProblem(role);
    if (problem) throw new UserFacingError(problem);

    let ids: string[];
    if (input.appUserIds === "ALL") {
      ids = (await tx.select({ id: appUsers.id }).from(appUsers).where(and(...eligible(), notActiveHere(orgId))).orderBy(asc(appUsers.fullName), asc(appUsers.id))).map((r) => r.id);
      if (input.expectedCount !== undefined && input.expectedCount !== ids.length) {
        throw new UserFacingError(`The list has changed: you were shown ${input.expectedCount}, and there are now ${ids.length}. Please refresh the page and check again.`);
      }
    } else {
      ids = [...new Set(input.appUserIds)];
    }
    const valid = ids.filter(isUuid);
    const people = valid.length ? await tx.select({ id: appUsers.id, name: appUsers.fullName, authUserId: appUsers.authUserId, canSignIn: appUsers.canSignIn, deactivatedAt: appUsers.deactivatedAt, isDemo: appUsers.isDemo }).from(appUsers).where(inArray(appUsers.id, valid)) : [];
    const memberships = valid.length ? await tx.select({ id: paOrgMembers.id, appUserId: paOrgMembers.appUserId, isActive: paOrgMembers.isActive }).from(paOrgMembers).where(and(eq(paOrgMembers.orgId, orgId), inArray(paOrgMembers.appUserId, valid))) : [];

    const skipped: EnrolResult["skipped"] = [];
    const done: { appUserId: string; name: string; reactivated: boolean; replacedRoles: string[] }[] = [];

    for (const id of ids) {
      const p = people.find((x) => x.id === id);
      if (!p) {
        skipped.push({ name: "Someone", reason: NOT_FOUND_PERSON });
        continue;
      }
      if (!p.authUserId || !p.canSignIn || p.deactivatedAt || (p.isDemo && !isDemoMode())) {
        skipped.push({ name: p.name, reason: NO_ERP_SIGN_IN });
        continue;
      }
      const m = memberships.find((x) => x.appUserId === id);
      if (m?.isActive) {
        skipped.push({ name: p.name, reason: ALREADY_MEMBER });
        continue;
      }
      if (m) {
        // Switched off before: back on, with the chosen role (the staff-roster link they had is kept).
        const before = await tx.select({ name: paRoles.name }).from(paMemberRoles).innerJoin(paRoles, eq(paRoles.id, paMemberRoles.roleId)).where(and(eq(paMemberRoles.memberId, m.id), eq(paMemberRoles.orgId, orgId)));
        await tx.update(paOrgMembers).set({ isActive: true }).where(and(eq(paOrgMembers.id, m.id), eq(paOrgMembers.orgId, orgId)));
        await tx.delete(paMemberRoles).where(and(eq(paMemberRoles.memberId, m.id), eq(paMemberRoles.orgId, orgId)));
        await tx.insert(paMemberRoles).values({ orgId, memberId: m.id, roleId: role.id, scopeValue: null });
        done.push({ appUserId: id, name: p.name, reactivated: true, replacedRoles: before.map((b) => b.name) });
      } else if (role.permissions.includes("authority.act")) {
        // Only the Organisation Administrator role gets here (it holds every permission); the foundation's attachMember would
        // refuse it without an authority link, which an administrator doesn't need.
        const [row] = await tx.insert(paOrgMembers).values({ orgId, appUserId: id }).onConflictDoUpdate({ target: [paOrgMembers.orgId, paOrgMembers.appUserId], set: { isActive: true } }).returning({ id: paOrgMembers.id });
        await tx.delete(paMemberRoles).where(and(eq(paMemberRoles.memberId, row.id), eq(paMemberRoles.orgId, orgId)));
        await tx.insert(paMemberRoles).values({ orgId, memberId: row.id, roleId: role.id, scopeValue: null });
        done.push({ appUserId: id, name: p.name, reactivated: false, replacedRoles: [] });
      } else {
        await attachMember(tx, orgId, id, { roleIds: [role.id] });
        done.push({ appUserId: id, name: p.name, reactivated: false, replacedRoles: [] });
      }
    }

    const elsewhere = done.length
      ? (await tx.select({ n: sql<number>`count(distinct ${paOrgMembers.appUserId})::int` }).from(paOrgMembers).where(and(inArray(paOrgMembers.appUserId, done.map((d) => d.appUserId)), ne(paOrgMembers.orgId, orgId), eq(paOrgMembers.isActive, true))))[0].n
      : 0;

    const log = (action: string, details: Record<string, unknown>) => ({ orgId, action, actor: actor.name, actorUserId: actor.userId, details });
    const rows = done.map((d) => log("ERP_USER_ENROLLED", { person: d.name, role: role.name, ...(d.reactivated ? { switchedBackOn: true, replacedRoles: d.replacedRoles } : {}) }));
    if (done.length > 1 || (input.appUserIds === "ALL" && done.length > 0)) {
      rows.push(log("ERP_USERS_ENROLLED", { mode: input.appUserIds === "ALL" ? "everyone" : "selected", role: role.name, enrolled: done.length, switchedBackOn: done.filter((d) => d.reactivated).length, skipped: skipped.length }));
    }
    if (rows.length) await tx.insert(paAuditLog).values(rows);

    return {
      enrolled: done.length,
      reactivated: done.filter((d) => d.reactivated).length,
      enrolledNames: done.map((d) => d.name),
      skipped,
      alsoInOtherOrganisations: elsewhere,
      role: { id: role.id, name: role.name },
    };
  });
}
