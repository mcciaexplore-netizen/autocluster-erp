import "server-only";
import { cache } from "react";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { appUsers } from "@/db/schema";
import { can } from "@/lib/auth/can";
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
 *  - approvals_admin (the original's Support Admin, the hub's head_admin): ERP's permission users.manage (the ERP Admin).
 *  - approver and dg (the original's HR Admin / Expense Admin / Super Admin hub roles): ERP has no such roles, so nobody gets them from
 *    the host; only roles granted inside the module (store) count. roleApprovers() says nobody holds them, so routing reports "no
 *    approver", exactly as the original does when a role is empty. `place` is always null.
 *  - Departments and branches: ERP has no organisation departments or branches master, so there is nothing to list or look up.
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
 * approvals.approve -> approver, approvals.final -> dg, approvals.view_all -> viewer, approvals.setup -> approvals_admin; and from what is
 * granted in the module (none while no database is connected). viewer is implied for admins.
 * Runs on every request, so it never throws while the Approval System's store is not connected (the read then answers "no grants").
 */
export const ERP_APPROVALS_ROLES = { "approvals.approve": "approver", "approvals.final": "dg", "approvals.view_all": "viewer", "approvals.setup": "approvals_admin" } as const satisfies Record<string, ApprovalsRole>;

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
  const fromErp = (Object.keys(ERP_APPROVALS_ROLES) as (keyof typeof ERP_APPROVALS_ROLES)[]).filter((p) => can(host, p)).map((p) => ERP_APPROVALS_ROLES[p]);
  return { status: "ok", user: { id: host.id, name: host.name, email: host.email, roles: await rolesFor(host.id, fromErp), place: null } };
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

/** ERP has no organisation departments master: the Budget form's host Department list is empty (the module's own Departments still show). */
export async function listDepartments(): Promise<{ id: string; name: string }[]> {
  return [];
}

/** ERP has no branches master: the Branch list of an Administrative expense has no host branches to offer. */
export async function listBranches(): Promise<{ id: string; name: string }[]> {
  return [];
}

/** One host branch by id (null: ERP has no branches master). */
export async function branchById(id: string): Promise<{ id: string; name: string; active: boolean } | null> {
  void id;
  return null;
}

/** One host department by id (null: ERP has no organisation departments master). */
export async function departmentById(id: string): Promise<{ id: string; name: string; active: boolean } | null> {
  void id;
  return null;
}

/** Who submitted a request, for its printed page: their name and their department (null: ERP has no organisation department to name). */
export async function submitterOf(userId: string): Promise<{ name: string; department: string | null } | null> {
  if (!UUID.test(userId)) return null;
  const [row] = await db.select({ name: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId));
  return row ? { name: row.name, department: null } : null;
}

export const hasRole = (user: Pick<ApprovalsUser, "roles"> | null | undefined, role: ApprovalsRole) => !!user && user.roles.includes(role);
export const hasAnyRole = (user: Pick<ApprovalsUser, "roles"> | null | undefined, roles: readonly ApprovalsRole[]) => !!user && roles.some((r) => user.roles.includes(r));

/**
 * Who approves, from the roles in the host (one person each): the first approver of HR requests, the first approver of expenses and the
 * Director General. ERP has none of the three hub roles (HR Admin, Expense Admin, Super Admin), so nobody holds them: all three come back
 * as null, and routing then reports "no approver" exactly as the original does when a role is empty.
 */
export async function roleApprovers(): Promise<{ hr: DirectoryUser | null; expense: DirectoryUser | null; superAdmin: DirectoryUser | null }> {
  return { hr: null, expense: null, superAdmin: null };
}
