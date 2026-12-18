import "server-only";
import { cache } from "react";
import { eq, sql } from "drizzle-orm";
import { db, rowsOf } from "./db";
import { settings } from "@/db/schema";
import { can } from "@/lib/auth/can";
import { isDemoMode } from "@/lib/auth/demo-mode";
import { getCurrentUser } from "@/lib/auth/current-user";
import { logActivity as erpLogActivity } from "@/lib/activity";
import { renderEmail, type EmailButton } from "./email-layout";
import { logError as hostLogError } from "./host/log-error";
import { mailSender, sendMail as hostSendMail, type MailAttachment, type MailResult } from "./host/mail";
import { siteUrl as hostSiteUrl } from "./host/site-url";

/**
 * The only file in the Recruitment module that knows about the ERP: its session and permissions (lib/auth), its users (app_users), the
 * bell (hr_notifications, shared with Attendance), email, the site address, the organisation's name and the Activity log. Everything else
 * asks here, the same way the Attendance module does.
 *
 * Who may open Recruitment (the App Hub: HR Admin, Support Admin and Super Admin see every department; a department manager only theirs):
 *   recruitment.admin  (or the ERP Admin, "users.manage"): every department, and Settings. The App Hub's HR Admin.
 *   recruitment.use    opens the module; what they see is the departments they are a manager of (rec_dept_admins: data, set in Settings),
 *                      exactly as in the App Hub. Without a department they see nothing.
 */

export type RecUser = {
  id: string;
  name: string;
  email: string;
  /** recruitment.admin or the ERP Admin: every department, and Settings. */
  global: boolean;
  /** Holds recruitment.use (or admin): may open the module. */
  member: boolean;
  /** The departments they may see: every active one when global, else the ones they manage (Recruitment -> Settings). */
  departmentIds: string[];
};
export type Access = { status: "anonymous" } | { status: "ok"; user: RecUser };
export type Person = { id: string; name: string; email: string };

/** Who is asking and which departments they may see. Any signed-in ERP user is "ok"; the guards in dal.ts decide what that allows. */
export const resolveAccess = cache(async (): Promise<Access> => {
  const me = await getCurrentUser();
  if (!me) return { status: "anonymous" };
  const global = can(me, "recruitment.admin") || can(me, "users.manage");
  const member = global || can(me, "recruitment.use");
  const departmentIds = global
    ? rowsOf<{ id: string }>(await db.execute(sql`select id from rec_departments where is_active`)).map((r) => r.id)
    : member
      ? rowsOf<{ id: string }>(await db.execute(sql`
          select a.department_id as id from rec_dept_admins a join rec_departments d on d.id = a.department_id where a.user_id = ${me.id} and d.is_active`)).map((r) => r.id)
      : [];
  return { status: "ok", user: { id: me.id, name: me.name, email: me.email, global, member, departmentIds } };
});

/** Whether the person is still on the temporary password they were given. */
export const needsOwnPassword = async () => !!(await getCurrentUser())?.mustChangePassword;

/** An active person the ERP lets sign in (demo accounts only on a demo site, as lib/auth/access.ts decides). */
const activeSql = () => sql`u.deactivated_at is null and u.can_sign_in and (not u.is_demo or ${isDemoMode()})`;

/** Active ERP users whose name or email contains `q`: the interviewer and recruiter pickers. At most `limit`. */
export async function searchPeople(q: string, limit = 10): Promise<Person[]> {
  const like = `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return rowsOf<Person>(await db.execute(sql`
    select u.id, u.full_name as name, coalesce(u.email, '') as email from app_users u
    where ${activeSql()} and (u.full_name ilike ${like} or u.email ilike ${like})
    order by u.full_name limit ${limit}`));
}

/** These ERP users (active or not), by id. */
export async function peopleByIds(ids: (string | null | undefined)[]): Promise<Map<string, Person>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map();
  const rows = rowsOf<Person>(await db.execute(sql`
    select u.id, u.full_name as name, coalesce(u.email, '') as email from app_users u where u.id in (${sql.join(want.map((i) => sql`${i}::uuid`), sql`, `)})`));
  return new Map(rows.map((r) => [r.id, r]));
}

/** Whether this is an active ERP user (an interviewer, a recruiter). */
export async function activePerson(id: string): Promise<Person | null> {
  const [p] = rowsOf<Person>(await db.execute(sql`select u.id, u.full_name as name, coalesce(u.email, '') as email from app_users u where u.id = ${id}::uuid and ${activeSql()}`));
  return p ?? null;
}

/** Whether this ERP user holds a role that opens Recruitment (recruitment.use, recruitment.admin or the ERP Admin's users.manage). */
export async function canOpenRecruitment(userId: string): Promise<boolean> {
  const [r] = rowsOf<{ yes: boolean }>(await db.execute(sql`
    select exists (select 1 from user_roles ur join role_permissions rp on rp.role_id = ur.role_id
      where ur.user_id = ${userId}::uuid and rp.permission in ('recruitment.use', 'recruitment.admin', 'users.manage')) as yes`));
  return !!r?.yes;
}

/** The ERP users who hear about a department's hiring: its department managers, and HR (recruitment.admin). */
export async function recruitersFor(departmentId: string): Promise<Person[]> {
  const managers = rowsOf<Person>(await db.execute(sql`
    select distinct u.id, u.full_name as name, coalesce(u.email, '') as email from rec_dept_admins a join app_users u on u.id = a.user_id
    where a.department_id = ${departmentId}::uuid and ${activeSql()}`));
  const byId = new Map([...managers, ...(await hrAdmins())].map((p) => [p.id, p]));
  return [...byId.values()];
}

/** HR: the active holders of "recruitment.admin". With none, the ERP Admins ("users.manage"), so nothing is ever sent to nobody. */
export async function hrAdmins(): Promise<Person[]> {
  const find = async (permission: string) =>
    rowsOf<Person>(await db.execute(sql`
      select distinct u.id, u.full_name as name, coalesce(u.email, '') as email from app_users u
      join user_roles ur on ur.user_id = u.id join role_permissions rp on rp.role_id = ur.role_id
      where rp.permission = ${permission} and ${activeSql()}`));
  const hr = await find("recruitment.admin");
  return hr.length ? hr : find("users.manage");
}

/** The bell (hr_notifications, shared with Attendance). Never throws. `link` is a page of this site; `key` makes the same event a single notice. */
export async function notify(notices: { userId: string; title: string; body?: string; link?: string; key: string }[]): Promise<void> {
  if (!notices.length) return;
  try {
    const values = notices.map((n) => sql`(${n.userId}::uuid, 'recruitment', ${n.title}, ${n.body ?? null}, ${n.link ?? null}, ${`rec:${n.key}`})`);
    await db.execute(sql`insert into hr_notifications (user_id, kind, title, body, link, dedupe_key) values ${sql.join(values, sql`, `)} on conflict (user_id, dedupe_key) do nothing`);
  } catch (e) {
    // a missed bell never fails the action
    hostLogError("[recruitment] could not save notifications", e);
  }
}

/** How many unread notices the person has, of any HR module (for the bell in the Recruitment frame). Never throws: the bell must not take a page down. */
export async function unreadNotices(userId: string): Promise<number> {
  try {
    return rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from hr_notifications where user_id = ${userId}::uuid and read_at is null`))[0]?.n ?? 0;
  } catch (e) {
    hostLogError("[recruitment] could not count notifications", e);
    return 0;
  }
}

/** The organisation using the ERP (Settings > Organisation profile): its name, address, email and phone, for emails, letters and pages. */
export type OrgProfile = { name: string; address: string; email: string; phone: string };
export const orgProfile = cache(async (): Promise<OrgProfile> => {
  try {
    const [r] = await db.select({ name: settings.orgName, address: settings.orgAddress, email: settings.orgEmail, phone: settings.orgPhone }).from(settings).where(eq(settings.id, 1));
    return { name: (r?.name ?? "").trim(), address: (r?.address ?? "").trim(), email: (r?.email ?? "").trim(), phone: (r?.phone ?? "").trim() };
  } catch (e) {
    hostLogError("[recruitment] could not read the organisation profile", e);
    return { name: "", address: "", email: "", phone: "" };
  }
});
/** The organisation's name as the texts say it ("our organisation" until Settings has one). */
export const orgName = async () => (await orgProfile()).name || "our organisation";

/** Where replies to Recruitment's emails go: REC_MAIL_REPLY_TO (changeable in Vercel), else the organisation's email in Settings, else nowhere in particular. */
export const replyToAddress = async () => (process.env.REC_MAIL_REPLY_TO ?? "").trim() || (await orgProfile()).email;

/** The address the emails come from (SMTP_FROM, else SMTP_FROM_EMAIL, without a display name): the calendar invitations' organizer. Null when email is not set up. */
export const senderAddress = (): string | null => {
  const from = mailSender();
  return (/<([^>]+)>/.exec(from)?.[1] ?? from).trim() || null;
};

/**
 * Email through the ERP's SMTP settings, from SMTP_FROM with replies to replyToAddress(), in the organisation's layout (name, message,
 * footer) with a plain-text version. `text` is written as in the templates (email-layout.ts). Never throws.
 */
export async function sendMail(to: string, subject: string, text: string, opts: { button?: EmailButton | null; buttons?: Record<string, EmailButton | null>; attachments?: MailAttachment[] } = {}): Promise<MailResult> {
  try {
    const org = await orgProfile();
    const { html, text: plain } = renderEmail(text, { org, button: opts.button, buttons: opts.buttons });
    return await hostSendMail(to, subject, html, { text: plain, replyTo: (await replyToAddress()) || undefined, attachments: opts.attachments });
  } catch {
    return "failed";
  }
}

/** This site's address, for links in emails; empty when it is not set. */
export const siteUrl = () => {
  try {
    return hostSiteUrl();
  } catch {
    return "";
  }
};

/** The error log (server only): the code and first line of the message, never the error object. */
export const logError = (message: string, e: unknown) => hostLogError(message, e);

/** A line in the ERP's Activity log (area "Recruitment") for something a signed-in person did. Never throws. */
export async function audit(actor: { id: string } | null | undefined, action: string, summary: string, entity?: { type: string; id: string }, data?: Record<string, unknown>): Promise<void> {
  if (!actor?.id) return;
  await erpLogActivity({ area: "Recruitment", action, summary, entityType: entity?.type ?? null, entityId: entity?.id ?? null, data: data ?? null, userId: actor.id });
}
