/**
 * The "ERP modules" overview inside HR Studio (lib/hr-link/hub.ts) and its "Add to HR Studio" action (lib/hr-link/hub-actions.ts), integration
 * test: ERP1's real Postgres for people, leads and Attendance, and a real HR Studio store (its own Store class over an in-memory SQLite) for the
 * employee list. Only the opening of HR Studio's store is replaced, as in hr-link-employee.db.test.ts.
 *
 * What it proves: an HR Studio employee is tied to their ERP login and team member by email (and, without an email, by a name only one person
 * has), and what each module knows about them (open enquiries, Attendance) is read next to them; ERP people HR Studio does not know are
 * listed once; CRM numbers follow the viewer's own "View CRM" permission; HR Studio being down leaves the module numbers and says so;
 * "Add to HR Studio" works for Attendance Admin and the ERP Admin only, creates one employee (also for a person without an email), never a
 * second one, no login and no pay, and refuses a department HR Studio does not have.
 *
 * Everything it creates in ERP1 is named "ZZH"/"zzh-" and removed when it finishes (and at the start, if an earlier run was interrupted).
 */
import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as H from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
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

let Hub: typeof import("@/lib/hr-link/hub");
let Act: typeof import("@/lib/hr-link/hub-actions");
let StoreCls: typeof import("@/lib/hrstudio/server/store").Store;
let WORKSPACE_SLUG: string;

interface Ws { store: Store; orgId: string; owner: Actor }
async function workspace(departments = ["Operations", "Sales", "HR"]): Promise<Ws> {
  const store = new StoreCls(":memory:");
  const owner: Actor = { id: randomUUID(), orgId: randomUUID(), name: "Owner", email: "owner@hr.example", accessRole: "owner", employeeId: null, mustChangePassword: false };
  await store.db
    .prepare("INSERT INTO organizations(id,slug,settings) VALUES(?,?,?)")
    .run(owner.orgId, WORKSPACE_SLUG, JSON.stringify({ name: "Test Co", departments, leaveTypes: ["Casual Leave"], timezone: "Asia/Kolkata", currency: "INR" }));
  await store.db.prepare("INSERT INTO users(id,org_id,name,email,password_hash,role) VALUES(?,?,?,?,?,?)").run(owner.id, owner.orgId, owner.name, owner.email, "x", "owner");
  return { store, orgId: owner.orgId, owner };
}
const hrEmployee = (ws: Ws, name: string, email: string): Promise<Rec> =>
  ws.store.save(ws.owner, "employees", { name, email, avatar: "", department: "Operations", role: "Staff", status: "Active", contact: "1", hireDate: "2020-01-06", salary: { basic: 20000, hra: 0, allowances: 0, deductions: 0 } });
const employees = (ws: Ws) => ws.store.list(ws.orgId, "employees") as Promise<Rec[]>;

const PERMS = new Map<string, string[]>();
const as = (p: Person | null, extra: string[] = []) => {
  if (!p) { current = null; return; }
  const permissions = [...(PERMS.get(p.id) ?? []), ...extra];
  const grants = buildGrants([{ scopeOwnDepartments: false, permissions }], { allDepartments: true, departments: [] });
  current = { id: p.id, authUserId: "t", sessionId: "t", name: p.fullName, email: p.email ?? "", mobile: null, teamMemberId: p.teamMemberId, mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [], grants } as CurrentUser;
};
let seq = 0;
async function mkPerson(name: string, permissions: string[], email: string | null): Promise<Person> {
  const n = ++seq;
  const [tm] = await db.insert(H.teamMembers).values({ name, email }).returning();
  const [u] = await db.insert(H.appUsers).values({ teamMemberId: tm.id, fullName: name, email, canSignIn: true }).returning();
  if (permissions.length) {
    const [r] = await db.insert(H.roles).values({ name: `ZZH role ${n}` }).returning();
    await db.insert(H.rolePermissions).values(permissions.map((permission) => ({ roleId: r.id, permission })));
    await db.insert(H.userRoles).values({ userId: u.id, roleId: r.id });
  }
  PERMS.set(u.id, permissions);
  return u;
}

const F = {} as { admin: Person; hrPerson: Person; plain: Person; asha: Person; meera: Person; extra: Person; floorId: string; ws: Ws };
const ADMIN_PERMS = ["users.manage", "attendance.admin", "attendance.use", "crm.view", "planning.view"];

async function cleanup() {
  await pool.query("delete from leads where company_name like 'ZZH %'");
  await pool.query("delete from crm_sources where name like 'ZZH %'");
  await pool.query("delete from crm_stages where name like 'ZZH %'");
  await pool.query("delete from user_roles where role_id in (select id from roles where name like 'ZZH %')");
  await pool.query("delete from role_permissions where role_id in (select id from roles where name like 'ZZH %')");
  await pool.query("delete from roles where name like 'ZZH %'");
  await pool.query("delete from app_users where full_name like 'ZZH %'");
  await pool.query("delete from team_members where name like 'ZZH %'");
}

describe.skipIf(skip)("ERP modules overview in HR Studio", () => {
  beforeAll(async () => {
    Hub = await import("@/lib/hr-link/hub");
    Act = await import("@/lib/hr-link/hub-actions");
    StoreCls = (await import("@/lib/hrstudio/server/store")).Store;
    WORKSPACE_SLUG = (await import("@/lib/hrstudio/sso")).WORKSPACE_SLUG;
    await cleanup();
    F.admin = await mkPerson("ZZH Admin", ADMIN_PERMS, "zzh-admin@example.com");
    F.hrPerson = await mkPerson("ZZH Hr Person", ["attendance.admin", "attendance.use"], "zzh-hr@example.com");
    F.plain = await mkPerson("ZZH Plain", ["attendance.use"], "zzh-plain@example.com");
    F.asha = await mkPerson("ZZH Asha Kulkarni", ["attendance.use"], "zzh-asha@example.com");
    F.meera = await mkPerson("ZZH Meera Joshi", ["attendance.use"], "zzh-meera@example.com");
    F.extra = await mkPerson("ZZH Extra Person", ["attendance.use"], "zzh-extra@example.com");
    const [floor] = await db.insert(H.teamMembers).values({ name: "ZZH Floor Operator" }).returning();
    F.floorId = floor.id;
    // One open enquiry owned by Asha's team member.
    const [source] = await db.insert(H.crmSources).values({ name: "ZZH source" }).returning();
    const [stage] = await db.insert(H.crmStages).values({ name: "ZZH stage" }).returning();
    await db.insert(H.leads).values({ leadNo: "ZZH/EN/1", fy: "2026-27", seq: 987001, title: "ZZH lead", companyName: "ZZH Company", contactName: "ZZH Contact", sourceId: source.id, stageId: stage.id, assignedTo: F.asha.teamMemberId });
  });
  afterAll(async () => {
    await cleanup();
    await pool.end();
  });

  async function freshHr() {
    hr.openFails = false;
    F.ws = await workspace();
    hr.store = F.ws.store;
    await hrEmployee(F.ws, "ZZH Asha Kulkarni", "ZZH-Asha@example.com"); // the same email in another case
    await hrEmployee(F.ws, "ZZH Meera Joshi", ""); // no email: matched by the name only one person has
    await hrEmployee(F.ws, "ZZH Ravi Only In Hr", "zzh-ravi@example.com"); // nobody in ERP
  }

  it("ties each employee to their ERP records and lists the ERP people HR Studio does not know once", async () => {
    await freshHr();
    as(F.admin);
    const hub = await Hub.loadHub(current!);
    expect(hub.hr.ok).toBe(true);
    const by = (n: string) => hub.people.find((p) => p.name === n)!;
    expect(by("ZZH Asha Kulkarni")).toMatchObject({ login: "yes", matchedBy: "email", openLeads: 1 });
    expect(by("ZZH Meera Joshi")).toMatchObject({ login: "yes", matchedBy: "name", openLeads: 0 });
    expect(by("ZZH Ravi Only In Hr")).toMatchObject({ login: "none", matchedBy: null, openLeads: null, openJobs: null, today: null, month: null });
    const names = hub.notInHr.filter((p) => p.name.startsWith("ZZH ")).map((p) => `${p.name}|${p.source}`);
    expect(names).toContain("ZZH Extra Person|login");
    expect(names).toContain("ZZH Floor Operator|team");
    expect(names.filter((n) => n.startsWith("ZZH Asha")).length + names.filter((n) => n.startsWith("ZZH Meera")).length).toBe(0);
    // each person appears once: a login and its team member are one person
    expect(names.filter((n) => n.startsWith("ZZH Extra")).length).toBe(1);
    const hrCard = hub.cards.find((c) => c.key === "hr")!;
    expect(hrCard.lines.find((l) => l.label === "Employees")?.value).toBe(3);
    expect(hub.cards.map((c) => c.key)).toEqual(expect.arrayContaining(["hr", "attendance", "crm", "planning"]));
  });

  it("a person marked 'Not an employee (keep out of HR)' is not offered as 'not in HR yet'; switching it off lists them again (Issue #90)", async () => {
    await freshHr();
    as(F.admin);
    const listed = async () => (await Hub.loadHub(current!)).notInHr.filter((p) => p.name.startsWith("ZZH ")).map((p) => p.name);
    // The Attendance card's four numbers (In office, Remote, On leave, Not in yet), and how many of those places the account is on today.
    const { todayBoard } = await import("@/lib/attendance/overview");
    const attendance = async () => (await Hub.loadHub(current!)).cards.find((c: { key: string }) => c.key === "attendance")!.lines.slice(0, 4).map((l: { value: number }) => l.value) as number[];
    const onBoard = async () => {
      const b = await todayBoard();
      return [b.inOffice, b.remote, b.onLeave, b.notIn].reduce((n, list) => n + list.filter((p) => p.id === F.extra.id).length, 0);
    };
    const total = (v: number[]) => v.reduce((a, b) => a + b, 0);
    const counted = await onBoard(); // 1 on a working day, 0 on a weekly off or a holiday
    const allBefore = total(await attendance());
    expect(await listed()).toContain("ZZH Extra Person");
    await db.update(H.appUsers).set({ keepOutOfHr: true }).where(eq(H.appUsers.id, F.extra.id));
    try {
      expect(total(await attendance()), "the Attendance numbers leave the account out").toBe(allBefore - counted);
      const names = await listed();
      expect(names, "not as a login, and their team member (the other half of the same person) is not listed on its own either").not.toContain("ZZH Extra Person");
      expect(names, "everyone else is still listed").toContain("ZZH Floor Operator");
    } finally {
      await db.update(H.appUsers).set({ keepOutOfHr: false }).where(eq(H.appUsers.id, F.extra.id));
    }
    expect(await listed()).toContain("ZZH Extra Person");
    expect(total(await attendance())).toBe(allBefore);
  });

  it("CRM and Planning numbers follow the viewer's own permissions", async () => {
    await freshHr();
    as(F.hrPerson); // Attendance admin without CRM or Planning
    const hub = await Hub.loadHub(current!);
    expect(hub.showCrm).toBe(false);
    expect(hub.showPlanning).toBe(false);
    expect(hub.cards.map((c) => c.key)).not.toContain("crm");
    expect(hub.cards.map((c) => c.key)).not.toContain("planning");
    expect(hub.people.every((p) => p.openLeads === null && p.openJobs === null && p.hoursThisMonth === null)).toBe(true);
  });

  it("HR Studio being down keeps the module numbers and says so", async () => {
    await freshHr();
    hr.openFails = true;
    as(F.admin);
    const hub = await Hub.loadHub(current!);
    hr.openFails = false;
    expect(hub.hr.ok).toBe(false);
    expect(hub.hr.ok ? "" : hub.hr.message).toMatch(/could not be reached/);
    expect(hub.people).toEqual([]);
    expect(hub.cards.map((c) => c.key)).toContain("attendance");
  });

  it("Add to HR Studio: only Attendance Admin and the ERP Admin; one employee, no login, no pay; never a second; a person without an email works", async () => {
    await freshHr();
    const before = (await employees(F.ws)).length;
    const input = { name: "ZZH Extra Person", email: "zzh-extra@example.com", phone: "9000000001", designation: "Technician", department: "Sales", joiningDate: "2026-12-01" };

    as(F.plain);
    expect(await Act.addErpPersonToHrStudioAction(input)).toMatchObject({ ok: false });
    as(null);
    expect(await Act.addErpPersonToHrStudioAction(input)).toMatchObject({ ok: false });
    expect((await employees(F.ws)).length).toBe(before);

    as(F.hrPerson);
    const added = await Act.addErpPersonToHrStudioAction(input);
    expect(added).toMatchObject({ ok: true });
    const list = await employees(F.ws);
    expect(list.length).toBe(before + 1);
    const e = list.find((x) => x.name === "ZZH Extra Person")!;
    expect(e).toMatchObject({ email: "zzh-extra@example.com", department: "Sales", role: "Technician", hireDate: "2026-12-01", contact: "9000000001" });
    expect(e.salary).toMatchObject({ basic: 0 });
    expect(Number((await F.ws.store.db.prepare("SELECT COUNT(*) AS n FROM users WHERE org_id=?").get(F.ws.orgId))!.n)).toBe(1); // only the owner: no login was made

    // pressed again (or by the Admin): already there, nothing new
    as(F.admin);
    const again = await Act.addErpPersonToHrStudioAction({ ...input, email: " ZZH-EXTRA@example.com " });
    expect(again).toMatchObject({ ok: true });
    expect(again.ok && again.message).toMatch(/already in HR Studio/);
    expect((await employees(F.ws)).length).toBe(before + 1);

    // a department HR Studio does not have is refused, and nothing is added
    const bad = await Act.addErpPersonToHrStudioAction({ ...input, name: "ZZH Someone Else", email: "zzh-else@example.com", department: "Moon Base" });
    expect(bad).toMatchObject({ ok: false });
    expect((await employees(F.ws)).length).toBe(before + 1);

    // a team member with no email: added by name, and the same name is not added twice
    const floor = { name: "ZZH Floor Operator", email: "", phone: "9000000002", designation: "Operator", department: "Operations", joiningDate: "" };
    expect(await Act.addErpPersonToHrStudioAction(floor)).toMatchObject({ ok: true });
    expect(await Act.addErpPersonToHrStudioAction(floor)).toMatchObject({ ok: true });
    const names = (await employees(F.ws)).filter((x) => x.name === "ZZH Floor Operator");
    expect(names.length).toBe(1);
    expect(names[0].hireDate).toMatch(/^\d{4}-\d{2}-\d{2}$/); // no date given: today

    // required fields
    expect(await Act.addErpPersonToHrStudioAction({ ...floor, name: "ZZH Nobody", phone: "" })).toMatchObject({ ok: false });
    // and now the overview no longer lists them as missing
    const hub = await Hub.loadHub(current!);
    const missing = hub.notInHr.map((p) => p.name);
    expect(missing).not.toContain("ZZH Extra Person");
    expect(missing).not.toContain("ZZH Floor Operator");
  });
});
