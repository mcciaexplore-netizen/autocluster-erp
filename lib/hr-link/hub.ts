import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { isDemoMode } from "@/lib/auth/demo-mode";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { rowsOf } from "@/lib/attendance/db";
import { pendingCountAll } from "@/lib/attendance/approvals";
import { todayBoard, type TodayBoard } from "@/lib/attendance/overview";
import { monthlyReport } from "@/lib/attendance/reports";
import { istDay } from "@/lib/attendance/time";
import { openWorkspace } from "./context";
import { linkPeople, type ErpLogin, type ErpTeamMember } from "./hub-rules";
import { erpLinks } from "./access";
import { employeeOf, previewAccess } from "./erp-access";
import { normEmail } from "./rules";

/**
 * The "ERP modules" overview inside HR Studio: HR Studio holds the people, and this reads what each ERP1 module knows about them.
 *
 * It only READS. Every module is read in its own try/catch, so a module whose tables are not set up on this site (or that the viewer is
 * not allowed to see) leaves its card out or marked "not set up", and never breaks the page. Which numbers a viewer sees follows their own
 * ERP1 permissions (CRM numbers need "View CRM", Planning numbers "View Planning", Recruitment numbers the recruiter rule); the page itself
 * is for Attendance Admin (HR) and the ERP Admin, the same door as the Attendance admin tab.
 */

export interface HubCard {
  key: "hr" | "attendance" | "recruitment" | "crm" | "planning";
  title: string;
  /** Where "Open" goes (in the whole window, not in the frame). */
  href: string;
  lines: { label: string; value: number }[];
  /** Set when the numbers could not be read ("not set up on this site yet"). */
  note?: string;
}

export interface HubPerson {
  employeeId: string;
  name: string;
  designation: string;
  department: string;
  status: string;
  /** The ERP login found for this employee: "yes", "switched off" or "no login". */
  login: "yes" | "off" | "none";
  matchedBy: "email" | "name" | null;
  /** Attendance today ("In office", "Remote", "On leave", "Not in yet", "Off"), null when the person is not an Attendance member. */
  today: string | null;
  month: { present: number; absent: number; late: number; leave: number } | null;
  leaveDaysThisYear: number | null;
  /** Null when the viewer may not see CRM, or the person has no team member record. */
  openLeads: number | null;
  openJobs: number | null;
  hoursThisMonth: number | null;
}

export interface HubErpPerson {
  key: string;
  source: "login" | "team";
  name: string;
  email: string;
  phone: string;
  designation: string;
  /** YYYY-MM-DD */
  joiningDate: string;
}

/** What "Give ERP access" would do right now (numbers only; nothing secret). */
export interface HubAccess {
  /** The viewer may press the button (the ERP Admin: "users.manage"). */
  canCreate: boolean;
  /** HR Studio employees with an email of their own and no ERP record: they would get a sign-in. */
  signIn: number;
  /** Employees with no usable email: they would become ERP people who cannot sign in yet. */
  nameOnly: number;
  alreadyThere: number;
  skipped: { name: string; message: string }[];
}

export type HubData = {
  day: string;
  month: string;
  cards: HubCard[];
  hr: { ok: true; departments: string[]; employees: number } | { ok: false; message: string };
  people: HubPerson[];
  notInHr: HubErpPerson[];
  access: HubAccess | null;
  showCrm: boolean;
  showPlanning: boolean;
};

const MONTH_START_SQL = sql`(date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`;

/** Runs one module's reader; a failure (missing tables, no permission) is "not available", never an error for the page. */
async function safely<T>(label: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (e) {
    console.error(`[hr-link] ERP modules overview: could not read ${label}:`, e instanceof Error ? e.message : "unknown error");
    return null;
  }
}

const TODAY_LABELS: { key: keyof Pick<TodayBoard, "inOffice" | "remote" | "onLeave" | "notIn" | "off">; label: string }[] = [
  { key: "inOffice", label: "In office" },
  { key: "remote", label: "Remote" },
  { key: "onLeave", label: "On leave" },
  { key: "notIn", label: "Not in yet" },
  { key: "off", label: "Off" },
];

export async function loadHub(me: CurrentUser): Promise<HubData> {
  const day = istDay();
  const month = day.slice(0, 7);
  const year = Number(day.slice(0, 4));
  const showCrm = can(me, "crm.view");
  const showPlanning = can(me, "planning.view");
  const links = await erpLinks();

  // ---- ERP people (logins and team members) -------------------------------------------------------------------------------
  const demo = isDemoMode();
  const users = await safely("the ERP logins", async () =>
    rowsOf<{ id: string; name: string; email: string | null; mobile: string | null; team_member_id: string | null; active: boolean }>(
      await db.execute(sql`select id, full_name as name, email, mobile, team_member_id,
        (deactivated_at is null and can_sign_in and (not is_demo or ${demo})) as active from app_users`),
    ),
  );
  const teamRows = await safely("the team members", async () =>
    rowsOf<{ id: string; name: string; email: string | null; phone: string | null }>(
      await db.execute(sql`select id, name, email, phone from team_members where is_active`),
    ),
  );
  const logins: ErpLogin[] = (users ?? []).map((u) => ({ id: u.id, name: u.name, email: u.email ?? "", teamMemberId: u.team_member_id, active: u.active }));
  const team: ErpTeamMember[] = (teamRows ?? []).map((t) => ({ id: t.id, name: t.name, email: t.email ?? "" }));
  const mobileOf = new Map((users ?? []).map((u) => [u.id, u.mobile ?? ""]));
  const phoneOfTeam = new Map((teamRows ?? []).map((t) => [t.id, t.phone ?? ""]));

  // ---- Attendance ---------------------------------------------------------------------------------------------------------
  const board = await safely("Attendance today", () => todayBoard());
  const report = await safely("the Attendance month", () => monthlyReport(month));
  const waiting = await safely("Attendance requests", () => pendingCountAll());
  const leaveDays = await safely("approved leave", async () =>
    rowsOf<{ user_id: string; days: number }>(
      await db.execute(sql`select user_id, coalesce(sum(days_count), 0)::float as days from att_leave_requests
        where status = 'approved' and start_date >= ${`${year}-01-01`} and start_date <= ${`${year}-12-31`} group by user_id`),
    ),
  );
  const todayOf = new Map<string, string>();
  if (board) for (const { key, label } of TODAY_LABELS) for (const p of board[key]) todayOf.set(p.id, label);
  const monthOf = new Map((report ?? []).map((l) => [l.userId, l]));
  const leaveOf = new Map((leaveDays ?? []).map((r) => [r.user_id, Number(r.days)]));

  // ---- CRM and Planning (only what the viewer may see) --------------------------------------------------------------------
  const crm = showCrm
    ? await safely("CRM", async () => {
        const [totals] = rowsOf<{ open: number; unassigned: number; won_month: number }>(
          await db.execute(sql`select
              count(*) filter (where won_at is null and lost_at is null)::int as open,
              count(*) filter (where won_at is null and lost_at is null and assigned_to is null)::int as unassigned,
              count(*) filter (where won_at >= ${MONTH_START_SQL})::int as won_month
            from leads where deleted_at is null`),
        );
        const per = rowsOf<{ id: string; n: number }>(
          await db.execute(sql`select assigned_to as id, count(*)::int as n from leads
            where deleted_at is null and won_at is null and lost_at is null and assigned_to is not null group by assigned_to`),
        );
        return { totals, per: new Map(per.map((r) => [r.id, Number(r.n)])) };
      })
    : null;
  const planning = showPlanning
    ? await safely("Planning", async () => {
        const status = rowsOf<{ status: string; n: number }>(await db.execute(sql`select status::text as status, count(*)::int as n from jobs group by status`));
        const open = rowsOf<{ id: string; n: number }>(
          await db.execute(sql`select operator_id as id, count(*)::int as n from jobs
            where status in ('TO_PLAN', 'PLANNED', 'RUNNING', 'ON_HOLD') and operator_id is not null group by operator_id`),
        );
        const hours = rowsOf<{ id: string; h: number }>(
          await db.execute(sql`select operator_id as id,
              coalesce(sum(extract(epoch from (coalesce(ended_at, now()) - started_at))), 0)::float / 3600 as h
            from job_time_logs where operator_id is not null and started_at >= ${MONTH_START_SQL} group by operator_id`),
        );
        return { status: new Map(status.map((r) => [r.status, Number(r.n)])), open: new Map(open.map((r) => [r.id, Number(r.n)])), hours: new Map(hours.map((r) => [r.id, Number(r.h)])) };
      })
    : null;

  // ---- HR Studio's people -------------------------------------------------------------------------------------------------
  const ws = await openWorkspace();
  let hr: HubData["hr"];
  let people: HubPerson[] = [];
  let notInHr: HubErpPerson[] = [];
  let access: HubAccess | null = null;
  let hrEmails = new Set<string>();
  if (!ws.ok) {
    hr = {
      ok: false,
      message:
        ws.reason === "no-workspace"
          ? "HR Studio has no workspace for this company yet: an ERP Admin has to open HR Studio once to set it up."
          : "HR Studio could not be reached just now, so the people list is not shown. The module numbers above are still current.",
    };
  } else {
    try {
      const employees = await ws.store.list(ws.orgId, "employees");
      const departments: string[] = (await ws.store.company(ws.orgId)).departments ?? [];
      hrEmails = new Set(employees.map((e) => normEmail(e.email)).filter(Boolean));
      const linked = linkPeople(
        employees.map((e) => ({ id: String(e.id), name: String(e.name ?? ""), email: e.email ? String(e.email) : "" })),
        logins,
        team,
      );
      const byId = new Map(linked.links.map((l) => [l.employeeId, l]));
      people = employees
        .map((e): HubPerson => {
          const l = byId.get(String(e.id))!;
          const uid = l.login?.id ?? null;
          const tid = l.teamMember?.id ?? null;
          const m = uid ? monthOf.get(uid) : undefined;
          return {
            employeeId: String(e.id),
            name: String(e.name ?? ""),
            designation: String(e.role ?? ""),
            department: String(e.department ?? ""),
            status: String(e.status ?? ""),
            login: l.login ? (l.login.active ? "yes" : "off") : "none",
            matchedBy: l.by,
            today: uid ? (todayOf.get(uid) ?? null) : null,
            month: m ? { present: m.present, absent: m.absent, late: m.late, leave: m.leave } : null,
            leaveDaysThisYear: uid && monthOf.has(uid) ? (leaveOf.get(uid) ?? 0) : null,
            openLeads: crm && tid ? (crm.per.get(tid) ?? 0) : null,
            openJobs: planning && tid ? (planning.open.get(tid) ?? 0) : null,
            hoursThisMonth: planning && tid ? (planning.hours.get(tid) ?? 0) : null,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      // ERP people HR Studio does not know yet (with what their Attendance profile already says, for the "Add" form).
      const profiles = await safely("the Attendance profiles", async () =>
        rowsOf<{ user_id: string; designation: string | null; joined: string | null }>(
          await db.execute(sql`select user_id, designation, date_of_joining::text as joined from att_user_profiles`),
        ),
      );
      const profileOf = new Map((profiles ?? []).map((p) => [p.user_id, p]));
      const loginRows = new Map((users ?? []).map((u) => [u.id, u]));
      notInHr = [
        ...linked.unlinkedLogins.map((l): HubErpPerson => {
          const p = profileOf.get(l.id);
          return { key: `login:${l.id}`, source: "login", name: l.name, email: l.email, phone: mobileOf.get(l.id) ?? loginRows.get(l.id)?.mobile ?? "", designation: p?.designation ?? "", joiningDate: p?.joined ?? "" };
        }),
        ...linked.unlinkedTeamMembers.map((t): HubErpPerson => ({ key: `team:${t.id}`, source: "team", name: t.name, email: t.email, phone: phoneOfTeam.get(t.id) ?? "", designation: "", joiningDate: "" })),
      ].sort((a, b) => a.name.localeCompare(b.name));
      const plan = await safely("the ERP access plan", () => previewAccess(db, employees.map((e) => employeeOf(e as Record<string, unknown>))));
      if (plan) {
        access = {
          canCreate: can(me, "users.manage"),
          signIn: plan.create.filter((i) => i.kind === "signin").length,
          nameOnly: plan.create.filter((i) => i.kind === "name-only").length,
          alreadyThere: plan.alreadyThere,
          skipped: plan.skipped.map((s) => ({ name: s.name, message: s.message })),
        };
      }
      hr = { ok: true, departments, employees: employees.length };
    } catch (e) {
      console.error("[hr-link] ERP modules overview: HR Studio could not be read:", e instanceof Error ? e.message : "unknown error");
      people = [];
      notInHr = [];
      access = null;
      hr = { ok: false, message: "HR Studio could not be read just now, so the people list is not shown. The module numbers above are still current." };
    }
  }

  // ---- Recruitment (the recruiter rule) -----------------------------------------------------------------------------------
  const recruitment = links.recruitment
    ? await safely("Recruitment", async () => {
        const [jobsRow] = rowsOf<{ open_jobs: number }>(await db.execute(sql`select count(*) filter (where status = 'open')::int as open_jobs from rec_jobs`));
        const [cand] = rowsOf<{ active: number; hired: number }>(
          await db.execute(sql`select count(*) filter (where status not in ('hired', 'rejected'))::int as active, count(*) filter (where status = 'hired')::int as hired from rec_candidates`),
        );
        const hired = rowsOf<{ email: string }>(await db.execute(sql`select lower(trim(email)) as email from rec_candidates where status = 'hired'`));
        const waitingForHr = ws.ok ? new Set(hired.map((h) => h.email).filter((e) => e && !hrEmails.has(e))).size : 0;
        return { openJobs: jobsRow?.open_jobs ?? 0, active: cand?.active ?? 0, hired: cand?.hired ?? 0, waitingForHr };
      })
    : null;

  // ---- The cards ----------------------------------------------------------------------------------------------------------
  const cards: HubCard[] = [];
  cards.push({
    key: "hr",
    title: "HR Studio (people)",
    href: "/hr",
    lines: hr.ok ? [{ label: "Employees", value: hr.employees }, { label: "Departments", value: hr.departments.length }, { label: "With an ERP login", value: people.filter((p) => p.login !== "none").length }, { label: "In ERP, not in HR Studio", value: notInHr.length }] : [],
    note: hr.ok ? undefined : hr.message,
  });
  cards.push({
    key: "attendance",
    title: "Attendance",
    href: "/attendance/admin",
    lines: board ? [...TODAY_LABELS.slice(0, 4).map(({ key, label }) => ({ label, value: board[key].length })), { label: "Leave requests waiting", value: waiting ?? 0 }] : [],
    note: board ? undefined : "Attendance is not set up on this site yet.",
  });
  if (links.recruitment)
    cards.push({
      key: "recruitment",
      title: "Recruitment",
      href: "/recruitment/admin",
      lines: recruitment ? [{ label: "Open jobs", value: recruitment.openJobs }, { label: "Candidates in progress", value: recruitment.active }, { label: "Hired", value: recruitment.hired }, { label: "Hired, not yet in HR Studio", value: recruitment.waitingForHr }] : [],
      note: recruitment ? undefined : "Recruitment is not set up on this site yet.",
    });
  if (showCrm)
    cards.push({
      key: "crm",
      title: "CRM",
      href: "/crm",
      lines: crm ? [{ label: "Open enquiries", value: crm.totals?.open ?? 0 }, { label: "Without an owner", value: crm.totals?.unassigned ?? 0 }, { label: "Won this month", value: crm.totals?.won_month ?? 0 }] : [],
      note: crm ? undefined : "CRM could not be read just now.",
    });
  if (showPlanning)
    cards.push({
      key: "planning",
      title: "Planning (jobs)",
      href: "/planning",
      lines: planning
        ? [
            { label: "To plan", value: planning.status.get("TO_PLAN") ?? 0 },
            { label: "Planned", value: planning.status.get("PLANNED") ?? 0 },
            { label: "Running", value: planning.status.get("RUNNING") ?? 0 },
            { label: "On hold", value: planning.status.get("ON_HOLD") ?? 0 },
          ]
        : [],
      note: planning ? undefined : "Planning could not be read just now.",
    });

  return { day, month, cards, hr, people, notInHr, access, showCrm: !!crm, showPlanning: !!planning };
}
