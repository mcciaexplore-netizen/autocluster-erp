import "server-only";
import { allow, need } from "@/lib/auth/guard";
import { SIGNED_OUT_MESSAGE } from "@/lib/auth-messages";
import type { Permission } from "@/lib/auth/permissions";
import { HostError, attUserFrom, logError, type AttUser } from "./host-adapter";
import { StorageError } from "./storage";
import { isAdmin, isMember, isSuperAdmin } from "./att.manifest";
import { notFound } from "next/navigation";
import { moduleOn } from "@/lib/module-switches";

/**
 * Role protection for Attendance, on the ERP's own guards (lib/auth/guard.ts). Pages use require*(), which redirect; server actions and
 * route handlers use assert*(), which throw an HttpError. Not signed in goes to the sign-in page (and a temporary password to
 * /change-password); signed in without the permission gets the ERP's friendly no-access page (forbidden()).
 *   member: anyone whose role grants "attendance.use", HR and the ERP Admin
 *   admin:  HR ("attendance.admin") and the ERP Admin ("users.manage")
 * A shop-floor PIN session only ever holds the floor permissions, so it is refused here like anyone without the permission.
 */

export type SessionUser = AttUser & { member: boolean; admin: boolean; superAdmin: boolean };

const withFlags = (u: AttUser): SessionUser => ({ ...u, member: isMember(u.roles), admin: isAdmin(u.roles), superAdmin: isSuperAdmin(u.roles) });

type Section = "member" | "admin";
/** Any one of these opens the section (the ERP Admin holds "users.manage" and so both sections). */
const NEEDS: Record<Section, Permission[]> = {
  member: ["attendance.use", "attendance.admin", "users.manage"],
  admin: ["attendance.admin", "users.manage"],
};

async function page(section: Section): Promise<SessionUser> {
  // Settings > Modules: with Attendance off, its pages don't exist for anyone (the ERP Admin's users.manage included).
  if (!(await moduleOn("attendance"))) notFound();
  const me = await need(NEEDS[section]);
  return withFlags(attUserFrom(me));
}

export const requireMember = () => page("member");
export const requireAdmin = () => page("admin");

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function assert(section: Section): Promise<SessionUser> {
  // Settings > Modules: with Attendance off, its actions and routes answer as if it didn't exist (the ERP Admin included).
  if (!(await moduleOn("attendance"))) throw new HttpError(404, "Attendance is switched off.");
  const r = await allow(NEEDS[section]);
  if (!r.ok) throw new HttpError(r.message === SIGNED_OUT_MESSAGE ? 401 : 403, r.message);
  return withFlags(attUserFrom(r.me));
}

export const assertMember = () => assert("member");
export const assertAdmin = () => assert("admin");

/** A problem the person can fix or should know about (shown as is). */
export class AttError extends Error {}

/** For server actions: what the page gets back. */
export type ActionResult<T = void> = { ok: true; data: T; message?: string } | { ok: false; error: string };

/** Runs an action body, turning a thrown error into a message the page can show. Unknown errors are logged, not shown. */
export async function run<T>(fn: () => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn(), message };
  } catch (e) {
    if (e instanceof HttpError || e instanceof AttError || e instanceof HostError || e instanceof StorageError) return { ok: false, error: e.message };
    logError("[attendance] action failed", e);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}
