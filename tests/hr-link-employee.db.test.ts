/**
 * "Add to HR Studio" (a hired Recruitment candidate becomes an HR Studio employee), integration test: ERP1's real Postgres for Recruitment,
 * users and the Activity log, and a real HR Studio store (its own Store class over an in-memory SQLite, HR Studio's own validateRecord and
 * store.save) for the other side. Only the opening of HR Studio's store is replaced (lib/hr-link/hr-store.ts), so each case controls which
 * HR Studio exists. The server actions are called as the signed-in person.
 *
 * What it proves: only a HIRED candidate; only HR (recruitment.admin) and the ERP Admin (users.manage), not a department manager, not a
 * plain role, not signed out; the department is one of HR Studio's own (the same-named one is suggested, any other is refused, none is
 * ever added); the employee gets the job title, the phone, the chosen date and HR Studio's own defaults, no pay and no login; the joining
 * date comes from the accepted offer, else today; an email already there (any case, any status) is never duplicated, also when pressed twice
 * at once; a missing workspace, a store that is down and an HR Studio validation error give a plain message and write nothing; the demo
 * workspace is used on the demo site; one Activity log line and one timeline line for an add and none for "already"; hired still only sets
 * the status; and a person who also has Attendance history in ERP1 gets it sent once.
 *
 * Everything it creates in ERP1 is named "ZZE"/"zze-" and removed when it finishes (and at the start, if an earlier run was interrupted).
 */
import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as H from "@/db/schema";
import * as T from "@/db/schema-attendance";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { SIGNED_OUT_MESSAGE } from "@/lib/auth-messages";
import { addDays, istDay, istMoment } from "@/lib/attendance/time";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
const hr = vi.hoisted(() => ({ store: null as unknown, openFails: false }));

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ db }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {}, after: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/hr-link/hr-store", () => ({
  hrStudioStore: async () => {
    if (hr.openFails) throw new Error("HR Studio's database is down");
    return hr.store;
  },
}));

type Store = import("@/lib/hrstudio/server/store").Store;
type Actor = import("@/lib/hrstudio/server/store").Actor;
type Rec = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- HR Studio records are free-form JSON
type Person = typeof H.appUsers.$inferSelect;

let A: typeof import("@/lib/recruitment/actions/admin");
let E: typeof import("@/lib/hr-link/employee");
let R: typeof import("@/lib/hr-link/rules");
let StoreCls: typeof import("@/lib/hrstudio/server/store").Store;
let WORKSPACE_SLUG: string;
let DEMO_SLUG: string;

// ── HR Studio side ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface Ws { store: Store; orgId: string; owner: Actor }
async function workspace(slug: string, opts: { departments?: string[]; suite?: Rec } = {}): Promise<Ws> {
  const store = new StoreCls(":memory:");
  const owner: Actor = { id: randomUUID(), orgId: randomUUID(), name: "Owner", email: "owner@hr.example", accessRole: "owner", employeeId: null, mustChangePassword: false };
  await store.db
    .prepare("INSERT INTO organizations(id,slug,settings) VALUES(?,?,?)")
    .run(owner.orgId, slug, JSON.stringify({ name: "Test Co", departments: opts.departments ?? ["Operations", "Sales", "HR"], leaveTypes: ["Casual Leave"], timezone: "Asia/Kolkata", currency: "INR", ...(opts.suite ? { suite: opts.suite } : {}) }));
  await store.db.prepare("INSERT INTO users(id,org_id,name,email,password_hash,role) VALUES(?,?,?,?,?,?)").run(owner.id, owner.orgId, owner.name, owner.email, "x", "owner");
  return { store, orgId: owner.orgId, owner };
}
const hrEmployee = (ws: Ws, name: string, email: string, status = "Active"): Promise<Rec> =>
  ws.store.save(ws.owner, "employees", { name, email, avatar: "", department: "Operations", role: "Staff", status, contact: "1", hireDate: "2020-01-06", salary: { basic: 20000, hra: 0, allowances: 0, deductions: 0 } });
const employees = (ws: Ws) => ws.store.list(ws.orgId, "employees") as Promise<Rec[]>;
const users = async (ws: Ws) => Number((await ws.store.db.prepare("SELECT COUNT(*) AS n FROM users WHERE org_id=?").get(ws.orgId))!.n);
const departmentsOf = async (ws: Ws) => ((await ws.store.company(ws.orgId)).departments as string[]).slice();
const organizations = async (ws: Ws) => Number((await ws.store.db.prepare("SELECT COUNT(*) AS n FROM organizations").get())!.n);

// ── ERP side ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const PERMS = new Map<string, string[]>();
const as = (p: Person | null) => {
  if (!p) { current = null; return; }
  const permissions = PERMS.get(p.id) ?? [];
  const grants = buildGrants([{ scopeOwnDepartments: false, permissions }], { allDepartments: true, departments: [] });
  current = { id: p.id, authUserId: "t", sessionId: "t", name: p.fullName, email: p.email ?? "", mobile: null, teamMemberId: p.teamMemberId, mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [], grants } as CurrentUser;
};
const F = {} as { hr: Person; admin: Person; manager: Person; plain: Person; deptId: string; deptName: string; jobId: string; jobTitle: string; start: number };
let seq = 0;

async function mkPerson(name: string, permissions: string[], email?: string): Promise<Person> {
  const n = ++seq;
  const [tm] = await db.insert(H.teamMembers).values({ name: `ZZE ${name} ${n}` }).returning();
  const [u] = await db.insert(H.appUsers).values({ teamMemberId: tm.id, fullName: name, email: email ?? `zze-${n}-${randomUUID().slice(0, 6)}@example.com`, canSignIn: true }).returning();
  if (permissions.length) {
    const [r] = await db.insert(H.roles).values({ name: `ZZE ${name} ${n}` }).returning();
    await db.insert(H.rolePermissions).values(permissions.map((permission) => ({ roleId: r.id, permission })));
    await db.insert(H.userRoles).values({ userId: u.id, roleId: r.id });
  }
  PERMS.set(u.id, permissions);
  return u;
}
const one = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows[0] as Record<string, string>;
async function candidate(over: { name?: string; email?: string; phone?: string; status?: string; dept?: string; job?: string } = {}): Promise<string> {
  const n = ++seq;
  return (await one(
    "insert into rec_candidates (name, email, phone, job_id, department_id, status) values ($1, $2, $3, $4, $5, $6::rec_candidate_status) returning id",
    [over.name ?? `ZZE Candidate ${n}`, over.email ?? `zze-cand-${n}-${randomUUID().slice(0, 6)}@example.com`, over.phone ?? "+91 98765 43210", over.job ?? F.jobId, over.dept ?? F.deptId, over.status ?? "hired"],
  )).id;
}
async function offer(candidateId: string, status: string, joining: string) {
  await pool.query("insert into rec_offers (candidate_id, job_id, department_id, salary, joining_date, expires_at, status, response_token) values ($1, $2, $3, 600000, $4, current_date + 7, $5::rec_offer_status, $6)", [candidateId, F.jobId, F.deptId, joining, status, `zze${randomUUID().replace(/-/g, "")}`]);
}
const activityLines = async (action: string) => (await db.select().from(H.activityLog).where(and(gt(H.activityLog.id, F.start), eq(H.activityLog.area, "Recruitment"), eq(H.activityLog.action, action))));
const linesFor = async (candidateId: string) => (await activityLines("added to HR Studio")).filter((l) => l.entityId === candidateId);
const timeline = async (candidateId: string) => (await pool.query("select message from rec_activity where candidate_id = $1 and kind = 'hr_studio'", [candidateId])).rows.map((r) => r.message as string);
const useHr = (ws: Ws) => { hr.store = ws.store; };
const press = (id: string, department = "Operations", joiningDate = "2027-01-04") => A.addToHrStudioAction(id, { department, joiningDate });

async function cleanup() {
  const people = (await db.select({ id: H.appUsers.id }).from(H.appUsers).where(like(H.appUsers.email, "zze-%"))).map((u) => u.id);
  const depts = (await pool.query("select id from rec_departments where name like 'ZZE %'")).rows.map((r) => r.id as string);
  if (depts.length) {
    const jobs = "(select id from rec_jobs where department_id = any($1::uuid[]))";
    await pool.query("delete from rec_activity where department_id = any($1::uuid[])", [depts]);
    await pool.query("delete from rec_offers where department_id = any($1::uuid[])", [depts]);
    await pool.query(`delete from rec_interviews where job_id in ${jobs}`, [depts]);
    await pool.query("delete from rec_candidates where department_id = any($1::uuid[])", [depts]);
    await pool.query(`delete from rec_forms where job_id in ${jobs}`, [depts]);
    await pool.query("delete from rec_jobs where department_id = any($1::uuid[])", [depts]);
    await pool.query("delete from rec_dept_admins where department_id = any($1::uuid[])", [depts]);
    await pool.query("delete from rec_departments where id = any($1::uuid[])", [depts]);
  }
  if (people.length) {
    await pool.query("delete from att_attendance where user_id = any($1::uuid[])", [people]);
    await pool.query("delete from hr_notifications where user_id = any($1::uuid[])", [people]);
    await db.delete(H.activityLog).where(inArray(H.activityLog.userId, people));
    await db.delete(H.activityLog).where(inArray(H.activityLog.onBehalfOfUserId, people));
    await db.delete(H.appUsers).where(inArray(H.appUsers.id, people));
  }
  await db.delete(H.teamMembers).where(like(H.teamMembers.name, "ZZE %"));
  await db.delete(H.roles).where(like(H.roles.name, "ZZE %"));
}

describe.skipIf(skip)("Add to HR Studio (hired candidate to HR Studio employee)", () => {
  beforeAll(async () => {
    delete process.env.DEMO_MODE;
    A = await import("@/lib/recruitment/actions/admin");
    E = await import("@/lib/hr-link/employee");
    R = await import("@/lib/hr-link/rules");
    StoreCls = (await import("@/lib/hrstudio/server/store")).Store;
    WORKSPACE_SLUG = (await import("@/lib/hrstudio/sso")).WORKSPACE_SLUG;
    DEMO_SLUG = (await import("@/lib/hrstudio/server/demo-access")).DEMO_SLUG;
    F.start = (await db.select({ id: H.activityLog.id }).from(H.activityLog).orderBy(H.activityLog.id)).at(-1)?.id ?? 0;
    await cleanup();
    F.hr = await mkPerson("Hema HR", ["recruitment.admin"]);
    F.admin = await mkPerson("Ada Admin", ["users.manage"]);
    F.manager = await mkPerson("Dana Manager", ["recruitment.use"]);
    F.plain = await mkPerson("Pat Plain", ["crm.view"]);
    F.deptName = "ZZE Production";
    F.deptId = (await one("insert into rec_departments (name) values ($1) returning id", [F.deptName])).id;
    F.jobTitle = "Production Engineer";
    F.jobId = (await one("insert into rec_jobs (title, department_id, status, description, requirements, vacancies) values ($1, $2, 'open', 'About', 'Needs', 2) returning id", [F.jobTitle, F.deptId])).id;
    await pool.query("insert into rec_dept_admins (user_id, department_id) values ($1, $2)", [F.manager.id, F.deptId]);
  }, 120_000);

  beforeEach(() => {
    hr.openFails = false;
    delete process.env.DEMO_MODE;
    as(F.hr);
  });

  afterAll(async () => {
    try { await cleanup(); } finally { await pool.end(); }
  }, 60_000);

  // ── who and when ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  describe("who may press it, and for whom", () => {
    it("only a HIRED candidate: every other stage is refused and HR Studio is left alone", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      for (const status of ["new", "screening", "shortlisted", "interview", "offer", "rejected"]) {
        const id = await candidate({ status });
        const choices = await A.hrStudioChoicesAction(id);
        const added = await press(id);
        expect(choices.ok, status).toBe(false);
        expect(added.ok, status).toBe(false);
        if (!added.ok) expect(added.error).toMatch(/Only a hired candidate/);
      }
      expect(await employees(ws)).toHaveLength(0);
    });

    it("only HR (recruitment.admin) and the ERP Admin (users.manage): a department manager, a plain role and a signed-out caller are refused", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      const id = await candidate();
      for (const who of [F.manager, F.plain]) {
        as(who);
        const a = await A.addToHrStudioAction(id, { department: "Operations", joiningDate: "2027-01-04" }).catch((e) => ({ ok: false as const, error: String(e.message ?? e) }));
        const c = await A.hrStudioChoicesAction(id).catch((e) => ({ ok: false as const, error: String(e.message ?? e) }));
        expect(a.ok, who.fullName).toBe(false);
        expect(c.ok, who.fullName).toBe(false);
        if (!a.ok) expect(a.error).toMatch(/permission|departments/i);
      }
      as(null);
      const out = await A.addToHrStudioAction(id, { department: "Operations", joiningDate: "2027-01-04" });
      expect(out).toEqual({ ok: false, error: SIGNED_OUT_MESSAGE });
      expect(await employees(ws)).toHaveLength(0);
      as(F.admin);
      expect((await press(id)).ok).toBe(true);
      expect(await employees(ws)).toHaveLength(1);
      // the same for HR, with someone else
      as(F.hr);
      expect((await press(await candidate())).ok).toBe(true);
      expect(await employees(ws)).toHaveLength(2);
    });

    it("an unknown candidate and a bad id are refused cleanly", async () => {
      useHr(await workspace(WORKSPACE_SLUG));
      expect((await press("not-an-id")).ok).toBe(false);
      const r = await press(randomUUID());
      expect(r).toEqual({ ok: false, error: "That candidate no longer exists." });
    });
  });

  // ── the department ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
  describe("the department", () => {
    it("the HR Studio department with the same name (any case) is picked; otherwise none is and the list is HR Studio's own", async () => {
      const ws = await workspace(WORKSPACE_SLUG, { departments: ["Operations", "ZZE production", "HR"] });
      useHr(ws);
      const c = await A.hrStudioChoicesAction(await candidate());
      expect(c.ok && c.data.choices).toEqual({ state: "out", departments: ["Operations", "ZZE production", "HR"], suggested: "ZZE production" });
      const other = await workspace(WORKSPACE_SLUG, { departments: ["Operations", "Sales"] });
      useHr(other);
      const d = await A.hrStudioChoicesAction(await candidate());
      expect(d.ok && d.data.choices).toEqual({ state: "out", departments: ["Operations", "Sales"], suggested: null });
    });

    it("a department that HR Studio does not have is refused, nothing is added to HR Studio's list and no employee is made", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      const r = await press(await candidate(), F.deptName);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/is not a department in HR Studio/);
      expect(await departmentsOf(ws)).toEqual(["Operations", "Sales", "HR"]);
      expect(await employees(ws)).toHaveLength(0);
      const blank = await press(await candidate(), "  ");
      expect(blank).toEqual({ ok: false, error: "Choose the HR Studio department." });
    });
  });

  // ── what is created ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  describe("the employee", () => {
    it("is made through HR Studio's own path: job title, phone, chosen department and date, HR Studio's defaults, no pay, no login", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      const id = await candidate({ name: "Asha Verma", email: "  Asha.Verma@Example.COM ", phone: "+91 98765 11111" });
      const loginsBefore = await users(ws);
      const r = await press(id, "Sales", "2027-02-01");
      expect(r).toEqual({ ok: true, data: { state: "created", employeeName: "Asha Verma", department: "Sales" }, message: undefined });
      const [e] = await employees(ws);
      expect(e).toMatchObject({ name: "Asha Verma", email: "asha.verma@example.com", role: F.jobTitle, department: "Sales", contact: "+91 98765 11111", hireDate: "2027-02-01", status: "Active", avatar: "" });
      expect(e.salary).toEqual({ basic: 0, hra: 0, allowances: 0, deductions: 0 });
      expect(e.payBasis).toBe("Monthly"); // HR Studio's own default for a new employee
      expect(typeof e.workerType).toBe("string");
      expect(e.version).toBe(1);
      expect(await users(ws)).toBe(loginsBefore); // no login: that is HR Studio's own Settings & access
      const audit = await ws.store.db.prepare("SELECT actor_name AS who FROM audit WHERE org_id=? ORDER BY rowid DESC LIMIT 1").get(ws.orgId);
      expect(audit?.who).toBe(R.RECRUITMENT_SOURCE);
    });

    it("the joining date offered is the accepted offer's; with none (or only a draft or sent one) it is today in India", async () => {
      useHr(await workspace(WORKSPACE_SLUG));
      const withOffer = await candidate();
      await offer(withOffer, "draft", "2027-05-05");
      await offer(withOffer, "accepted", "2027-03-15");
      const a = await A.hrStudioChoicesAction(withOffer);
      expect(a.ok && [a.data.joiningDate, a.data.fromOffer]).toEqual(["2027-03-15", true]);
      const draftOnly = await candidate();
      await offer(draftOnly, "sent", "2027-05-05");
      const b = await A.hrStudioChoicesAction(draftOnly);
      expect(b.ok && [b.data.joiningDate, b.data.fromOffer]).toEqual([R.todayIST(), false]);
      const none = await A.hrStudioChoicesAction(await candidate());
      expect(none.ok && none.data.joiningDate).toBe(R.todayIST());
    });

    it("a bad joining date is refused before HR Studio is touched", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      for (const joiningDate of ["", "04/01/2027", "2027-02-30"]) expect((await press(await candidate(), "Sales", joiningDate)).ok, joiningDate).toBe(false);
      expect(await employees(ws)).toHaveLength(0);
    });
  });

  // ── already there ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  describe("an email that is already in HR Studio", () => {
    it("is never duplicated: any capitals, any status; the dialog says so and nothing changes", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      const mine = await hrEmployee(ws, "Neha Rane (HR Studio)", "NEHA.Rane@Example.com", "Terminated");
      const id = await candidate({ name: "Neha Rane", email: "neha.rane@example.com" });
      const c = await A.hrStudioChoicesAction(id);
      expect(c.ok && c.data.choices).toEqual({ state: "in", employeeName: "Neha Rane (HR Studio)" });
      const r = await press(id, "Sales");
      expect(r.ok && r.data).toEqual({ state: "already", employeeName: "Neha Rane (HR Studio)", department: "Operations" });
      const all = await employees(ws);
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ id: mine.id, name: "Neha Rane (HR Studio)", department: "Operations", status: "Terminated", version: 1 }); // untouched
      expect(await linesFor(id)).toHaveLength(0);
      expect(await timeline(id)).toEqual([]);
    });

    it("pressed twice, and pressed by two people at once, adds one employee", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      const id = await candidate({ email: "twice@example.com" });
      expect((await press(id)).ok && (await press(id)).ok).toBe(true);
      expect(await employees(ws)).toHaveLength(1);
      const id2 = await candidate({ email: "race@example.com" });
      const results = await Promise.all([press(id2), press(id2), press(id2)]);
      expect(results.every((r) => r.ok)).toBe(true);
      expect(results.filter((r) => r.ok && r.data.state === "created")).toHaveLength(1);
      expect((await employees(ws)).filter((e) => e.email === "race@example.com")).toHaveLength(1);
    });

    it("the badge lookup finds people by email, any case, and says nothing about people who are not there", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      await hrEmployee(ws, "Vikram", "Vikram.Shah@Example.com");
      const p = await E.hrStudioPresence(["vikram.shah@example.com", " Nobody@example.com "]);
      expect(p.ok && [...p.inHr]).toEqual(["vikram.shah@example.com"]);
    });
  });

  describe("an employee with no email in HR Studio", () => {
    it("is never 'already there': nobody matches them, a candidate with a blank email is refused, a real email still adds, and two such employees coexist", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      const a = await hrEmployee(ws, "No Mail One", "");
      const b = await hrEmployee(ws, "No Mail Two", "");
      expect(await employees(ws)).toHaveLength(2);
      const p = await E.hrStudioPresence(["", "   ", "someone@example.com"]);
      expect(p.ok && [...p.inHr]).toEqual([]);
      const blank = await candidate({ name: "Blank Mail", email: "" });
      const choices = await A.hrStudioChoicesAction(blank);
      expect(choices.ok && choices.data.choices.state).toBe("out");
      const refused = await press(blank);
      expect(refused.ok).toBe(false);
      if (!refused.ok) expect(refused.error).toMatch(/no email address in Recruitment/);
      expect(await employees(ws)).toHaveLength(2);
      const real = await candidate({ email: "real.person@example.com" });
      const added = await press(real);
      expect(added.ok && added.data.state).toBe("created");
      const all = await employees(ws);
      expect(all).toHaveLength(3);
      for (const e of [a, b]) expect(all.find((x) => x.id === e.id)).toMatchObject({ email: "", version: e.version });
      // pressed again: this person is found by their email, the blank ones are still not in the way
      expect((await press(real)).ok).toBe(true);
      expect(await employees(ws)).toHaveLength(3);
    });
  });

  // ── when HR Studio is not there or says no ──────────────────────────────────────────────────────────────────────────────────────────
  describe("when HR Studio cannot do it", () => {
    it("no workspace: a plain message, nothing created, no workspace made", async () => {
      const ws = await workspace("some-other-slug");
      useHr(ws);
      const id = await candidate();
      const before = await organizations(ws);
      const c = await A.hrStudioChoicesAction(id);
      expect(c.ok && c.data.choices).toMatchObject({ state: "unavailable", message: expect.stringMatching(/no workspace/i) });
      const r = await press(id);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/no workspace for this company yet/);
      expect(await organizations(ws)).toBe(before);
      expect(await employees(ws)).toHaveLength(0);
      expect(await linesFor(id)).toHaveLength(0);
    });

    it("HR Studio's database is down: a plain message, and the candidate page lookup says 'unavailable' rather than 'not there'", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      hr.openFails = true;
      const id = await candidate();
      const r = await press(id);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/could not be reached/);
      const c = await A.hrStudioChoicesAction(id);
      expect(c.ok && c.data.choices.state).toBe("unavailable");
      expect((await E.hrStudioPresence(["x@example.com"])).ok).toBe(false);
      hr.openFails = false;
      expect(await employees(ws)).toHaveLength(0);
    });

    it("HR Studio's own validation can say no: its message reaches the person, and nothing is saved", async () => {
      const ws = await workspace(WORKSPACE_SLUG, { suite: { customFields: [{ key: "badge_no", label: "Badge number", type: "text", required: true, options: [] }] } });
      useHr(ws);
      const id = await candidate();
      const r = await press(id);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/HR Studio did not accept this employee: Badge number is required\./);
      expect(await employees(ws)).toHaveLength(0);
      expect(await linesFor(id)).toHaveLength(0);
    });
  });

  // ── which workspace ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it("the demo workspace on the demo site, the company workspace otherwise (the same rule as the Attendance sync)", async () => {
    process.env.DEMO_MODE = "true";
    const demo = await workspace(DEMO_SLUG);
    useHr(demo);
    expect((await press(await candidate({ email: "demo-site@example.com" }))).ok).toBe(true);
    expect(await employees(demo)).toHaveLength(1);
    // Demo site, only the company workspace exists: that one.
    const company = await workspace(WORKSPACE_SLUG);
    useHr(company);
    expect((await press(await candidate({ email: "company@example.com" }))).ok).toBe(true);
    expect(await employees(company)).toHaveLength(1);
    // Not the demo site: the demo workspace is ignored.
    delete process.env.DEMO_MODE;
    useHr(demo);
    const r = await press(await candidate({ email: "ignored@example.com" }));
    expect(r.ok).toBe(false);
    expect(await employees(demo)).toHaveLength(1);
  });

  // ── the trail, and what it does not do ────────────────────────────────────────────────────────────────────────────────────────────────
  describe("the trail", () => {
    it("one Activity log line (area Recruitment) and one timeline line for an add, with who did it", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      const id = await candidate({ name: "Rahul Nair" });
      as(F.hr);
      expect((await press(id, "HR", "2027-04-01")).ok).toBe(true);
      await press(id, "HR", "2027-04-01"); // again: already there
      const lines = await linesFor(id);
      expect(lines).toHaveLength(1);
      const mine = lines[0];
      expect(mine).toMatchObject({ userId: F.hr.id, entityType: "rec_candidate" });
      expect(mine.summary).toMatch(/Added Rahul Nair to HR Studio \(HR, joining 2027-04-01\)/);
      expect(await timeline(id)).toEqual(["Added to HR Studio as Rahul Nair (HR)"]);
    });

    it("moving a candidate to Hired only sets the status: no employee is made", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      const id = await candidate({ status: "offer" });
      as(F.hr);
      expect((await A.setStageAction([id], "hired")).ok).toBe(true);
      expect((await pool.query("select status from rec_candidates where id = $1", [id])).rows[0].status).toBe("hired");
      expect(await employees(ws)).toHaveLength(0);
    });

    it("a person who is also an ERP1 user with Attendance history gets it sent once, by email; nobody else is looked up", async () => {
      const ws = await workspace(WORKSPACE_SLUG);
      useHr(ws);
      const email = `zze-same-${randomUUID().slice(0, 6)}@example.com`;
      const user = await mkPerson("Same Person", [], email);
      const date = addDays(istDay(), -12);
      await db.insert(T.attendance).values({ userId: user.id, date, checkInTime: istMoment(date, 9 * 60 + 30), checkOutTime: istMoment(date, 18 * 60), checkInMethod: "manual", checkOutMethod: "manual", status: "present" });
      const id = await candidate({ name: "Same Person", email: email.toUpperCase() });
      expect((await press(id)).ok).toBe(true);
      const sent = (await ws.store.list(ws.orgId, "attendance")) as Rec[];
      expect(sent.filter((a) => a.source === R.SOURCE)).toHaveLength(1);
      const [line] = (await activityLines("added to HR Studio")).filter((l) => l.entityId === id);
      expect(line.summary).toMatch(/Attendance sync: 1 sent/);
      // a candidate who is not an ERP1 user: nothing to sync, no error
      expect((await press(await candidate({ email: "outsider@example.com" }))).ok).toBe(true);
      expect(await E.syncAfterAdd("nobody-here@example.com")).toBeNull();
    });
  });
});
