/**
 * Recruitment (ported from the MCCIA App Hub), integration test against a real Postgres: the module's server code called directly (no
 * browser, no web server): who may open it and which departments they see (HR, department manager, "use" without a department, the ERP
 * Admin, signed out), departments and managers, jobs and their scoping, application forms and their tokens, applying (the resume's rules, a
 * duplicate, a closed job, the same id twice), stages, notes and the timeline, interviews (the calendar token, a cancellation), offers
 * (draft, letter, send, answer once, expiry, the token), notices, the Activity log, the public upload ticket, and the two additions: the
 * public openings feed and the staff openings-with-counts function.
 *
 * The App Hub has no tests of its own for Recruitment, so these checks are written against its code and rules (see RECRUITMENT-PARITY.md).
 * The schema comes from tests/db-setup.ts (drizzle-kit push of db/schema.ts, db/schema-attendance.ts and db/schema-recruitment.ts); the
 * hand-written SQL files are run over it (and again, to show they are repeatable). The file store is an in-memory fake of @vercel/blob, so
 * nothing is uploaded anywhere. Everything this test creates is named "ZZR"/"zzr-" and removed when it finishes.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as H from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
const afterQueue: (() => unknown)[] = [];
const blob = vi.hoisted(() => ({ files: new Map<string, { bytes: Uint8Array; contentType: string }>() }));

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ db }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {}, after: (fn: () => unknown) => { afterQueue.push(fn); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
// An in-memory private store in place of Vercel Blob.
vi.mock("@vercel/blob", () => {
  class BlobNotFoundError extends Error {}
  const bytesOf = (b: unknown) => (b instanceof Uint8Array ? new Uint8Array(b) : new Uint8Array(b as ArrayBuffer));
  return {
    BlobNotFoundError,
    put: async (key: string, body: unknown, o: { contentType: string }) => { blob.files.set(key, { bytes: bytesOf(body), contentType: o.contentType }); return { pathname: key }; },
    head: async (key: string) => { if (!blob.files.has(key)) throw new BlobNotFoundError(); return { pathname: key }; },
    get: async (key: string) => {
      const f = blob.files.get(key);
      if (!f) return null;
      return { statusCode: 200, stream: new Response(f.bytes as BodyInit).body, blob: { size: f.bytes.length, contentType: f.contentType } };
    },
    del: async (keys: string | string[]) => { for (const k of [keys].flat()) blob.files.delete(k); },
    list: async () => ({ blobs: [] }),
  };
});

type Mods = {
  host: typeof import("@/lib/recruitment/host-adapter");
  dal: typeof import("@/lib/recruitment/dal");
  dep: typeof import("@/lib/recruitment/departments");
  jobs: typeof import("@/lib/recruitment/jobs");
  forms: typeof import("@/lib/recruitment/forms");
  cand: typeof import("@/lib/recruitment/candidates");
  iv: typeof import("@/lib/recruitment/interviews");
  off: typeof import("@/lib/recruitment/offers");
  open: typeof import("@/lib/recruitment/openings");
  notices: typeof import("@/lib/recruitment/notices");
  scope: typeof import("@/lib/recruitment/scope");
  act: typeof import("@/lib/recruitment/actions/admin");
  pub: typeof import("@/lib/recruitment/actions/apply");
  activity: typeof import("@/lib/recruitment/activity");
  dash: typeof import("@/lib/recruitment/dashboard");
};
let M_: Mods;

let checks = 0;
const check = (name: string, pass: unknown, extra: unknown = "") => {
  checks++;
  expect(!!pass, `${name}${pass || extra === "" ? "" : `  -> ${JSON.stringify(extra).slice(0, 400)}`}`).toBe(true);
};
const SQL_DIR = path.resolve(__dirname, "../drizzle/recruitment");
const runSqlFile = async (name: string) => { await pool.query(fs.readFileSync(path.join(SQL_DIR, name), "utf8")); };

type Person = typeof H.appUsers.$inferSelect;
const PERMS = new Map<string, string[]>(); // user id -> permissions of their role
const as = (p: Person | null) => {
  if (!p) { current = null; return; }
  const permissions = PERMS.get(p.id) ?? [];
  const grants = buildGrants([{ scopeOwnDepartments: false, permissions }], { allDepartments: true, departments: [] });
  current = { id: p.id, authUserId: "t", sessionId: "t", name: p.fullName, email: p.email ?? "", mobile: null, teamMemberId: p.teamMemberId, mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [], grants } as CurrentUser;
};

const F = {} as {
  hr: Person; erpAdmin: Person; dana: Person; evan: Person; nora: Person; ivan: Person; outsider: Person; gone: Person;
  deptA: string; deptB: string; deptOff: string;
  jobA: string; jobB: string; jobDraft: string; jobHold: string; jobClosed: string; jobNoForm: string; jobOffDept: string;
  formA: string; tokenA: string; formB: string; tokenB: string; formGeneral: string; tokenGeneral: string; formOff: string;
  candA1: string; candA2: string; candB1: string;
  ivA: string; ivToken: string;
  hadSettings: boolean;
};

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]); // "%PDF-1.4"
const putResume = (uploadId: string, ext = "pdf", name = "resume") => { blob.files.set(`local/recruitment/resumes/${uploadId}/${name}.${ext}`, { bytes: PDF, contentType: "application/pdf" }); };
const applyInput = (over: Record<string, unknown> = {}) => ({ name: "ZZR Applicant", email: `zzr-${randomUUID().slice(0, 8)}@example.com`, phone: "+91 98765 43210", experienceYears: 2, currentCompany: "", linkedinUrl: "", uploadId: randomUUID(), resumeName: "cv.pdf", answers: {}, jobId: null, ...over });
const refusedWith = async (fn: () => Promise<unknown>, pattern: RegExp) => {
  try { await fn(); return "not refused"; } catch (e) { return pattern.test((e as Error).message) ? true : (e as Error).message; }
};
const future = (days = 3) => new Date(Date.now() + days * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 16);
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);

async function cleanup() {
  const people = (await db.select({ id: H.appUsers.id }).from(H.appUsers).where(like(H.appUsers.email, "zzr-%"))).map((u) => u.id);
  await pool.query("delete from rec_activity");
  await pool.query("delete from rec_offers");
  await pool.query("delete from rec_interviews");
  await pool.query("delete from rec_candidates");
  await pool.query("delete from rec_forms");
  await pool.query("delete from rec_jobs");
  await pool.query("delete from rec_dept_admins");
  // All of them, not only "ZZR %": the jobs, forms, candidates and settings above are cleared wholesale, and the
  // demo seed (db/demo-hr.ts, applied by the demo-mode test on a shared test database) leaves its "Production" department.
  await pool.query("delete from rec_departments");
  await pool.query("delete from rec_settings");
  if (people.length) {
    await pool.query("delete from hr_notifications where user_id = any($1::uuid[])", [people]);
    await db.delete(H.activityLog).where(inArray(H.activityLog.userId, people));
  }
  await db.delete(H.appUsers).where(like(H.appUsers.email, "zzr-%"));
  await db.delete(H.teamMembers).where(like(H.teamMembers.name, "ZZR %"));
  await db.delete(H.roles).where(like(H.roles.name, "ZZR %"));
}

describe.skipIf(skip)("Recruitment: the ported App Hub rules, on the ERP's users and permissions", () => {
  beforeAll(async () => {
    delete process.env.SMTP_HOST;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    delete process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_zzrstore_0123456789abcdefghijklmnopqrstuv";
    process.env.APP_URL = "https://erp.example.test";
    M_ = {
      host: await import("@/lib/recruitment/host-adapter"),
      dal: await import("@/lib/recruitment/dal"),
      dep: await import("@/lib/recruitment/departments"),
      jobs: await import("@/lib/recruitment/jobs"),
      forms: await import("@/lib/recruitment/forms"),
      cand: await import("@/lib/recruitment/candidates"),
      iv: await import("@/lib/recruitment/interviews"),
      off: await import("@/lib/recruitment/offers"),
      open: await import("@/lib/recruitment/openings"),
      notices: await import("@/lib/recruitment/notices"),
      scope: await import("@/lib/recruitment/scope"),
      act: await import("@/lib/recruitment/actions/admin"),
      pub: await import("@/lib/recruitment/actions/apply"),
      activity: await import("@/lib/recruitment/activity"),
      dash: await import("@/lib/recruitment/dashboard"),
    };
    await cleanup();
    const [s] = await pool.query("select count(*)::int as n from settings").then((r) => r.rows);
    F.hadSettings = s.n > 0;
    if (!F.hadSettings) {
      await pool.query(`insert into settings (id, org_name, org_address, org_gstin, org_phone, org_email, default_terms) values (1, 'ZZR Example Works', '1 High Street' || chr(10) || 'Pune', '', '020 0000 0000', 'hr@example.test', '-')`);
    }
  }, 120_000);

  afterAll(async () => {
    try {
      await cleanup();
      if (!F.hadSettings) await pool.query("delete from settings where org_name = 'ZZR Example Works'");
    } finally {
      await pool.end();
    }
  }, 60_000);

  it("the SQL files run again without error and change nothing (additive, repeatable); the install does not seed departments", async () => {
    const count = async () => Number((await pool.query("select (select count(*) from rec_departments) + (select count(*) from rec_jobs) + (select count(*) from rec_settings) as n")).rows[0].n);
    const before = await count();
    await runSqlFile("0001_recruitment.sql");
    await runSqlFile("0001_recruitment.sql");
    check("0001 twice more: no error, no extra rows", (await count()) === before, { before, after: await count() });
    check("no department is seeded (the App Hub's five MCCIA departments are not part of the ERP install)", before === 0, before);
    await pool.query("insert into roles (name) values ('ZZR Admin-like')");
    const hadAdmin = (await pool.query("select count(*)::int as n from roles where name = 'Admin'")).rows[0].n;
    if (hadAdmin) {
      const grants = async () => Number((await pool.query("select count(*) as n from role_permissions where permission in ('recruitment.use','recruitment.admin')")).rows[0].n);
      await runSqlFile("0002_recruitment_permissions.sql");
      const g1 = await grants();
      await runSqlFile("0002_recruitment_permissions.sql");
      check("0002 twice: the same grants after the second run, and only the Admin role got them", (await grants()) === g1 && (await pool.query("select count(*)::int as n from role_permissions rp join roles r on r.id = rp.role_id where rp.permission like 'recruitment.%' and r.name <> 'Admin'")).rows[0].n === 0, g1);
    }
    await pool.query("delete from roles where name = 'ZZR Admin-like'");
    const cols = (await pool.query("select column_name from information_schema.columns where table_name = 'hr_notifications' order by ordinal_position")).rows.map((r) => r.column_name).join();
    check("hr_notifications is the shared table with Attendance's columns", cols === "id,user_id,kind,title,body,link,dedupe_key,read_at,created_at", cols);
  });

  it("the people and the departments", async () => {
    const mkRole = async (name: string, permissions: string[]) => {
      const [r] = await db.insert(H.roles).values({ name: `ZZR ${name}` }).returning();
      if (permissions.length) await db.insert(H.rolePermissions).values(permissions.map((permission) => ({ roleId: r.id, permission })));
      return { id: r.id, permissions };
    };
    const hrRole = await mkRole("HR", ["recruitment.admin"]);
    const useRole = await mkRole("Manager", ["recruitment.use"]);
    const adminRole = await mkRole("ERP Admin", ["users.manage"]);
    const otherRole = await mkRole("Other", ["crm.view"]);
    const mk = async (name: string, role: { id: number; permissions: string[] } | null, opts: { canSignIn?: boolean; deactivated?: boolean } = {}): Promise<Person> => {
      const [tm] = await db.insert(H.teamMembers).values({ name: `ZZR ${name}` }).returning();
      const [u] = await db.insert(H.appUsers).values({ teamMemberId: tm.id, fullName: name, email: `zzr-${name.toLowerCase()}-${randomUUID().slice(0, 6)}@example.com`, canSignIn: opts.canSignIn ?? true, deactivatedAt: opts.deactivated ? new Date() : null }).returning();
      if (role) await db.insert(H.userRoles).values({ userId: u.id, roleId: role.id });
      PERMS.set(u.id, role?.permissions ?? []);
      return u;
    };
    F.hr = await mk("Hema", hrRole);
    F.erpAdmin = await mk("Ada", adminRole);
    F.dana = await mk("Dana", useRole);
    F.evan = await mk("Evan", useRole);
    F.nora = await mk("Nora", useRole);
    F.ivan = await mk("Ivan", otherRole);
    F.outsider = await mk("Omar", otherRole);
    F.gone = await mk("Gita", useRole, { deactivated: true });

    as(F.hr);
    const { dep, act } = M_;
    const a = await act.saveDepartmentAction(null, { name: "ZZR Operations", description: "Plant", headUserId: F.dana.id });
    const b = await act.saveDepartmentAction(null, { name: "ZZR Events" });
    const off = await act.saveDepartmentAction(null, { name: "ZZR Closed unit" });
    check("HR creates departments (no seed: they have to be made)", a.ok && b.ok && off.ok, [a, b, off]);
    if (!a.ok || !b.ok || !off.ok) throw new Error("departments");
    F.deptA = a.data.id; F.deptB = b.data.id; F.deptOff = off.data.id;
    check("a department with the same name (any capitals) is refused", !(await act.saveDepartmentAction(null, { name: "zzr operations" })).ok);
    check("deactivating a department", (await act.setDepartmentActiveAction(F.deptOff, false)).ok);
    const listed = await dep.listDepartments({ activeOnly: true });
    check("the active list leaves out the deactivated department; the head's name is shown", !listed.some((d) => d.id === F.deptOff) && listed.find((d) => d.id === F.deptA)?.headName === "Dana", listed);

    // department managers: only someone whose role opens Recruitment may be made one
    const refused = await act.addRecruiterAction(F.ivan.id, F.deptA);
    check("a manager must be able to open Recruitment: a person whose role lacks 'Use Recruitment' is refused with what to do", !refused.ok && /Settings > Roles/.test(refused.error), refused);
    check("an unknown person is refused", !(await act.addRecruiterAction(randomUUID(), F.deptA)).ok);
    check("a deactivated person is refused", !(await act.addRecruiterAction(F.gone.id, F.deptA)).ok);
    check("Dana manages Operations", (await act.addRecruiterAction(F.dana.id, F.deptA)).ok);
    check("Evan manages Events", (await act.addRecruiterAction(F.evan.id, F.deptB)).ok);
    check("adding the same manager again changes nothing", (await act.addRecruiterAction(F.dana.id, F.deptA)).ok && (await dep.listRecruiters()).filter((r) => r.userId === F.dana.id).length === 1);
    const rec = await dep.listRecruiters();
    check("the managers list carries name, email and department", rec.some((r) => r.userId === F.dana.id && r.departmentName === "ZZR Operations" && r.name === "Dana" && r.email.startsWith("zzr-dana")), rec);
  });

  it("who may open Recruitment, and which departments they see", async () => {
    const { dal, host } = M_;
    const dept = async (p: Person | null) => { as(p); return (await dal.assertRecruiter()).departmentIds.slice().sort(); };
    const both = [F.deptA, F.deptB].sort();
    check("HR (recruitment.admin): every active department, global", JSON.stringify(await dept(F.hr)) === JSON.stringify(both));
    check("the ERP Admin (users.manage): the same, and Settings", JSON.stringify(await dept(F.erpAdmin)) === JSON.stringify(both) && (await dal.assertGlobal()).global);
    check("a department manager sees only their own department", JSON.stringify(await dept(F.dana)) === JSON.stringify([F.deptA]) && JSON.stringify(await dept(F.evan)) === JSON.stringify([F.deptB]));
    as(F.dana);
    check("a manager is not global: Settings is refused", (await refusedWith(() => dal.assertGlobal(), /permission/)) === true);
    as(F.nora);
    const noDept = await refusedWith(() => dal.assertRecruiter(), /HR and department managers only/);
    check("'Use Recruitment' without a department: refused (403, with the reason), as the App Hub showed such a person nothing", noDept === true, noDept);
    as(F.ivan);
    check("a role without Recruitment: refused", (await refusedWith(() => dal.assertRecruiter(), /permission/)) === true);
    as(null);
    let status = 0;
    try { await dal.assertRecruiter(); } catch (e) { status = (e as { status: number }).status; }
    check("signed out: 401", status === 401, status);
    as(F.hr);
    try { await dal.assertRecruiter(); status = 200; } catch (e) { status = (e as { status: number }).status; }
    check("HR: allowed", status === 200);
    // checkDepartment
    as(F.dana);
    const u = await dal.assertRecruiter();
    check("a manager may act on their department and not on another", (await refusedWith(async () => dal.checkDepartment(u, F.deptA), /./)) === "not refused" && (await refusedWith(async () => dal.checkDepartment(u, F.deptB), /not one of your departments/)) === true);
    // the people who hear of hiring
    // only this test's own people: on a shared test database the demo users (demo-mode test) also hold "recruitment.admin"
    const rf = (await host.recruitersFor(F.deptA)).filter((p) => p.email.startsWith("zzr-")).map((p) => p.id).sort();
    check("a department's recruiters are its managers and HR (not other departments' managers)", JSON.stringify(rf) === JSON.stringify([F.dana.id, F.hr.id].sort()), rf);
    check("HR is the holders of recruitment.admin", JSON.stringify((await host.hrAdmins()).map((p) => p.id).filter((i) => [F.hr.id, F.erpAdmin.id].includes(i))) === JSON.stringify([F.hr.id]));
    check("who can open Recruitment: use, admin or the ERP Admin; not a plain role", (await host.canOpenRecruitment(F.dana.id)) && (await host.canOpenRecruitment(F.hr.id)) && (await host.canOpenRecruitment(F.erpAdmin.id)) && !(await host.canOpenRecruitment(F.ivan.id)));
    const found = (await host.searchPeople("zzr-")).map((p) => p.id);
    check("the interviewer picker finds any active ERP user (as the App Hub's did), not a deactivated one", found.includes(F.ivan.id) && found.includes(F.outsider.id) && !found.includes(F.gone.id), found);
  });

  it("jobs and application forms, scoped to the recruiter's departments", async () => {
    const { act, jobs, forms, scope, dal } = M_;
    as(F.hr);
    const mkJob = async (title: string, departmentId: string, status: string, extra: Record<string, unknown> = {}) => {
      const r = await act.saveJobAction(null, { title, departmentId, jobType: "full_time", vacancies: 1, interviewRounds: 2, roundNames: ["HR Round", "Tech Round"], description: `About ${title}`, requirements: `Needs for ${title}`, status, ...extra });
      if (!r.ok) throw new Error(`${title}: ${r.error}`);
      return r.data.id;
    };
    F.jobA = await mkJob("ZZR Production Engineer", F.deptA, "open");
    F.jobB = await mkJob("ZZR Event Executive", F.deptB, "open", { jobType: "contract" });
    F.jobDraft = await mkJob("ZZR Draft Job", F.deptA, "draft");
    F.jobHold = await mkJob("ZZR Held Job", F.deptA, "on_hold");
    F.jobClosed = await mkJob("ZZR Closed Job", F.deptA, "closed");
    F.jobNoForm = await mkJob("ZZR Open Without Form", F.deptA, "open");
    F.jobOffDept = await mkJob("ZZR In Closed Unit", F.deptOff, "open");
    check("a new job's round names are kept (as many as the rounds)", (await jobs.getJob(F.jobA))?.roundNames.join() === "HR Round,Tech Round");
    const form = async (name: string, jobId: string | null, extra: Record<string, unknown> = {}) => {
      const r = await act.saveFormAction(null, { name, jobId, fields: [], isActive: true, ...extra });
      if (!r.ok) throw new Error(`${name}: ${r.error}`);
      return (await forms.getForm(r.data.id))!;
    };
    const fa = await form("ZZR Form A", F.jobA, { fields: [{ id: "q_why", type: "long_text", label: "Why us?", required: true }, { id: "q_cert", type: "file", label: "Certificate", required: false }, { id: "q_shift", type: "dropdown", label: "Shift", required: true, options: ["Day", "Night"] }] });
    const fb = await form("ZZR Form B", F.jobB);
    const fg = await form("ZZR General form", null);
    const fo = await form("ZZR Form closed dept", F.jobOffDept);
    await form("ZZR Form draft", F.jobDraft);
    await form("ZZR Form hold", F.jobHold);
    await form("ZZR Form closed", F.jobClosed);
    F.formA = fa.id; F.tokenA = fa.publicToken; F.formB = fb.id; F.tokenB = fb.publicToken; F.formGeneral = fg.id; F.tokenGeneral = fg.publicToken; F.formOff = fo.id;
    check("a form's public token is 24 URL-safe characters", /^[A-Za-z0-9_-]{24}$/.test(F.tokenA) && F.tokenA !== F.tokenB, F.tokenA);

    // scoping
    const titles = async (p: Person) => { as(p); const u = await dal.assertRecruiter(); return (await jobs.listJobs({ scope: scope.jobsScope(u) })).map((j) => j.title).filter((t) => t.startsWith("ZZR")).sort(); };
    const all = (await titles(F.hr));
    check("HR sees every job, in every department", all.length === 7, all);
    const danaJobs = await titles(F.dana);
    check("Dana (Operations) sees Operations' jobs and not Events'", danaJobs.includes("ZZR Production Engineer") && !danaJobs.includes("ZZR Event Executive"), danaJobs);
    const evanJobs = await titles(F.evan);
    check("Evan (Events) sees only Events' job", JSON.stringify(evanJobs) === JSON.stringify(["ZZR Event Executive"]), evanJobs);
    // a manager cannot touch another department's job or save a job into one
    as(F.evan);
    const cross = await act.saveJobAction(F.jobA, { title: "Hijack", departmentId: F.deptA, jobType: "full_time", vacancies: 1, interviewRounds: 1, roundNames: [], status: "open" });
    check("a manager cannot change, or create a job in, another department", !cross.ok && /not one of your departments/.test(cross.error) && !(await act.saveJobAction(null, { title: "x", departmentId: F.deptA, jobType: "full_time", vacancies: 1, interviewRounds: 1, roundNames: [], status: "open" })).ok, cross);
    check("nor change its status or delete it", !(await act.setJobStatusAction(F.jobA, "closed")).ok && !(await act.deleteJobAction(F.jobA)).ok);
    check("nor switch off, change or delete another department's form (it stays active)", !(await act.setFormActiveAction(F.formA, false)).ok && !(await act.deleteFormAction(F.formA)).ok && !(await act.saveFormAction(F.formA, { name: "x", jobId: F.jobA, fields: [], isActive: true })).ok && (await forms.getForm(F.formA))?.isActive === true);
    check("a form linked to no job belongs to no department, so any recruiter may switch it (the hub's rule)", (await act.setFormActiveAction(F.formGeneral, false)).ok && (await act.setFormActiveAction(F.formGeneral, true)).ok);
    const evanForms = (await forms.listForms(scope.jobsScope(await dal.assertRecruiter()))).map((f) => f.name).filter((n) => n.startsWith("ZZR"));
    check("the forms list shows a manager their department's forms and the shared (no job) ones", evanForms.includes("ZZR Form B") && evanForms.includes("ZZR General form") && !evanForms.includes("ZZR Form A"), evanForms);
    // statuses
    as(F.hr);
    check("a job's status can be changed, and an unknown status is refused", (await act.setJobStatusAction(F.jobA, "on_hold")).ok && (await act.setJobStatusAction(F.jobA, "open")).ok && !(await act.setJobStatusAction(F.jobA, "published")).ok);
    check("the 'Applicants' count is on the job row (0 so far) with its form's token", (await jobs.getJob(F.jobA))?.applicants === 0 && (await jobs.getJob(F.jobA))?.formToken === F.tokenA);
    // tokens
    check("formByToken: a real token finds its form", (await forms.formByToken(F.tokenA))?.id === F.formA);
    check("formByToken: too short, wrong characters, an unknown token and an empty string find nothing", (await forms.formByToken("short")) === null && (await forms.formByToken("x".repeat(24))) === null && (await forms.formByToken("")) === null && (await forms.formByToken(`${F.tokenA}'--`)) === null && (await forms.formByToken("a".repeat(65))) === null);
    check("a form linked to no job lists the open jobs (open, in an active department)", (await forms.openJobsForForm()).map((j) => j.title).filter((t) => t.startsWith("ZZR")).sort().join() === "ZZR Event Executive,ZZR Open Without Form,ZZR Production Engineer");
  });

  it("applying: the resume's rules, the answers, a duplicate, a closed job, the same id twice", async () => {
    const { cand, pub, forms } = M_;
    as(null); // the public form needs no sign-in
    const up = await pub.startPublicUpload(F.tokenA, "My CV.pdf", 1000);
    check("a resume upload gets a new id and a place under <env>/recruitment/resumes/<id>/", up.ok && /^local\/recruitment\/resumes\/[0-9a-f-]{36}\/resume\.pdf$/.test(up.data.key) && up.data.key.includes(up.data.uploadId) && up.data.contentType === "application/pdf", up);
    check("only PDF or Word, under 10 MB, and not empty", !(await pub.startPublicUpload(F.tokenA, "cv.png", 100)).ok && !(await pub.startPublicUpload(F.tokenA, "cv.exe", 100)).ok && !(await pub.startPublicUpload(F.tokenA, "cv.pdf", 10 * 1024 * 1024 + 1)).ok && !(await pub.startPublicUpload(F.tokenA, "cv.pdf", 0)).ok && (await pub.startPublicUpload(F.tokenA, "cv.docx", 10 * 1024 * 1024)).ok);
    check("a bad, unknown or closed form's token gets no upload", !(await pub.startPublicUpload("nope", "cv.pdf", 100)).ok && !(await pub.startPublicUpload("z".repeat(24), "cv.pdf", 100)).ok);
    if (!up.ok) throw new Error("upload");

    // without the file in storage, nothing is saved
    const input = applyInput({ uploadId: up.data.uploadId, answers: { q_why: "Because", q_shift: "Day" } });
    const before = Number((await pool.query("select count(*)::int as n from rec_candidates")).rows[0].n);
    const noFile = await pub.submitPublicApplication(F.tokenA, input);
    check("a resume that never arrived in storage: the application is refused and nothing is saved", !noFile.ok && /did not finish uploading/.test(noFile.error) && Number((await pool.query("select count(*)::int as n from rec_candidates")).rows[0].n) === before, noFile);
    putResume(up.data.uploadId);
    // the form's own questions
    const noAns = await pub.submitPublicApplication(F.tokenA, { ...input, answers: { q_shift: "Day" } });
    check("a required question left blank is refused by name", !noAns.ok && /Answer "Why us\?"/.test(noAns.error), noAns);
    const badOpt = await pub.submitPublicApplication(F.tokenA, { ...input, answers: { q_why: "x", q_shift: "Evening" } });
    check("a dropdown answer must be one of its options", !badOpt.ok && /Choose one of the options/.test(badOpt.error), badOpt);
    const badInput = await pub.submitPublicApplication(F.tokenA, { ...input, email: "nope" });
    check("a bad email is refused with the form's message", !badInput.ok && /valid email/.test(badInput.error), badInput);
    const ok = await pub.submitPublicApplication(F.tokenA, input);
    check("a good application is saved under the id the upload gave", ok.ok && ok.data.id === up.data.uploadId, ok);
    if (!ok.ok) throw new Error("apply");
    F.candA1 = ok.data.id;
    check("the AI screening and the staff email are queued to run after the answer, not before", afterQueue.length === 1, afterQueue.length);
    afterQueue.length = 0;
    const c = (await cand.getCandidate(F.candA1))!;
    check("the candidate has the job, its department, status new, the resume's key and the answers", c.jobId === F.jobA && c.departmentId === F.deptA && c.status === "new" && c.resumeUrl === up.data.key && c.responses.q_why?.value === "Because" && c.responses.q_shift?.value === "Day", c);
    check("the same id sent again is refused (a double click cannot apply twice)", !(await pub.submitPublicApplication(F.tokenA, input)).ok);
    const dupId = randomUUID(); putResume(dupId);
    const dup = await pub.submitPublicApplication(F.tokenA, { ...input, uploadId: dupId });
    check("the same email for the same job again is refused (unless the first was rejected)", !dup.ok && /already applied/.test(dup.error), dup);
    // a different person, second candidate in A
    const id2 = randomUUID(); putResume(id2, "docx");
    const second = await pub.submitPublicApplication(F.tokenA, applyInput({ uploadId: id2, resumeName: "cv.docx", name: "ZZR Second", answers: { q_why: "y", q_shift: "Night" } }));
    check("a second applicant (a Word resume) is saved", second.ok, second);
    if (second.ok) F.candA2 = second.data.id;
    // a file question must point into this applicant's own folder
    const id3 = randomUUID(); putResume(id3);
    const foreign = await pub.submitPublicApplication(F.tokenA, applyInput({ uploadId: id3, name: "ZZR Foreign", answers: { q_why: "y", q_shift: "Day", q_cert: `local/recruitment/resumes/${F.candA1}/q_cert.pdf|cert.pdf` } }));
    check("a file answer that points into someone else's folder is refused", !foreign.ok && /did not finish uploading/.test(foreign.error), foreign);
    const own = await pub.startPublicExtraUpload(F.tokenA, id3, "q_cert", "cert.pdf", 100);
    check("a form's file question gets a place next to the resume; any other question does not", own.ok && own.data.key === `local/recruitment/resumes/${id3}/q_cert.pdf` && !(await pub.startPublicExtraUpload(F.tokenA, id3, "q_why", "cert.pdf", 100)).ok && !(await pub.startPublicExtraUpload(F.tokenA, id3, "q_cert", "cert.exe", 100)).ok && !(await pub.startPublicExtraUpload(F.tokenA, "not-an-id", "q_cert", "c.pdf", 100)).ok, own);
    // a job that is no longer open takes no application
    as(F.hr);
    await M_.act.setJobStatusAction(F.jobB, "closed");
    as(null);
    const idB = randomUUID(); putResume(idB);
    const closed = await pub.submitPublicApplication(F.tokenB, applyInput({ uploadId: idB }));
    check("a form whose job is closed takes no application", !closed.ok && /no longer taking applications/.test(closed.error), closed);
    as(F.hr);
    await M_.act.setJobStatusAction(F.jobB, "open");
    as(null);
    const okB = await pub.submitPublicApplication(F.tokenB, applyInput({ uploadId: idB, name: "ZZR Event Applicant" }));
    check("reopened: it takes applications again", okB.ok, okB);
    if (okB.ok) F.candB1 = okB.data.id;
    // a form not linked to a job: the applicant picks one
    const idG = randomUUID(); putResume(idG);
    const noPick = await pub.submitPublicApplication(F.tokenGeneral, applyInput({ uploadId: idG }));
    check("a form linked to no job asks which job", !noPick.ok && /Choose the job/.test(noPick.error), noPick);
    const idH = randomUUID(); putResume(idH);
    const pickClosed = await pub.submitPublicApplication(F.tokenGeneral, applyInput({ uploadId: idH, jobId: F.jobClosed }));
    check("…and the picked job must be open", !pickClosed.ok, pickClosed);
    const pickOk = await pub.submitPublicApplication(F.tokenGeneral, applyInput({ uploadId: idH, jobId: F.jobNoForm, name: "ZZR General Pick" }));
    check("…an open one is taken", pickOk.ok, pickOk);
    // the form switched off takes nothing
    as(F.hr);
    await M_.act.setFormActiveAction(F.formA, false);
    as(null);
    check("a form that is switched off takes no upload and no application", !(await pub.startPublicUpload(F.tokenA, "cv.pdf", 100)).ok && !(await pub.submitPublicApplication(F.tokenA, applyInput({ uploadId: randomUUID() }))).ok);
    as(F.hr);
    await M_.act.setFormActiveAction(F.formA, true);
    // counts
    const sub = (await forms.getForm(F.formA))!.submissions;
    check("the form counts its submissions", sub === 2, sub);
    check("a form with submissions is switched off instead of deleted; one without is deleted", (await M_.act.deleteFormAction(F.formA)).ok && (await forms.getForm(F.formA))?.isActive === false);
    await M_.act.setFormActiveAction(F.formA, true);
    // new-application notices went to the department's managers and HR, and not to another department's manager
    const noticesFor = async (p: Person) => (await pool.query("select title, link from hr_notifications where user_id = $1 and kind = 'recruitment' order by created_at", [p.id])).rows;
    check("a new application told the department's manager and HR (the bell), and not another department's manager", (await noticesFor(F.dana)).length >= 2 && (await noticesFor(F.hr)).length >= 2, { dana: (await noticesFor(F.dana)).length });
    check("…Evan, who manages Events only, was told of the Events application and not of Operations'", (await noticesFor(F.evan)).length >= 1 && !(await noticesFor(F.evan)).some((n) => /ZZR Production Engineer/.test(n.title)), await noticesFor(F.evan));
  });

  it("candidates: lists, scope, stages, notes, the timeline, the CSV and the resume files", async () => {
    const { cand, dal, act, scope, activity } = M_;
    as(F.dana);
    const u = await dal.assertRecruiter();
    const mine = (await cand.listCandidates({ scope: scope.candidatesScope(u) })).filter((c) => c.name.startsWith("ZZR"));
    check("a manager's candidate list holds their department's applicants only", mine.every((c) => c.departmentId === F.deptA) && mine.length === 3, mine.map((c) => c.name));
    check("search by name, by email and by the REC- reference", (await cand.listCandidates({ scope: scope.candidatesScope(u), q: "Second" })).length === 1 && (await cand.listCandidates({ scope: scope.candidatesScope(u), q: `REC-${F.candA1.slice(0, 8).toUpperCase()}` })).some((c) => c.id === F.candA1));
    check("filter by status and by score", (await cand.listCandidates({ scope: scope.candidatesScope(u), status: "new" })).length >= 3 && (await cand.listCandidates({ scope: scope.candidatesScope(u), score: "none" })).length >= 3 && (await cand.listCandidates({ scope: scope.candidatesScope(u), score: "high" })).length === 0);
    // another department's candidate cannot be moved, noted or read by Dana
    const moveB = await act.setStageAction([F.candB1], "shortlisted");
    check("moving another department's candidate changes nothing (0 moved)", moveB.ok && moveB.data.moved === 0 && (await cand.getCandidate(F.candB1))?.status === "new", moveB);
    check("a note on another department's candidate is refused", !(await act.addNoteAction(F.candB1, "hi")).ok);
    const moveA = await act.setStageAction([F.candA1, F.candA2], "shortlisted");
    check("moving two of their own candidates to Shortlisted", moveA.ok && moveA.data.moved === 2, moveA);
    check("moving to the stage they are already in moves nobody", (await act.setStageAction([F.candA1], "shortlisted")).ok && (await act.setStageAction([F.candA1], "shortlisted")).ok && ((await act.setStageAction([F.candA1], "shortlisted")) as { data: { moved: number } }).data.moved === 0);
    check("an unknown stage is refused", !(await act.setStageAction([F.candA1], "onboarding")).ok);
    check("a note is added", (await act.addNoteAction(F.candA1, "Spoke on the phone")).ok && !(await act.addNoteAction(F.candA1, "  ")).ok);
    const tl = await activity.candidateTimeline(F.candA1);
    check("the timeline holds applied, moved and the note, newest first", tl.some((t) => t.kind === "applied") && tl.some((t) => t.kind === "status" && /Moved from New to Shortlisted/.test(t.message)) && tl.some((t) => t.kind === "note" && t.message === "Spoke on the phone") && tl[0].createdAt >= tl[tl.length - 1].createdAt, tl.map((t) => t.message));
    // the ERP Activity log got lines for what the staff did
    const log = (await db.select().from(H.activityLog).where(eq(H.activityLog.userId, F.dana.id))).filter((l) => l.area === "Recruitment");
    check("the ERP Activity log has Recruitment lines for what the manager did (stage move, note), under their name", log.some((l) => /Moved 2 candidates to Shortlisted/.test(l.summary)) && log.some((l) => /note/i.test(l.summary)), log.map((l) => l.summary));
    check("the CSV export holds the candidates in scope with their labels", (() => { const csv = cand.candidatesCsv(mine); return csv.startsWith("Name,Email,Phone") && csv.includes("ZZR Second") && !csv.includes("ZZR Event Applicant"); })());
    // the other manager cannot see Operations' candidates by id
    as(F.evan);
    const e = await dal.assertRecruiter();
    check("Evan's list has no Operations candidate", (await cand.listCandidates({ scope: scope.candidatesScope(e) })).filter((c) => c.name.startsWith("ZZR")).every((c) => c.departmentId === F.deptB));
    // the candidate's resume: only through the route, after the check
    const route = await import("@/app/api/recruitment/resume/[id]/route");
    const get = (id: string, q = "") => route.GET(new NextRequest(`http://localhost/api/recruitment/resume/${id}${q}`), { params: Promise.resolve({ id }) });
    check("a manager of another department cannot download the resume (403)", (await get(F.candA1)).status === 403);
    as(F.dana);
    const r = await get(F.candA1, "?view=1");
    check("the right manager gets the file itself (streamed, inline with ?view=1), never a storage address", r.status === 200 && r.headers.get("content-disposition")!.startsWith("inline") && r.headers.get("content-type") === "application/pdf" && !r.headers.get("location") && new Uint8Array(await r.arrayBuffer()).length === PDF.length);
    check("without ?view=1 it downloads", (await get(F.candA1)).headers.get("content-disposition")!.startsWith("attachment"));
    check("not an id: 404; an unknown id: 404; a question that has no file: 404", (await get("nope")).status === 404 && (await get(randomUUID())).status === 404 && (await get(F.candA1, "?field=q_why")).status === 404);
    as(null);
    check("signed out: 401", (await get(F.candA1)).status === 401);
    // the export route
    const exp = await import("@/app/api/recruitment/candidates/export/route");
    as(F.dana);
    const csvRes = await exp.GET(new NextRequest("http://localhost/api/recruitment/candidates/export?status=shortlisted"));
    const text = await csvRes.text();
    check("the export route answers the CSV for the manager's departments with the same filters", csvRes.status === 200 && csvRes.headers.get("content-type")!.startsWith("text/csv") && text.includes("ZZR Second") && !text.includes("ZZR Event Applicant"), text.slice(0, 200));
    as(F.ivan);
    check("…and refuses someone without Recruitment", (await exp.GET(new NextRequest("http://localhost/api/recruitment/candidates/export"))).status === 403);
  });

  it("interviews: scheduling, the calendar token, feedback, cancelling", async () => {
    const { act, iv } = M_;
    as(F.dana);
    const input = (over: Record<string, unknown> = {}) => ({ candidateId: F.candA1, roundNumber: 1, roundName: "HR Round", scheduledAt: future(3), durationMinutes: 60, interviewerId: F.ivan.id, meetingType: "in_person", location: "Head office", meetingLink: "", notes: "", ...over });
    check("a past date is refused", !(await act.scheduleInterviewAction(input({ scheduledAt: "2020-01-01T10:00" }))).ok);
    check("an interviewer who is not an active ERP user is refused", !(await act.scheduleInterviewAction(input({ interviewerId: randomUUID() }))).ok && !(await act.scheduleInterviewAction(input({ interviewerId: F.gone.id }))).ok);
    check("another department's candidate cannot be scheduled", !(await act.scheduleInterviewAction(input({ candidateId: F.candB1 }))).ok);
    const gm = await act.scheduleInterviewAction(input({ meetingType: "google_meet", location: "" }));
    check("a Google Meet interview without Google Calendar connected is refused, saying what to set", !gm.ok && /GOOGLE_OAUTH_CLIENT_ID/.test(gm.error) && /RECRUITMENT-INTEGRATION/.test(gm.error), gm);
    const r = await act.scheduleInterviewAction(input());
    check("an interview is scheduled with a person who has no Recruitment access (any active user may interview)", r.ok, r);
    if (!r.ok) throw new Error("interview");
    F.ivA = r.data.id;
    const row = (await iv.getInterview(F.ivA))!;
    F.ivToken = row.calendarToken!;
    check("the candidate moved to Interview; the interview has a calendar token", /^[A-Za-z0-9_-]{16,64}$/.test(F.ivToken) && (await M_.cand.getCandidate(F.candA1))?.status === "interview", F.ivToken);
    const bell = (await pool.query("select title, link from hr_notifications where user_id = $1 and kind = 'recruitment'", [F.ivan.id])).rows;
    check("the interviewer got a notice with a link to their interview", bell.length >= 1, bell);
    // the calendar file: token only
    const route = await import("@/app/api/recruitment/interview/[token]/ics/route");
    const ics = (t: string) => route.GET(new Request(`http://localhost/api/recruitment/interview/${t}/ics`), { params: Promise.resolve({ token: t }) });
    as(null);
    const ok = await ics(F.ivToken);
    const body = await ok.text();
    check("the calendar file opens with the token alone, signed out", ok.status === 200 && ok.headers.get("content-type")!.startsWith("text/calendar") && body.includes("BEGIN:VEVENT") && body.includes("ZZR Applicant") && body.includes("METHOD:REQUEST"));
    check("a wrong, short, odd or empty token gets nothing (404)", (await ics("x".repeat(24))).status === 404 && (await ics("short")).status === 404 && (await ics("../etc/passwd")).status === 404 && (await ics(`${F.ivToken}%27`)).status === 404);
    check("the token reads only its own interview (another candidate's name is not in the file)", !body.includes("ZZR Second") && !body.includes("ZZR Event"));
    // feedback
    as(F.dana);
    check("feedback needs text and a rating", !(await act.feedbackAction(F.ivA, { feedback: "", rating: 3, outcome: "pass" })).ok && !(await act.feedbackAction(F.ivA, { feedback: "ok", rating: 9, outcome: "pass" })).ok);
    as(F.evan);
    check("another department's manager cannot give feedback or cancel", !(await act.feedbackAction(F.ivA, { feedback: "ok", rating: 3, outcome: "pass" })).ok && !(await act.cancelInterviewAction(F.ivA)).ok);
    as(F.dana);
    const fb = await act.feedbackAction(F.ivA, { feedback: "Strong", rating: 5, outcome: "pass" });
    check("feedback is saved; a pass in round 1 of 2 is not the last round", fb.ok && !fb.data.lastRoundPassed, fb);
    const second = await act.scheduleInterviewAction(input({ roundNumber: 2, roundName: "Tech Round", meetingType: "other", location: "", meetingLink: "https://meet.example.test/zzr" }));
    check("round 2 with a pasted link", second.ok, second);
    if (second.ok) {
      const f2 = await act.feedbackAction(second.data.id, { feedback: "Good", rating: 4, outcome: "pass" });
      check("a pass in the job's last round says so (the page then offers 'Make offer')", f2.ok && f2.data.lastRoundPassed, f2);
      const row2 = (await iv.getInterview(second.data.id))!;
      check("an 'other' interview shows its link as the join link", row2.joinLink === "https://meet.example.test/zzr", row2.joinLink);
    }
    // cancelling
    const third = await act.scheduleInterviewAction(input({ roundNumber: 3, roundName: "Director Round", scheduledAt: future(5) }));
    if (!third.ok) throw new Error("third");
    const tok3 = (await iv.getInterview(third.data.id))!.calendarToken!;
    check("an interview is cancelled; cancelling again changes nothing", (await act.cancelInterviewAction(third.data.id)).ok && (await act.cancelInterviewAction(third.data.id)).ok);
    as(null);
    const c = await (await ics(tok3)).text();
    check("a cancelled interview's file is the cancellation (METHOD:CANCEL, higher sequence)", c.includes("METHOD:CANCEL") && c.includes("STATUS:CANCELLED") && /SEQUENCE:1/.test(c), c.slice(0, 300));
    as(F.dana);
    check("feedback on a cancelled interview is refused", !(await act.feedbackAction(third.data.id, { feedback: "x", rating: 3, outcome: "pass" })).ok);
  });

  it("offers: draft, letter, send, the candidate's answer (once), expiry, withdraw, and the token", async () => {
    const { act, off, cand } = M_;
    as(F.dana);
    const o = (over: Record<string, unknown> = {}) => ({ candidateId: F.candA1, salary: 600000, joiningDate: day(30), expiresAt: day(7), candidateAddress: "12 Lane, Pune", notes: "", ...over });
    check("an offer's expiry cannot be in the past; the candidate must be in the manager's department", !(await act.createOfferAction(o({ expiresAt: day(-2) }))).ok && !(await act.createOfferAction(o({ candidateId: F.candB1 }))).ok);
    const made = await act.createOfferAction(o());
    check("a draft offer is created", made.ok, made);
    if (!made.ok) throw new Error("offer");
    const id = made.data.id;
    const draft = (await off.getOffer(id))!;
    check("it is a draft with a token and no letter yet", draft.status === "draft" && !draft.hasLetter && /^[A-Za-z0-9_-]{24}$/.test(draft.responseToken), draft);
    // the candidate's link must not work for a draft
    const letterRoute = await import("@/app/api/recruitment/offer/[token]/letter/route");
    const getLetter = (t: string) => letterRoute.GET(new Request(`http://localhost/api/recruitment/offer/${t}/letter`), { params: Promise.resolve({ token: t }) });
    as(null);
    check("signed out, a draft offer's letter is not available (404)", (await getLetter(draft.responseToken)).status === 404);
    as(F.dana);
    const gen = await act.generateLetterAction(id);
    check("the letter is generated into storage (a PDF)", gen.ok && (await off.getOffer(id))!.hasLetter && [...blob.files.keys()].some((k) => k.endsWith(`offers/${id}/offer-letter.pdf`)), gen);
    const staffLetter = await import("@/app/api/recruitment/offers/[id]/letter/route");
    const sl = await staffLetter.GET(new Request("http://localhost/x"), { params: Promise.resolve({ id }) });
    const slBytes = new Uint8Array(await sl.arrayBuffer());
    check("a manager of the department can read the letter (a real PDF)", sl.status === 200 && sl.headers.get("content-type") === "application/pdf" && String.fromCharCode(...slBytes.slice(0, 5)) === "%PDF-", sl.status);
    as(F.evan);
    check("another department's manager cannot (403)", (await staffLetter.GET(new Request("http://localhost/x"), { params: Promise.resolve({ id }) })).status === 403);
    as(F.dana);
    check("sending the offer: status sent, the candidate moves to Offer", (await act.sendOfferAction(id)).ok && (await off.getOffer(id))!.status === "sent" && (await cand.getCandidate(F.candA1))!.status === "offer");
    as(null);
    const pubLetter = await getLetter(draft.responseToken);
    check("signed out, the sent offer's letter opens with its token alone (inline PDF)", pubLetter.status === 200 && pubLetter.headers.get("content-disposition")!.startsWith("inline") && pubLetter.headers.get("x-robots-tag") === "noindex");
    check("a wrong, short or empty token gets nothing", (await getLetter("x".repeat(24))).status === 404 && (await getLetter("abc")).status === 404 && (await getLetter(draft.responseToken.slice(0, 20))).status === 404);
    check("offerByToken: unknown, malformed and SQL-looking tokens find nothing; the right one finds the offer", (await off.offerByToken("nope")) === null && (await off.offerByToken(`${draft.responseToken}' or '1'='1`)) === null && (await off.offerByToken(draft.responseToken))?.id === id);
    // one answer only
    const accepted = await M_.pub.answerOfferAction(draft.responseToken, true);
    check("the candidate accepts: the offer is accepted and the candidate is Hired (status only, no employee is created)", accepted.ok && (await off.getOffer(id))!.status === "accepted" && (await cand.getCandidate(F.candA1))!.status === "hired", accepted);
    const again = await M_.pub.answerOfferAction(draft.responseToken, false);
    check("a second answer is refused", !again.ok && /already answered/.test(again.error) && (await off.getOffer(id))!.status === "accepted", again);
    check("a bad token cannot answer", !(await M_.pub.answerOfferAction("zzz", true)).ok && !(await M_.pub.answerOfferAction("q".repeat(24), true)).ok);
    as(F.dana);
    check("an accepted offer cannot be withdrawn", !(await act.withdrawOfferAction(id)).ok);
    check("a hired candidate cannot be given another offer", !(await act.createOfferAction(o())).ok);
    // decline, expiry, withdraw with the second candidate
    const m2 = await act.createOfferAction(o({ candidateId: F.candA2 }));
    if (!m2.ok) throw new Error("m2");
    check("send, then the candidate declines: declined, the candidate is not hired", (await act.sendOfferAction(m2.data.id)).ok && (await M_.pub.answerOfferAction((await off.getOffer(m2.data.id))!.responseToken, false)).ok && (await off.getOffer(m2.data.id))!.status === "rejected" && (await cand.getCandidate(F.candA2))!.status === "offer");
    check("a declined offer can be withdrawn (removed)", (await act.withdrawOfferAction(m2.data.id)).ok && (await off.getOffer(m2.data.id)) === null);
    const m3 = await act.createOfferAction(o({ candidateId: F.candA2 }));
    if (!m3.ok) throw new Error("m3");
    await act.sendOfferAction(m3.data.id);
    const tok3 = (await off.getOffer(m3.data.id))!.responseToken;
    await pool.query("update rec_offers set expires_at = (now() at time zone 'Asia/Kolkata')::date - 1 where id = $1", [m3.data.id]);
    as(null);
    const late = await M_.pub.answerOfferAction(tok3, true);
    check("an offer past its expiry date cannot be accepted: it is marked expired, and the candidate is not hired", !late.ok && /expired/.test(late.error) && (await off.getOffer(m3.data.id))!.status === "expired" && (await cand.getCandidate(F.candA2))!.status === "offer", late);
    // the ERP's activity log
    const log = (await db.select().from(H.activityLog).where(eq(H.activityLog.userId, F.dana.id))).filter((l) => l.area === "Recruitment").map((l) => l.summary);
    check("the Activity log has the offer lines (drafted, letter, sent) and the interview lines", log.some((s) => /Drafted an offer/.test(s)) && log.some((s) => /Sent an offer/.test(s)) && log.some((s) => /Scheduled interview/.test(s)), log);
  });

  it("the public upload ticket: only for a valid open form, one file, in a new applicant's own folder", async () => {
    const route = await import("@/app/api/recruitment/upload/route");
    const ask = async (clientPayload: unknown, pathname: string) => {
      const res = await route.POST(new Request("http://localhost/api/recruitment/upload", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "blob.generate-client-token", payload: { pathname, clientPayload: typeof clientPayload === "string" ? clientPayload : JSON.stringify(clientPayload), multipart: false, callbackUrl: "https://erp.example.test/api/recruitment/upload" } }),
      }));
      return { status: res.status, json: (await res.json()) as { clientToken?: string; error?: string } };
    };
    as(null);
    const id = randomUUID();
    const good = await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${id}/resume.pdf`);
    check("a valid form token and the right path get a ticket, signed out", good.status === 200 && !!good.json.clientToken, good);
    check("…also for one of the form's own file questions", (await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${id}/q_cert.pdf`)).status === 200);
    check("a question that is not a file question gets none", (await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${id}/q_why.pdf`)).status === 400);
    check("no token, a wrong token, a token of another kind, or no payload: no ticket", (await ask({ uploadId: id }, `local/recruitment/resumes/${id}/resume.pdf`)).status === 400 && (await ask({ token: "x".repeat(24), uploadId: id }, `local/recruitment/resumes/${id}/resume.pdf`)).status === 400 && (await ask({ token: F.ivToken, uploadId: id }, `local/recruitment/resumes/${id}/resume.pdf`)).status === 400 && (await ask("not json", `local/recruitment/resumes/${id}/resume.pdf`)).status === 400);
    check("a path outside the applicant's folder, in another folder, with '..', a sub-folder or the wrong id: no ticket", (await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${randomUUID()}/resume.pdf`)).status === 400 && (await ask({ token: F.tokenA, uploadId: id }, `local/attendance/leave/${id}/resume.pdf`)).status === 400 && (await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${id}/../x/resume.pdf`)).status === 400 && (await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${id}/a/resume.pdf`)).status === 400 && (await ask({ token: F.tokenA, uploadId: id }, `live/recruitment/resumes/${id}/resume.pdf`)).status === 400);
    check("an extension that is not allowed: no ticket (a resume is PDF or Word; an image only for a file question)", (await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${id}/resume.png`)).status === 400 && (await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${id}/resume.exe`)).status === 400 && (await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${id}/q_cert.png`)).status === 200);
    check("an upload id that is not an id: no ticket", (await ask({ token: F.tokenA, uploadId: "../../x" }, "local/recruitment/resumes/../../x/resume.pdf")).status === 400);
    check("an id that already belongs to a candidate is closed (no adding to or replacing an application's files)", (await ask({ token: F.tokenA, uploadId: F.candA1 }, `local/recruitment/resumes/${F.candA1}/resume.pdf`)).status === 400);
    as(F.hr);
    await M_.act.setFormActiveAction(F.formA, false);
    as(null);
    check("a form switched off: no ticket", (await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${id}/resume.pdf`)).status === 400);
    as(F.hr);
    await M_.act.setFormActiveAction(F.formA, true);
    as(null);
    const wrongType = await route.POST(new Request("http://localhost/api/recruitment/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "blob.upload-completed", payload: {} }) }));
    check("only ticket requests are answered (never a 'completed' callback)", wrongType.status === 400);
    const saved = process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const none = await ask({ token: F.tokenA, uploadId: id }, `local/recruitment/resumes/${id}/resume.pdf`);
    process.env.BLOB_READ_WRITE_TOKEN = saved;
    check("without BLOB_READ_WRITE_TOKEN it says so (503) with the ERP's usual message", none.status === 503 && /BLOB_READ_WRITE_TOKEN/.test(none.json.error ?? ""), none);
  });

  it("notices: only a person's own, marked read by them", async () => {
    const { notices, act, host } = M_;
    const hr = await notices.listNotices(F.hr.id);
    check("HR has notices (new applications, an accepted offer ...)", hr.length >= 3 && hr.every((n) => typeof n.title === "string"), hr.length);
    const unread = await host.unreadNotices(F.hr.id);
    check("the bell counts the unread", unread === hr.filter((n) => !n.read).length && unread > 0, { unread });
    as(F.dana);
    const hrOne = hr.find((n) => !n.read)!;
    await act.markNoticesReadAction(hrOne.id);
    check("one person cannot mark another's notice as read", (await notices.listNotices(F.hr.id)).find((n) => n.id === hrOne.id)!.read === false);
    as(F.hr);
    await act.markNoticesReadAction(hrOne.id);
    check("a person marks their own", (await notices.listNotices(F.hr.id)).find((n) => n.id === hrOne.id)!.read === true);
    check("an id that is not one changes nothing, and 'all' clears the count", (await act.markNoticesReadAction("not-an-id")).ok && (await act.markNoticesReadAction()).ok && (await host.unreadNotices(F.hr.id)) === 0);
    // the dedupe: the same event is one notice
    await host.notify([{ userId: F.hr.id, title: "Same", key: "zzr-same" }, { userId: F.hr.id, title: "Same", key: "zzr-same" }]);
    await host.notify([{ userId: F.hr.id, title: "Same again", key: "zzr-same" }]);
    check("the same event (same key) is one notice, however many times it is sent", (await pool.query("select count(*)::int as n from hr_notifications where user_id = $1 and dedupe_key = 'rec:zzr-same'", [F.hr.id])).rows[0].n === 1);
    check("Recruitment's notices are kind 'recruitment' and their keys are prefixed rec:", (await pool.query("select count(*)::int as n from hr_notifications where user_id = $1 and (kind <> 'recruitment' or dedupe_key not like 'rec:%')", [F.hr.id])).rows[0].n === 0);
  });

  it("settings (HR only), department deletion, the dashboard", async () => {
    const { act, dash, dal, scope, dep } = M_;
    as(F.dana);
    check("a manager cannot save settings, create departments or add managers", !(await act.saveRoundNamesAction(["A"])).ok && !(await act.saveDepartmentAction(null, { name: "ZZR Nope" })).ok && !(await act.addRecruiterAction(F.evan.id, F.deptA)).ok && !(await act.saveEmailTemplatesAction({})).ok);
    as(F.hr);
    check("HR saves the round names", (await act.saveRoundNamesAction(["Screening", "Panel"])).ok && (await (await import("@/lib/recruitment/settings")).getRoundNames()).join() === "Screening,Panel");
    const settings = await import("@/lib/recruitment/settings");
    const current0 = await settings.getEmailTemplates();
    check("HR saves the email templates (all of them together, as the hub's screen does)", (await act.saveEmailTemplatesAction({ ...current0, shortlisted: { subject: "Shortlisted: {job}", body: "Dear {candidate}, you are shortlisted for {job} at {organisation}." } })).ok);
    check("a template needs a subject and a body, and every template must be sent", !(await act.saveEmailTemplatesAction({ ...current0, shortlisted: { subject: "", body: "x" } })).ok && !(await act.saveEmailTemplatesAction({ ...current0, rejected: { subject: "x", body: " " } })).ok && !(await act.saveEmailTemplatesAction({ shortlisted: current0.shortlisted })).ok);
    const t = await settings.getEmailTemplates();
    check("the saved template is used; the others keep the defaults", t.shortlisted.subject === "Shortlisted: {job}" && t.rejected.subject.length > 3, t.shortlisted);
    const u = await dal.assertRecruiter();
    const d = await dash.dashboard(scope.scopeOn(u));
    check("the dashboard figures for HR: open positions, this month's applications, the funnel and the hired month", d.openPositions === 4 && d.applicationsThisMonth === 4 && d.funnel.find((f) => f.stage === "hired")?.count === 1 && d.funnel.find((f) => f.stage === "offer")?.count === 1 && d.funnel.find((f) => f.stage === "new")?.count === 2 && d.hiredByMonth.length === 6 && d.hiredByMonth[5].count === 1 && d.byDepartment.find((x) => x.department === "ZZR Operations")?.count === 3 && d.byDepartment.find((x) => x.department === "ZZR Events")?.count === 1, d);
    as(F.dana);
    const dd = await dash.dashboard(scope.scopeOn(await dal.assertRecruiter()));
    check("a department manager's dashboard counts only their department", dd.openPositions === 2 && dd.applicationsThisMonth === 3 && !dd.byDepartment.some((x) => x.department === "ZZR Events") && dd.funnel.find((f) => f.stage === "new")?.count === 1, dd);
    as(F.hr);
    // a department with a job is deactivated, not deleted; an empty one is deleted
    const del = await act.deleteDepartmentAction(F.deptA);
    check("a department that has jobs is deactivated instead of deleted", del.ok && del.data === "deactivated");
    await act.setDepartmentActiveAction(F.deptA, true);
    const tmp = await act.saveDepartmentAction(null, { name: "ZZR Temporary" });
    if (tmp.ok) check("an empty department is deleted (its managers go with it)", (await act.deleteDepartmentAction(tmp.data.id)).ok && !(await dep.listDepartments()).some((x) => x.id === tmp.data.id));
    check("a job with applicants cannot be deleted; one without can", !(await act.deleteJobAction(F.jobA)).ok && (await act.deleteJobAction(F.jobHold)).ok);
    check("a manager removed loses the department", (await act.removeRecruiterAction((await dep.listRecruiters()).find((r) => r.userId === F.evan.id)!.id)).ok && (await (async () => { as(F.evan); return refusedWith(() => dal.assertRecruiter(), /HR and department managers only/); })()) === true);
  });

  it("ADDITION: the public openings feed lists only open jobs that have a working application form, with nothing but what the apply page shows", async () => {
    const { open } = M_;
    as(null);
    const list = await open.publicOpenings();
    const mine = list.filter((j) => j.title.startsWith("ZZR"));
    check("only the open jobs with an active form in an active department", JSON.stringify(mine.map((j) => j.title).sort()) === JSON.stringify(["ZZR Event Executive", "ZZR Production Engineer"]), mine.map((j) => j.title));
    check("draft, on hold, closed, no form, inactive department: all absent", !list.some((j) => /Draft|Held|Closed Job|Without Form|Closed Unit/.test(j.title)));
    const a = mine.find((j) => j.title === "ZZR Production Engineer")!;
    check("each opening has the title, department, kind, description, requirements and the apply link", a.department === "ZZR Operations" && a.employmentType === "full_time" && a.employmentTypeLabel === "Full time" && a.description === "About ZZR Production Engineer" && a.requirements === "Needs for ZZR Production Engineer" && a.applyPath === `/apply/${F.tokenA}` && a.applyUrl === `https://erp.example.test/apply/${F.tokenA}`, a);
    check("the keys are exactly the allowed ones", JSON.stringify(Object.keys(a).sort()) === JSON.stringify(["applyPath", "applyUrl", "department", "description", "employmentType", "employmentTypeLabel", "requirements", "title"]), Object.keys(a));
    // the route
    const route = await import("@/app/api/public/jobs/route");
    const res = await route.GET();
    const text = await res.text();
    const json = JSON.parse(text) as { jobs: Record<string, unknown>[] };
    check("GET /api/public/jobs: signed out, 200, JSON, CORS for any website, cached for a minute", res.status === 200 && res.headers.get("content-type")!.includes("json") && res.headers.get("access-control-allow-origin") === "*" && res.headers.get("cache-control") === "public, s-maxage=60, stale-while-revalidate=300", [...res.headers.entries()]);
    check("the answer is only { jobs: [...] }: no count, no total, nothing else", JSON.stringify(Object.keys(json)) === JSON.stringify(["jobs"]), Object.keys(json));
    const deep = (v: unknown, out: string[] = []): string[] => { if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.push(k); deep(x, out); } return out; };
    const keys = deep(json).filter((k) => !/^\d+$/.test(k));
    check("no key anywhere speaks of counts, applicants, applications, candidates, notes, salary, tokens or ids", !keys.some((k) => /count|total|applicant|application|candidate|note|salary|token|^id$|vacanc|round|status|form|email|phone/i.test(k)), keys);
    check("none of the applicants' names or emails, nor another form's token or a closed job's, is in the text", !/ZZR Applicant|ZZR Second|zzr-|@example\.com/.test(text) && !text.includes(F.tokenGeneral) && !text.includes(F.formA) && !text.includes(F.jobA));
    check("OPTIONS answers the preflight (204 with CORS)", (route.OPTIONS()).status === 204 && route.OPTIONS().headers.get("access-control-allow-methods") === "GET, OPTIONS");
    check("only GET and OPTIONS exist (nothing can be written)", Object.keys(route).filter((k) => ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"].includes(k)).sort().join() === "GET,OPTIONS");
    // closing a job removes it from the feed at once
    as(F.hr);
    await M_.act.setJobStatusAction(F.jobB, "closed");
    as(null);
    check("closing a job takes it off the feed", !(await open.publicOpenings()).some((j) => j.title === "ZZR Event Executive"));
    as(F.hr);
    await M_.act.setJobStatusAction(F.jobB, "open");
    await M_.act.setFormActiveAction(F.formB, false);
    as(null);
    check("switching its form off does too (the apply link would not work)", !(await open.publicOpenings()).some((j) => j.title === "ZZR Event Executive"));
    as(F.hr);
    await M_.act.setFormActiveAction(F.formB, true);
    // an error is never leaked
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const saved = process.env.APP_URL;
    delete process.env.APP_URL;
    delete process.env.BETTER_AUTH_URL;
    const dev = await open.publicOpenings();
    check("local development without APP_URL: the link points at http://localhost:3000", dev.find((j) => j.title === "ZZR Production Engineer")?.applyUrl === `http://localhost:3000/apply/${F.tokenA}`, dev.map((j) => j.applyUrl));
    process.env.VERCEL_ENV = "production";
    const noUrl = await open.publicOpenings();
    delete process.env.VERCEL_ENV;
    check("production without APP_URL: the feed still answers, with the path only (it does not fail)", noUrl.find((j) => j.title === "ZZR Production Engineer")?.applyUrl === `/apply/${F.tokenA}`, noUrl.map((j) => j.applyUrl));
    process.env.APP_URL = saved;
    spy.mockRestore();
  });

  it("ADDITION: staff see the number of applications each opening has received, within their own departments", async () => {
    const { open } = M_;
    as(F.hr);
    const hr = (await open.listOpeningsWithApplicationCounts()).filter((o) => o.title.startsWith("ZZR"));
    const byTitle = Object.fromEntries(hr.map((o) => [o.title, o]));
    check("HR: every open job in every department (as the hub's jobs list), with its number of applications (all statuses)", hr.length === 4 && byTitle["ZZR Production Engineer"].applications === 2 && byTitle["ZZR Event Executive"].applications === 1 && byTitle["ZZR Open Without Form"].applications === 1 && byTitle["ZZR In Closed Unit"].applications === 0, hr.map((o) => [o.title, o.applications]));
    check("an opening carries its apply link (or null when it has no form), department and status", byTitle["ZZR Production Engineer"].applyPath === `/apply/${F.tokenA}` && byTitle["ZZR Open Without Form"].applyPath === null && byTitle["ZZR Production Engineer"].status === "open" && byTitle["ZZR Production Engineer"].department === "ZZR Operations");
    const every = (await open.listOpeningsWithApplicationCounts({ all: true })).filter((o) => o.title.startsWith("ZZR"));
    check("all: true adds the closed, draft and on-hold ones", every.length >= 6 && every.some((o) => o.status === "closed") && every.some((o) => o.status === "draft"), every.length);
    as(F.dana);
    const dana = (await open.listOpeningsWithApplicationCounts()).filter((o) => o.title.startsWith("ZZR"));
    check("a department manager's list holds only their department's openings and counts (Events' is not in it)", dana.length === 2 && dana.every((o) => o.departmentId === F.deptA), dana.map((o) => o.title));
    as(F.evan);
    check("…a manager whose management was removed gets the refusal", (await refusedWith(() => open.listOpeningsWithApplicationCounts(), /HR and department managers only/)) === true);
    as(F.nora);
    check("'Use Recruitment' without a department: refused", (await refusedWith(() => open.listOpeningsWithApplicationCounts(), /HR and department managers only/)) === true);
    as(F.ivan);
    check("a role without Recruitment: refused", (await refusedWith(() => open.listOpeningsWithApplicationCounts(), /permission/)) === true);
    as(null);
    let status = 0;
    try { await open.listOpeningsWithApplicationCounts(); } catch (e) { status = (e as { status: number }).status; }
    check("signed out: 401", status === 401, status);
    as(F.erpAdmin);
    check("the ERP Admin sees every department", (await open.listOpeningsWithApplicationCounts()).filter((o) => o.title.startsWith("ZZR")).length === 4);
  });

  it("the hub's own jobs list already shows the number of applicants per job (so no count had to be added to the screen)", async () => {
    const file = fs.readFileSync(path.resolve(__dirname, "../components/recruitment/JobsTable.tsx"), "utf8");
    check("JobsTable has an Applicants column", /Applicants/.test(file) && /\{j\.applicants\}/.test(file));
  });

  it("the sum of the checks", () => {
    expect(checks).toBeGreaterThan(150);
  });
});
