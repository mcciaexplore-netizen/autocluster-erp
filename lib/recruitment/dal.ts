import "server-only";
import { forbidden } from "next/navigation";
import { sql, type SQL } from "drizzle-orm";
import { allow, need } from "@/lib/auth/guard";
import { SIGNED_OUT_MESSAGE } from "@/lib/auth-messages";
import type { Permission } from "@/lib/auth/permissions";
import { logError } from "./host/log-error";
import { resolveAccess, type RecUser } from "./host-adapter";
import { StorageError } from "./storage";

/**
 * Role protection for Recruitment, on the ERP's own guards (lib/auth/guard.ts). Pages use require*(), which redirect (or show the ERP's
 * no-access page); server actions and route handlers use assert*(), which throw an HttpError. Not signed in goes to the sign-in page (and a
 * temporary password to /change-password); signed in without the permission gets the ERP's friendly no-access page (forbidden()).
 *   recruiter:  recruitment.admin (HR) or the ERP Admin: every department; recruitment.use with department-manager rows (Recruitment ->
 *               Settings): only theirs. recruitment.use without a department opens nothing: Recruitment is not for other staff (external
 *               candidates use the public /apply form).
 *   global:     recruitment.admin (HR) or the ERP Admin only (Settings)
 * A recruiter's queries are limited to their departments with inDepartments().
 */

export type SessionUser = RecUser & { recruiter: boolean };
type Section = "recruiter" | "global";

const withFlags = (u: RecUser): SessionUser => ({ ...u, recruiter: u.global || (u.member && u.departmentIds.length > 0) });

/** Any one of these opens the section (the ERP Admin holds "users.manage" and so both). */
const NEEDS: Record<Section, Permission[]> = {
  recruiter: ["recruitment.use", "recruitment.admin", "users.manage"],
  global: ["recruitment.admin", "users.manage"],
};

async function page(section: Section): Promise<SessionUser> {
  await need(NEEDS[section]); // signed out: sign-in; temporary password: change it; no permission: the no-access page
  const a = await resolveAccess();
  if (a.status === "anonymous") forbidden();
  const u = withFlags(a.user);
  if (!u.recruiter) forbidden(); // may open the module but manages no department: nothing to show (the App Hub sent them home)
  return u;
}

export const requireRecruiter = () => page("recruiter");
export const requireGlobal = () => page("global");

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** A refusal with a message that is safe to show. */
export class RecError extends Error {}

async function assert(section: Section): Promise<SessionUser> {
  const r = await allow(NEEDS[section]);
  if (!r.ok) throw new HttpError(r.message === SIGNED_OUT_MESSAGE ? 401 : 403, r.message);
  const a = await resolveAccess();
  if (a.status === "anonymous") throw new HttpError(401, SIGNED_OUT_MESSAGE);
  const u = withFlags(a.user);
  if (!u.recruiter) throw new HttpError(403, "Recruitment is for HR and department managers only.");
  return u;
}

export const assertRecruiter = () => assert("recruiter");
export const assertGlobal = () => assert("global");

/** That this recruiter may act on something in this department. */
export function checkDepartment(u: SessionUser, departmentId: string | null | undefined): void {
  if (!departmentId || (!u.global && !u.departmentIds.includes(departmentId))) throw new HttpError(403, "That is not one of your departments.");
}

/** SQL: `column` is one of the recruiter's departments (always true for a global recruiter). */
export function inDepartments(u: SessionUser, column: SQL): SQL {
  if (u.global) return sql`true`;
  if (!u.departmentIds.length) return sql`false`;
  return sql`${column} in (${sql.join(u.departmentIds.map((d) => sql`${d}::uuid`), sql`, `)})`;
}

/** For server actions: what the page gets back. */
export type ActionResult<T = void> = { ok: true; data: T; message?: string } | { ok: false; error: string };

/** Runs an action body, turning a thrown error into a message the page can show. Unknown errors are logged, not shown. */
export async function run<T>(fn: () => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn(), message };
  } catch (e) {
    if (e instanceof HttpError || e instanceof RecError || e instanceof StorageError) return { ok: false, error: e.message };
    if (e && typeof e === "object" && "issues" in e && Array.isArray((e as { issues: unknown[] }).issues)) {
      const first = (e as { issues: { message?: string }[] }).issues[0];
      return { ok: false, error: first?.message ?? "Check the form." };
    }
    logError("[recruitment] action failed", e);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
