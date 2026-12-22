/** Helpers for the Maintenance database tests: people with ACDRI's authority levels, and the signed-in user as the app builds it (module switches included). */
import { eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { effectiveOff, withoutOffModules } from "@/lib/modules";

export async function person(db: DB, name: string): Promise<string> {
  const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
  const [u] = await db
    .insert(s.appUsers)
    .values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.test`, canSignIn: true })
    .returning({ id: s.appUsers.id });
  return u.id;
}

export async function giveLevel(db: DB, userId: string, level: number) {
  const [r] = await db.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.authorityLevel, level));
  await db.insert(s.userRoles).values({ userId, roleId: r.id });
}

export async function giveRole(db: DB, userId: string, roleName: string) {
  const [r] = await db.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.name, roleName));
  await db.insert(s.userRoles).values({ userId, roleId: r.id });
}

/** Puts a person in a department, and limits them to their own departments (a new person otherwise belongs to all of them). */
export async function inDepartment(db: DB, userId: string, deptCode: string) {
  await db.update(s.appUsers).set({ allDepartments: false }).where(eq(s.appUsers.id, userId));
  await db.insert(s.userDepartments).values({ userId, deptCode });
}

/** The signed-in person as the app builds them: their roles, their departments, and no permission of a module that is switched off. */
export async function userFor(db: DB, userId: string): Promise<CurrentUser> {
  const [u] = await db.select().from(s.appUsers).where(eq(s.appUsers.id, userId));
  const depts = (await db.select({ code: s.userDepartments.deptCode }).from(s.userDepartments).where(eq(s.userDepartments.userId, userId))).map((d) => d.code);
  const rs = await db
    .select({ id: s.roles.id, name: s.roles.name, scope: s.roles.scopeOwnDepartments })
    .from(s.userRoles)
    .innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId))
    .where(eq(s.userRoles.userId, userId));
  const perms = await db
    .select({ roleId: s.rolePermissions.roleId, permission: s.rolePermissions.permission })
    .from(s.rolePermissions)
    .innerJoin(s.userRoles, eq(s.userRoles.roleId, s.rolePermissions.roleId))
    .where(eq(s.userRoles.userId, userId));
  const [sw] = await db.select({ off: s.settings.disabledModules, known: s.settings.knownModules }).from(s.settings).where(eq(s.settings.id, 1));
  const grants = withoutOffModules(
    buildGrants(
      rs.map((r) => ({ scopeOwnDepartments: r.scope, permissions: perms.filter((p) => p.roleId === r.id).map((p) => p.permission) })),
      { allDepartments: u.allDepartments, departments: depts },
    ),
    effectiveOff(sw, false),
  );
  return {
    id: u.id,
    authUserId: "t",
    sessionId: "t",
    name: u.fullName,
    email: u.email ?? "",
    mobile: null,
    teamMemberId: u.teamMemberId,
    mustChangePassword: false,
    isDemo: false,
    allDepartments: u.allDepartments,
    departments: depts,
    roles: rs.map((r) => ({ id: r.id, name: r.name })),
    grants,
  };
}

/** Switches the Maintenance module off or on (Settings > Modules). */
export const setMaintenance = (db: DB, on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["maintenance"] }).where(eq(s.settings.id, 1));
