/**
 * One sign-in for ERP1 and HR Studio.
 *
 * HR Studio's own sign-in screen is gone: whoever is signed in to ERP1 is signed in to HR Studio. This module turns an ERP1 person into
 * an HR Studio account and session, using HR Studio's own tables (users, sessions) and its own session cookie, so HR Studio's server
 * code (lib/hrstudio/server, the original routes, roles and rules) runs unchanged and still sees an ordinary signed-in owner / HR /
 * employee.
 *
 * Which HR Studio account (and so which access level) a person gets:
 *  - Demo site (DEMO_MODE=true) and the HR Studio sample workspace exists: the sample account for their ERP1 demo role
 *    (Admin -> Administrator, Manager -> HR Manager, everyone else -> Employee), so "Switch role" in ERP1 switches HR Studio too.
 *  - Otherwise, in the company workspace (slug WORKSPACE_SLUG), the person's ERP permissions decide the level, both ways:
 *      hr.setup -> owner, hr.manage -> HR, anyone else with HR access -> employee. The workspace is created the first time someone with
 *      hr.setup opens HR Studio; each person's account is made the first time they come in, and kept at their ERP level.
 *    An account switched off (in HR, or because the person was deactivated in ERPOne) stays switched off.
 *
 * The person is matched by email, which HR Studio already uses to tie an account to an employee record. An account that has no
 * employee record yet is linked to the one with the same email as soon as it exists.
 */
import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { digest, SESSION_COOKIE } from "./server/auth";
import { DEMO_SLUG, demoAccounts } from "./server/demo-access";
import type { Store, Actor } from "./server/store";

export type HrRole = "owner" | "hr" | "employee";

/** What HR Studio needs to know about the signed-in ERP1 person. */
export interface ErpIdentity {
  name: string;
  email: string;
  /** Can set up HR Studio in ERP1 (permission hr.setup): becomes the workspace owner. */
  admin: boolean;
  /** ERPOne: the access level the person's ERP permissions give (hr.setup -> owner, hr.manage -> HR); null for an ordinary employee. */
  erpRole?: HrRole | null;
  /** Set on the demo site: the HR Studio sample account that matches the person's ERP1 demo role. */
  demoRole?: HrRole;
  /** ERPOne: the ERP's people and departments, for HR Studio's directory (lib/hrstudio/erp-people.ts). */
  directory?: () => Promise<import("./erp-people").ErpDirectory>;
  /** The company name, read only when the workspace has to be created. */
  companyName: () => Promise<string>;
  /** The organisation profile's address, phone and e-mail, read only when a payslip is opened (HR Studio has no such fields of its own). */
  companyProfile?: () => Promise<{ address: string; phone: string; email: string }>;
}

export const WORKSPACE_SLUG = "erpone";
export const SESSION_SECONDS = 8 * 60 * 60;

export type SsoResult =
  | { ok: true; /** A new session cookie value, when the browser did not already hold a valid one for this person. */ token: string | null }
  | { ok: false; status: number; message: string };

const SWITCHED_OFF = "Your HR Studio access has been switched off. Ask your administrator.";
const NO_ACCOUNT = "You do not have an HR Studio account yet. Ask your administrator to add your email address to your ERP sign-in (Settings > Users), then try again.";
const NOT_SET_UP = "HR Studio has not been set up for your company yet. Ask your administrator to open HR Studio first.";

const lower = (value: string) => value.trim().toLowerCase();

/** Reads one session cookie out of a Cookie header. */
export function sessionToken(cookieHeader: string | null | undefined) {
  return (
    (cookieHeader ?? "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${SESSION_COOKIE}=`))
      ?.slice(SESSION_COOKIE.length + 1) || ""
  );
}

/** The Set-Cookie value for a session, matching the one HR Studio's own sign-in sets. */
export function sessionCookie(token: string, secure: boolean) {
  return `${SESSION_COOKIE}=${token}; Max-Age=${SESSION_SECONDS}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

async function openSession(store: Store, userId: string) {
  const token = randomBytes(32).toString("hex");
  await store.db.prepare("DELETE FROM sessions WHERE expires_at<=?").run(Date.now());
  await store.db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(digest(token), userId, Date.now() + SESSION_SECONDS * 1000);
  return token;
}

/** The workspace's account for this person, if the browser's session cookie is still good for them. */
async function currentAccount(store: Store, token: string) {
  if (!token) return null;
  return (
    (await store.db
      .prepare(
        "SELECT u.id,u.email,u.role,o.slug FROM sessions s JOIN users u ON u.id=s.user_id JOIN organizations o ON o.id=u.org_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1",
      )
      .get(digest(token), Date.now())) ?? null
  );
}

/** The directory record with this email that no account uses yet (HR Studio allows one account per employee). */
async function employeeFor(store: Store, orgId: string, email: string) {
  // An employee's email is optional: an empty address never matches (neither side), so a person without one is never linked by mistake.
  if (!email) return null;
  const employee = (await store.list(orgId, "employees")).find((e) => !!e.email && lower(String(e.email)) === email);
  if (!employee) return null;
  const taken = await store.db.prepare("SELECT 1 FROM users WHERE org_id=? AND employee_id=?").get(orgId, employee.id);
  return taken ? null : employee;
}

async function linkEmployee(store: Store, orgId: string, userId: string, email: string) {
  const employee = await employeeFor(store, orgId, email);
  if (employee) await store.db.prepare("UPDATE users SET employee_id=? WHERE id=? AND employee_id IS NULL").run(employee.id, userId);
}

/** A password nobody knows: ERP1 is the only way in. */
const unusablePassword = () => `scrypt:${randomBytes(16).toString("hex")}:${randomBytes(64).toString("hex")}`;

/** The same starting settings HR Studio gives a newly registered company (also used by the live-site setup, lib/hrstudio-import/live-setup.ts). */
export const starterSettings = (companyName: string) => ({
  name: companyName.trim() || "My company",
  departments: ["Operations", "Sales", "Finance", "HR"],
  leaveTypes: ["Casual Leave", "Sick Leave", "Earned Leave"],
  timezone: "Asia/Kolkata",
  currency: "INR",
});

async function createWorkspace(store: Store, identity: ErpIdentity, email: string) {
  const orgId = randomUUID();
  const actor: Actor = { id: randomUUID(), orgId, name: identity.name, email, accessRole: "owner", employeeId: null, mustChangePassword: false };
  const settings = starterSettings(await identity.companyName());
  await store.transaction(async () => {
    await store.db.prepare("INSERT INTO organizations(id,slug,settings) VALUES(?,?,?)").run(orgId, WORKSPACE_SLUG, JSON.stringify(settings));
    await store.db
      .prepare("INSERT INTO users(id,org_id,name,email,password_hash,role) VALUES(?,?,?,?,?,?)")
      .run(actor.id, orgId, identity.name, email, unusablePassword(), "owner");
    await store.audit(actor, "Created company", orgId);
  });
  return orgId;
}

/**
 * Makes sure this ERP1 person has an HR Studio account and a valid HR Studio session.
 * `cookie` is the browser's current HR Studio session cookie value (empty if none).
 */
export async function ensureHrSession(store: Store, identity: ErpIdentity, cookie: string): Promise<SsoResult> {
  const email = lower(identity.email);
  const have = await currentAccount(store, cookie);

  // 1. Demo site: the sample account for the ERP1 demo role.
  if (identity.demoRole) {
    if (have && have.slug === DEMO_SLUG && have.role === identity.demoRole) return { ok: true, token: null };
    const sample = (await demoAccounts(store)).find((row) => row.role === identity.demoRole);
    if (sample) return { ok: true, token: await openSession(store, String(sample.id)) };
    // No sample workspace on this server: the person is handled like any company user below.
  }

  // 2. The browser already holds a session for this person's account: keep its level in step with their ERP permissions
  //    (a permission removed in Settings > Roles lowers it on their very next HR request).
  if (have && have.slug === WORKSPACE_SLUG && lower(String(have.email)) === email) {
    const level: HrRole = identity.admin ? "owner" : (identity.erpRole ?? "employee");
    if (have.role !== level) await store.db.prepare("UPDATE users SET role=? WHERE id=?").run(level, have.id);
    return { ok: true, token: null };
  }

  // A person is matched to an account (and an account to an employee) by email: without one there is nothing to match.
  if (!email) return { ok: false, status: 403, message: NO_ACCOUNT };

  // 3. Find (or, for an Admin, create) the company workspace and the person's account in it.
  let org = await store.db.prepare("SELECT id FROM organizations WHERE slug=?").get(WORKSPACE_SLUG);
  if (!org) {
    if (!identity.admin) return { ok: false, status: 403, message: NOT_SET_UP };
    try {
      await createWorkspace(store, identity, email);
    } catch (error) {
      // Two first requests at once: the other one created it.
      if (!(await store.db.prepare("SELECT id FROM organizations WHERE slug=?").get(WORKSPACE_SLUG))) throw error;
    }
    org = await store.db.prepare("SELECT id FROM organizations WHERE slug=?").get(WORKSPACE_SLUG);
  }
  const orgId = String(org!.id);

  // ERPOne: the person's ERP permissions decide their HR Studio level, both ways (Settings > Roles): hr.setup -> owner,
  // hr.manage -> HR, otherwise employee. Their account is made the first time they come in, and raised or lowered to match.
  const erpRole: HrRole = identity.admin ? "owner" : (identity.erpRole ?? "employee");
  let account = await store.db.prepare("SELECT * FROM users WHERE org_id=? AND lower(email)=?").get(orgId, email);
  if (account && account.role !== erpRole) {
    await store.db.prepare("UPDATE users SET role=? WHERE id=?").run(erpRole, account.id);
    account = await store.db.prepare("SELECT * FROM users WHERE id=?").get(account.id);
  }
  if (!account) {
    const id = randomUUID();
    const actor: Actor = { id, orgId, name: identity.name, email, accessRole: erpRole, employeeId: null, mustChangePassword: false };
    try {
      await store.transaction(async () => {
        await store.db
          .prepare("INSERT INTO users(id,org_id,name,email,password_hash,role) VALUES(?,?,?,?,?,?)")
          .run(id, orgId, identity.name, email, unusablePassword(), erpRole);
        await store.audit(actor, erpRole === "owner" ? "Added administrator" : erpRole === "hr" ? "Added HR account" : "Added employee account", id);
      });
    } catch (error) {
      if (!(await store.db.prepare("SELECT 1 FROM users WHERE org_id=? AND lower(email)=?").get(orgId, email))) throw error;
    }
    account = await store.db.prepare("SELECT * FROM users WHERE org_id=? AND lower(email)=?").get(orgId, email);
  }
  if (!account.active) return { ok: false, status: 403, message: SWITCHED_OFF };
  // An account the owner created with a temporary password: ERP1 sign-in replaces it.
  if (account.must_change) await store.db.prepare("UPDATE users SET must_change=0 WHERE id=?").run(account.id);
  if (!account.employee_id) await linkEmployee(store, orgId, String(account.id), email);
  return { ok: true, token: await openSession(store, String(account.id)) };
}
