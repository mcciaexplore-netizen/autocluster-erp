import "server-only";
import { cache } from "react";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db, rowsOf } from "./db";
import { appUsers } from "@/db/schema";
import { hrNotifications, userProfiles } from "@/db/schema-attendance";
import { can } from "@/lib/auth/can";
import { isDemoMode } from "@/lib/auth/demo-mode";
import { getCurrentUser, type CurrentUser } from "@/lib/auth/current-user";
import { logActivity } from "@/lib/activity";
import { attRolesFor, type AttRole } from "./att.manifest";
import { clientIp } from "./host/ip";
import { logError as hostLogError } from "./host/log-error";
import { escapeHtml, sendMail } from "./host/mail";
import { siteUrl } from "./host/site-url";
import { wouldCreateCycle } from "./host/cycle";

/**
 * The only file in the Attendance module that knows about the ERP's users and session: who is asking (lib/auth), the people Attendance
 * covers (app_users), their reporting manager and designation (att_user_profiles: the ERP has no such fields), the bell
 * (hr_notifications), email, the error log and the activity log. Everything else asks here, as in the other modules.
 *
 * Members are active ERP users whose role grants "attendance.use" (or "attendance.admin", or who are ERP Admins: "users.manage"); HR are
 * the holders of "attendance.admin". A person's reporting manager is att_user_profiles.reporting_manager_id: HR change it from People
 * here, through setManager(), which applies the App Hub's cycle rule and records the change in the Activity log.
 */

export type AttUser = { id: string; name: string; email: string; roles: AttRole[] };
export type Access = { status: "anonymous" } | { status: "ok"; user: AttUser };
export type Person = { id: string; name: string; email: string };
export type Member = Person & {
  designation: string | null;
  managerId: string | null;
  /** The ERP has no teams, so these are always null (the Today board shows no team filter then). */
  teamId: string | null;
  teamName: string | null;
};

/** What the ERP's permissions say about the person, as Attendance roles (see att.manifest.ts). */
export function attUserFrom(me: CurrentUser): AttUser {
  const roles = attRolesFor({ superAdmin: can(me, "users.manage"), member: can(me, "attendance.use"), admin: can(me, "attendance.admin") });
  return { id: me.id, name: me.name, email: me.email, roles };
}

/** Who is asking and their roles here. Any signed-in ERP user is "ok", with or without roles. */
export const resolveAccess = cache(async (): Promise<Access> => {
  const me = await getCurrentUser();
  return me ? { status: "ok", user: attUserFrom(me) } : { status: "anonymous" };
});

/** Whether the person is still on the temporary password they were given. */
export const needsOwnPassword = async () => !!(await getCurrentUser())?.mustChangePassword;

/** An active person the ERP lets sign in (demo accounts only on a demo site, as lib/auth/access.ts decides). */
const activeSql = () => sql`u.deactivated_at is null and u.can_sign_in and (not u.is_demo or ${isDemoMode()})`;
/** Holds the module: "attendance.use", "attendance.admin" or "users.manage" (ERP Admin) in any of their roles. */
const memberSql = () => sql`exists (select 1 from user_roles ur join role_permissions rp on rp.role_id = ur.role_id where ur.user_id = u.id and rp.permission in ('attendance.use', 'attendance.admin', 'users.manage'))`;

/** Not marked "Not an employee" in Settings > Users (Issue #90): a system sign-in is in no list, report, picker or reminder here. It keeps its permissions. */
const isEmployeeSql = () => sql`not u.keep_out_of_hr`;

/** For SQL that must know who is still active: `... not in (${activeUsersSql()})` (the ids of active ERP users, as `select u.id ...`). */
export const activeUsersSql = () => sql`select u.id from app_users u where ${activeSql()}`;

type MemberRow = { id: string; name: string; email: string; designation: string | null; manager_id: string | null };
const toMember = (r: MemberRow): Member => ({ id: r.id, name: r.name, email: r.email, designation: r.designation, managerId: r.manager_id, teamId: null, teamName: null });

/** Everyone Attendance covers: active ERP users who hold the module or are HR, by name, without those marked "Not an employee". Cached per request (every page that shows people uses it). */
export const listMembers = cache(async (): Promise<Member[]> => {
  const res = await db.execute(sql`
    select u.id, u.full_name as name, coalesce(u.email, '') as email, p.designation, p.reporting_manager_id as manager_id
    from app_users u
    left join att_user_profiles p on p.user_id = u.id
    where ${activeSql()} and ${memberSql()} and ${isEmployeeSql()}
    order by u.full_name`);
  return rowsOf<MemberRow>(res).map(toMember);
});

/** HR: the active holders of "attendance.admin". With none, the ERP Admins ("users.manage"), so a request is never sent to nobody. */
export async function hrIds(): Promise<string[]> {
  const find = async (permission: string) => {
    const res = await db.execute(sql`
      select distinct u.id from app_users u
      join user_roles ur on ur.user_id = u.id
      join role_permissions rp on rp.role_id = ur.role_id
      where rp.permission = ${permission} and ${activeSql()}`);
    return rowsOf<{ id: string }>(res).map((r) => r.id);
  };
  const hr = await find("attendance.admin");
  return hr.length ? hr : find("users.manage");
}

/** An ERP user's name, email, manager and whether they are active, by id. */
export async function personFacts(id: string): Promise<(Person & { managerId: string | null; active: boolean }) | null> {
  const [u] = await db
    .select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email, deactivatedAt: appUsers.deactivatedAt, canSignIn: appUsers.canSignIn, isDemo: appUsers.isDemo, managerId: userProfiles.reportingManagerId })
    .from(appUsers)
    .leftJoin(userProfiles, eq(userProfiles.userId, appUsers.id))
    .where(eq(appUsers.id, id));
  return u ? { id: u.id, name: u.name, email: u.email ?? "", managerId: u.managerId ?? null, active: !u.deactivatedAt && u.canSignIn && (!u.isDemo || isDemoMode()) } : null;
}

/** Which of these ERP users are active accounts. */
export async function activeUserIds(ids: (string | null | undefined)[]): Promise<Set<string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Set();
  const rows = await db
    .select({ id: appUsers.id })
    .from(appUsers)
    .where(and(inArray(appUsers.id, want), isNull(appUsers.deactivatedAt), eq(appUsers.canSignIn, true), isDemoMode() ? undefined : eq(appUsers.isDemo, false)));
  return new Set(rows.map((r) => r.id));
}

/** These ERP users (active or not), by id. */
export async function peopleByIds(ids: (string | null | undefined)[]): Promise<Map<string, Person>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map();
  const rows = await db.select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email }).from(appUsers).where(inArray(appUsers.id, want));
  return new Map(rows.map((r) => [r.id, { id: r.id, name: r.name, email: r.email ?? "" }]));
}

/** Members whose name or email matches (at most 15), for CC and manager pickers. (The App Hub searched every active user.) */
export async function searchHubUsers(q: string): Promise<Person[]> {
  const term = q.trim().slice(0, 80);
  if (term.length < 2) return [];
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const res = await db.execute(sql`
    select u.id, u.full_name as name, coalesce(u.email, '') as email from app_users u
    where ${activeSql()} and ${memberSql()} and ${isEmployeeSql()} and (u.full_name ilike ${like} or u.email ilike ${like})
    order by u.full_name limit 15`);
  return rowsOf<Person>(res);
}

/** The ERP has no teams: the Today board's team filter shows only when there are some. */
export async function teamsAndBranches(): Promise<{ teams: { id: string; name: string }[] }> {
  return { teams: [] };
}

/** A problem HR can fix (shown as is). */
export class HostError extends Error {}

/**
 * Sets a person's reporting manager (null clears it), in att_user_profiles. Refuses a manager who is inactive or would make a loop
 * (someone above themself), as the App Hub's own profile editor does, and records the change in the Activity log.
 */
export async function setManager(actor: { id: string; name: string }, userId: string, managerId: string | null): Promise<{ name: string }> {
  const person = await personFacts(userId);
  if (!person?.active) throw new HostError("That person is no longer an active user. Reload and try again.");
  if (managerId === userId) throw new HostError("Someone cannot report to themself.");
  if (managerId) {
    const m = await personFacts(managerId);
    if (!m?.active) throw new HostError("That manager is not an active user.");
    const all = await db.select({ id: userProfiles.userId, managerId: userProfiles.reportingManagerId }).from(userProfiles);
    const managerOf = new Map(all.map((r) => [r.id, r.managerId]));
    if (wouldCreateCycle(userId, managerId, (id) => managerOf.get(id))) throw new HostError(`${m.name} reports (directly or not) to ${person.name}, so cannot be their manager.`);
  }
  if (person.managerId === managerId) return { name: person.name };
  await db.insert(userProfiles).values({ userId, reportingManagerId: managerId }).onConflictDoUpdate({ target: userProfiles.userId, set: { reportingManagerId: managerId, updatedAt: new Date() } });
  await logActivity({
    area: "Attendance",
    action: "manager changed",
    summary: `Reporting manager of ${person.name} changed`,
    entityType: "user",
    entityId: userId,
    data: { from: person.managerId, to: managerId },
    userId: actor.id,
  });
  return { name: person.name };
}

// ── The rest of the host ───────────────────────────────────────────────────

/** The bell (hr_notifications). Never throws. `link` is a page of this site; `key` makes the same event a single notice. */
export async function notify(notices: { userId: string; title: string; body?: string; link?: string; key: string }[]): Promise<void> {
  if (!notices.length) return;
  try {
    await db
      .insert(hrNotifications)
      .values(notices.map((n) => ({ userId: n.userId, kind: "attendance", title: n.title, body: n.body ?? null, link: n.link ?? null, dedupeKey: `att:${n.key}` })))
      .onConflictDoNothing();
  } catch (e) {
    // a notice that cannot be sent must not undo the change behind it
    hostLogError("[attendance] could not save notifications", e);
  }
}

/** An email (only when Settings -> email is on). Never throws. */
export async function email(to: string[], subject: string, lines: string[], link?: string): Promise<void> {
  if (!to.length) return;
  let url: string | null = null;
  try {
    url = link ? `${siteUrl().replace(/\/+$/, "")}${link}` : null;
  } catch {
    // no site address set: the email goes without a link rather than not at all
  }
  const html = `${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("")}${url ? `<p><a href="${escapeHtml(url)}">Open in the ERP</a></p>` : ""}`;
  for (const addr of to) {
    try {
      await sendMail(addr, subject, html);
    } catch {
      // email is a courtesy; the bell already has it
    }
  }
}

/** The site's own address (https://...), for the push services' contact. Null when it is not set (production without APP_URL). */
export const siteOrigin = (): string | null => {
  try {
    return siteUrl().replace(/\/+$/, "");
  } catch {
    return null;
  }
};

/** The newest Attendance notice for a person (what a phone notification shows), or null. */
export async function latestNotice(userId: string): Promise<{ title: string; body: string | null; link: string | null; createdAt: Date } | null> {
  const [n] = await db
    .select({ title: hrNotifications.title, body: hrNotifications.body, link: hrNotifications.link, createdAt: hrNotifications.createdAt })
    .from(hrNotifications)
    .where(and(eq(hrNotifications.userId, userId), eq(hrNotifications.kind, "attendance")))
    .orderBy(desc(hrNotifications.createdAt))
    .limit(1);
  return n ?? null;
}

/** The address the current request came from (set by Vercel, so the visitor cannot choose it). */
export const requestIp = async () => clientIp(await headers());

/** For the debug-ip route: the address used, and the raw headers it can come from (Vercel sets all three; the first one present wins). */
export async function requestIpDetails(): Promise<{ ip: string | null; headers: Record<string, string | null> }> {
  const h = await headers();
  return { ip: clientIp(h), headers: { "x-vercel-forwarded-for": h.get("x-vercel-forwarded-for"), "x-real-ip": h.get("x-real-ip"), "x-forwarded-for": h.get("x-forwarded-for") } };
}

/** How many unread notices the person has, of any HR module (for the bell in the Attendance frame). Never throws: the bell must not take a page down. */
export async function unreadNotices(userId: string): Promise<number> {
  try {
    const res = await db.execute(sql`select count(*)::int as n from hr_notifications where user_id = ${userId} and read_at is null`);
    return rowsOf<{ n: number }>(res)[0]?.n ?? 0;
  } catch (e) {
    hostLogError("[attendance] could not count notifications", e);
    return 0;
  }
}

/** The error log (server only): the code and first line of the message, never the error object. */
export const logError = (message: string, e: unknown) => hostLogError(message, e);
