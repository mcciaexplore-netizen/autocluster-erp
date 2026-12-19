import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import { saveRole } from "@/db/role-writer";
import { UserFacingError } from "@/db/quote-writer";
import { appUsers, authUsers, teamMembers } from "@/db/schema";
import { saveUser } from "@/db/user-writer";
import type { Auth } from "@/lib/auth/better-auth";
import { planAccess, type AccessEmployee, type AccessItem, type AccessPlan, type AccessSkip, type ErpPeopleSnapshot } from "./access-rules";
import { normEmail } from "./rules";

/**
 * "Give ERP access to the people in HR Studio" (the writing half; the rules are in access-rules.ts).
 *
 * It only ever ADDS: a person who already has an ERP record is never changed, and running it again finds everyone it made last time and makes
 * nobody twice. A sign-in gets the "Staff" role (made on first use if the site has none): Attendance check-in, leave and own history, nothing in
 * CRM, Planning, Inventory or Settings. An Admin gives more roles later in Settings > Users. Temporary passwords are made by the Users page's own
 * rule, handed to Better Auth (which stores them hashed) and returned to the caller once; the person must change it when they first sign in.
 */

export const STAFF_ROLE = "Staff";
const STAFF_DESCRIPTION = "Everyone on the staff list: checks in and out and asks for leave in Attendance. Nothing else until an Admin gives more roles.";

/** What an HR Studio employee record gives the rules (HR Studio keeps the phone in "contact" and the designation in "role"). */
export function employeeOf(rec: Record<string, unknown>): AccessEmployee {
  return { id: String(rec.id ?? ""), name: String(rec.name ?? ""), email: rec.email ? String(rec.email) : "", phone: rec.contact ? String(rec.contact) : "", status: String(rec.status ?? "") };
}

/** The ERP logins and team members, and every email that is already taken (by a login or by a sign-in account). */
export async function readErpPeople(db: DB): Promise<ErpPeopleSnapshot> {
  const users = await db
    .select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email, teamMemberId: appUsers.teamMemberId, canSignIn: appUsers.canSignIn, deactivatedAt: appUsers.deactivatedAt })
    .from(appUsers);
  const team = await db.select({ id: teamMembers.id, name: teamMembers.name, email: teamMembers.email }).from(teamMembers).where(eq(teamMembers.isActive, true));
  const accounts = await db.select({ email: authUsers.email }).from(authUsers);
  return {
    logins: users.map((u) => ({ id: u.id, name: u.name, email: u.email ?? "", teamMemberId: u.teamMemberId, active: u.canSignIn && !u.deactivatedAt })),
    team: team.map((t) => ({ id: t.id, name: t.name, email: t.email ?? "" })),
    emailsInUse: new Set([...users.map((u) => normEmail(u.email)), ...accounts.map((a) => normEmail(a.email))].filter(Boolean)),
  };
}

/** What pressing the button would do, from the current HR Studio employees. Writes nothing. */
export async function previewAccess(db: DB, employees: readonly AccessEmployee[]): Promise<AccessPlan> {
  return planAccess(employees, await readErpPeople(db));
}

/** The Staff role's id; made (Attendance only) when the site has none. An existing role with that name is used as it is, never changed. */
export async function ensureStaffRole(db: DB): Promise<number> {
  const found = await db.execute<{ id: number }>(sql`select id from roles where lower(name) = lower(${STAFF_ROLE}) limit 1`);
  if (found.rows[0]) return Number(found.rows[0].id);
  return (await saveRole(db, null, { name: STAFF_ROLE, description: STAFF_DESCRIPTION, scopeOwnDepartments: false, permissions: ["attendance.use"] })).id;
}

export interface AccessCreated {
  employeeId: string;
  name: string;
  email: string | null;
  kind: AccessItem["kind"];
  userId: string;
  /** Shown once; null for a name-only person. */
  tempPassword: string | null;
}
export interface AccessFailed {
  employeeId: string;
  name: string;
  message: string;
}
export interface AccessRunResult {
  created: AccessCreated[];
  failed: AccessFailed[];
  skipped: AccessSkip[];
  alreadyThere: number;
  role: string | null;
}

export interface AccessDeps {
  db: DB;
  auth: Auth;
  makeTempPassword: () => string;
  /** Called after each person is made (the Activity log line). A failure here never undoes the person. */
  onCreated?: (c: AccessCreated) => Promise<void>;
}

function messageOf(e: unknown): string {
  if (e instanceof UserFacingError) return e.message;
  const text = e instanceof Error ? e.message : "";
  if (/already exists|USER_ALREADY_EXISTS/i.test(text)) return "Someone already uses this email address.";
  console.error("[hr-link] giving ERP access:", text || e);
  return "Could not be created. Nothing was kept for this person; try again.";
}

export async function runErpAccess(deps: AccessDeps, employees: readonly AccessEmployee[]): Promise<AccessRunResult> {
  const plan = await previewAccess(deps.db, employees);
  const roleId = plan.create.some((i) => i.kind === "signin") ? await ensureStaffRole(deps.db) : null;
  const result: AccessRunResult = { created: [], failed: [], skipped: plan.skipped, alreadyThere: plan.alreadyThere, role: roleId == null ? null : STAFF_ROLE };
  for (const item of plan.create) {
    try {
      const saved = await saveUser(
        deps.db,
        deps.auth,
        null,
        { name: item.name, canSignIn: item.kind === "signin", email: item.email, mobile: item.mobile, roleIds: item.kind === "signin" && roleId != null ? [roleId] : [], allDepartments: true, deptCodes: [] },
        deps.makeTempPassword,
      );
      const created: AccessCreated = { employeeId: item.employeeId, name: item.name, email: item.email, kind: item.kind, userId: saved.id, tempPassword: saved.tempPassword };
      result.created.push(created);
      await deps.onCreated?.(created).catch(() => {});
    } catch (e) {
      // saveUser makes the team member first; if the sign-in then fails, take that half-made team member away so a second try starts clean.
      // (The plan guarantees no team member had this name before, so any without an app user now is the one just made.)
      await deps.db
        .delete(teamMembers)
        .where(and(eq(teamMembers.name, item.name), sql`not exists (select 1 from app_users u where u.team_member_id = ${teamMembers.id})`))
        .catch(() => {});
      result.failed.push({ employeeId: item.employeeId, name: item.name, message: messageOf(e) });
    }
  }
  return result;
}
