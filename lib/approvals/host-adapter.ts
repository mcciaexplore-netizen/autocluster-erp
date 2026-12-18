import "server-only";
import { cache } from "react";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { appUsers, branches, departments, rolePermissions, userDepartments, userRoles } from "@/db/schema";
import { can } from "@/lib/auth/can";
import { syncSharedListsSoon } from "@/lib/shared-lists/after-change";
import { getCurrentUser as hostCurrentUser } from "@/lib/auth/current-user";
import { ALL_ROLES, type ApprovalsRole } from "./approvals.manifest";
import { listGrantedRoles } from "./store/roles-audit";

/**
 * The only file in the module that knows about the host: its session and its user table.
 * Everything else asks for these functions, so the module can be mounted in another host by rewriting this one file.
 *
 * This is the ERP1 mapping of the original (the MCCIA App Hub) host adapter. The differences, all of them host facts and none of them a
 * change to the module's rules:
 *  - Session: ERP's getCurrentUser (lib/auth/current-user.ts). Its `id` is app_users.id.
 *  - People: ERP's app_users table, read only. A person is active when they can sign in and are not deactivated.
 *  - Module roles come from ERP permissions (Settings > Roles): approvals.hr_approve (the hub's HR Admin) and approvals.spend_approve (the
 *    hub's Expense Admin) -> approver, approvals.final (the hub's Super Admin, the Director General) -> dg, approvals.view_all -> viewer,
 *    approvals.setup (the hub's Support Admin) -> approvals_admin. roleApprovers() names the first active holder of each, for the default
 *    approval levels; Settings > Approvals > Approval levels can set other levels (lib/approvals/levels.ts).
 *  - Branches: the ERP's shared list (Settings > Lists). Departments: the module's own list mirrors the ERP's, so the host adds none.
 *  - Avatars: ERP people have no profile photo address.
 *  - administratorUnlocked: the hub's password re-check for Administrator has no ERP equivalent, so it is always unlocked.
 */

export type { ApprovalsRole };
/** `place`: where this person approves first, from their role in the hub (HR Admin: HR requests, Expense Admin: expenses). */
export type ApprovalsUser = { id: string; name: string; email: string; roles: ApprovalsRole[]; place?: "hr" | "expenditure" | null };
export type DirectoryUser = { id: string; name: string; email: string; headAdmin: boolean; active: boolean };

export type Access =
  | { status: "anonymous" } // not signed in
  | { status: "ok"; user: ApprovalsUser };

const isRole = (r: string): r is ApprovalsRole => (ALL_ROLES as readonly string[]).includes(r);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Someone who can sign in to ERP and has not been deactivated. */
const isActivePerson = (u: { canSignIn: boolean; deactivatedAt: Date | null }) => u.canSignIn && u.deactivatedAt === null;

/**
 * Module roles. requester: everyone who is signed in. ERPOne: the other roles come from the person's ERP permissions (Settings > Roles):
 * approvals.hr_approve and approvals.spend_approve -> approver, approvals.final -> dg, approvals.view_all -> viewer, approvals.setup ->
 * approvals_admin; and from what is granted in the module. viewer is implied for admins.
 */
export const ERP_APPROVALS_ROLES = {
  "approvals.hr_approve": "approver",
  "approvals.spend_approve": "approver",
  "approvals.final": "dg",
  "approvals.view_all": "viewer",
  "approvals.setup": "approvals_admin",
} as const satisfies Record<string, ApprovalsRole>;

async function rolesFor(userId: string, fromErp: ApprovalsRole[]): Promise<ApprovalsRole[]> {
  const granted = await listGrantedRoles(userId);
  const roles = new Set<ApprovalsRole>(["requester", ...fromErp]);
  for (const g of granted) if (isRole(g)) roles.add(g);
  if (roles.has("approvals_admin")) roles.add("viewer");
  return [...roles];
}

/** Who is asking. Approvals is part of ERP, so anyone signed in may open it: they are a requester, and what else they can do comes from their roles. */
export const resolveAccess = cache(async (): Promise<Access> => {
  const host = await hostCurrentUser();
  if (!host) return { status: "anonymous" };
  syncSharedListsSoon(); // ERPOne shared lists: departments and branches follow Settings > Lists (at most once a minute, after the response)
  const fromErp = (Object.keys(ERP_APPROVALS_ROLES) as (keyof typeof ERP_APPROVALS_ROLES)[]).filter((p) => can(host, p)).map((p) => ERP_APPROVALS_ROLES[p]);
  const place = can(host, "approvals.hr_approve") ? "hr" : can(host, "approvals.spend_approve") ? "expenditure" : null;
  return { status: "ok", user: { id: host.id, name: host.name, email: host.email, roles: await rolesFor(host.id, [...new Set(fromErp)]), place } };
});

/** Whether the person is still on the temporary password they were emailed: they must choose their own before using the module. */
export const needsOwnPassword = async () => !!(await hostCurrentUser())?.mustChangePassword;

/** The hub's re-check of the password for its most sensitive screens has no ERP equivalent: always unlocked. */
export const administratorUnlocked = async () => true;

/** Everyone who can sign in to ERP, for the Name dropdown and the approver pickers. There is no second user table. */
export async function listUsers(): Promise<DirectoryUser[]> {
  return db
    .select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email })
    .from(appUsers)
    .where(and(eq(appUsers.canSignIn, true), isNull(appUsers.deactivatedAt)))
    .orderBy(asc(appUsers.fullName))
    .then((rows) => rows.map((u) => ({ id: u.id, name: u.name, email: u.email ?? "", headAdmin: false, active: true })));
}

/** ERP people have no profile photo address, so nobody has an avatar (the submitter is shown without a photo). */
export async function avatarsByIds(ids: string[]): Promise<Map<string, string>> {
  void ids;
  return new Map();
}

/** A few people by id, active or not, for naming approvers and notifying them. Missing ids are simply absent from the result. */
export async function getDirectoryUsers(ids: string[]): Promise<DirectoryUser[]> {
  const want = [...new Set(ids)].filter((id) => UUID.test(id));
  if (want.length === 0) return [];
  const rows = await db
    .select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email, canSignIn: appUsers.canSignIn, deactivatedAt: appUsers.deactivatedAt })
    .from(appUsers)
    .where(inArray(appUsers.id, want));
  return rows.map((u) => ({ id: u.id, name: u.name, email: u.email ?? "", headAdmin: false, active: isActivePerson(u) }));
}

/**
 * People by email, active or not (a historical import links an old record to the person who raised it, who may have left since). Emails
 * are compared in lower case; one that matches nobody is simply absent from the result.
 */
export async function getDirectoryUsersByEmail(emails: string[]): Promise<DirectoryUser[]> {
  const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (wanted.length === 0) return [];
  const rows = await db
    .select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email, canSignIn: appUsers.canSignIn, deactivatedAt: appUsers.deactivatedAt })
    .from(appUsers)
    .where(inArray(sql`lower(${appUsers.email})`, wanted));
  return rows.map((u) => ({ id: u.id, name: u.name, email: (u.email ?? "").toLowerCase(), headAdmin: false, active: isActivePerson(u) }));
}

/** The module's own Departments list mirrors the ERP's (Settings > Lists), so the host adds none beside it. */
export async function listDepartments(): Promise<{ id: string; name: string }[]> {
  return [];
}

/** The ERP's branches (Settings > Lists), switched-on ones, in order: the Branch list of an Administrative expense. */
export async function listBranches(): Promise<{ id: string; name: string }[]> {
  return db.select({ id: branches.id, name: branches.name }).from(branches).where(eq(branches.isActive, true)).orderBy(asc(branches.sortOrder), asc(branches.name));
}

/** One ERP branch by id. */
export async function branchById(id: string): Promise<{ id: string; name: string; active: boolean } | null> {
  if (!UUID.test(id)) return null;
  const [row] = await db.select({ id: branches.id, name: branches.name, active: branches.isActive }).from(branches).where(eq(branches.id, id));
  return row ?? null;
}

/** The host adds no departments beside the module's own list (which mirrors the ERP's). */
export async function departmentById(id: string): Promise<{ id: string; name: string; active: boolean } | null> {
  void id;
  return null;
}

/** Who submitted a request, for its printed page: their name and their first ERP department (null when they work across all of them). */
export async function submitterOf(userId: string): Promise<{ name: string; department: string | null } | null> {
  if (!UUID.test(userId)) return null;
  const [row] = await db.select({ name: appUsers.fullName, all: appUsers.allDepartments }).from(appUsers).where(eq(appUsers.id, userId));
  if (!row) return null;
  if (row.all) return { name: row.name, department: null };
  const [d] = await db
    .select({ name: departments.name })
    .from(userDepartments)
    .innerJoin(departments, eq(departments.code, userDepartments.deptCode))
    .where(eq(userDepartments.userId, userId))
    .orderBy(asc(departments.sortOrder))
    .limit(1);
  return { name: row.name, department: d?.name ?? null };
}

/** Active people whose roles give them this permission, by name. */
export async function holdersOf(permission: string): Promise<DirectoryUser[]> {
  const rows = await db
    .selectDistinct({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email })
    .from(appUsers)
    .innerJoin(userRoles, eq(userRoles.userId, appUsers.id))
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
    .where(and(eq(rolePermissions.permission, permission), eq(appUsers.canSignIn, true), isNull(appUsers.deactivatedAt)))
    .orderBy(asc(appUsers.fullName));
  return rows.map((u) => ({ id: u.id, name: u.name, email: u.email ?? "", headAdmin: false, active: true }));
}

export const hasRole = (user: Pick<ApprovalsUser, "roles"> | null | undefined, role: ApprovalsRole) => !!user && user.roles.includes(role);
export const hasAnyRole = (user: Pick<ApprovalsUser, "roles"> | null | undefined, roles: readonly ApprovalsRole[]) => !!user && roles.some((r) => user.roles.includes(r));

/**
 * Who approves by default, from ERP permissions (one person each, the first by name): the first approver of HR requests (HR approver),
 * of spending (Spending approver) and the final approver (the original's Director General). Someone with nobody holding a permission
 * gets null, and routing then reports "no approver" exactly as the original does when a role is empty.
 */
export async function roleApprovers(): Promise<{ hr: DirectoryUser | null; expense: DirectoryUser | null; superAdmin: DirectoryUser | null }> {
  const [hr, expense, superAdmin] = await Promise.all([holdersOf("approvals.hr_approve"), holdersOf("approvals.spend_approve"), holdersOf("approvals.final")]);
  return { hr: hr[0] ?? null, expense: expense[0] ?? null, superAdmin: superAdmin[0] ?? null };
}
