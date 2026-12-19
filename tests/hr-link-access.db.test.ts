/**
 * "Give ERP access to the people in HR Studio" (lib/hr-link/erp-access.ts and its action), against ERP1's real Postgres and Better Auth.
 *
 * What it proves: an Active employee with an email of their own gets a real sign-in (the temporary password works, must be changed, Staff role =
 * Attendance only); one without becomes an ERP person who cannot sign in; someone who already has an ERP record is not changed at all; people who
 * left are skipped; a second run makes nobody twice; a sign-in that fails leaves no half-made person; the action needs "users.manage" and
 * leaves a line in the Activity log; HR Studio being down creates nothing.
 *
 * Everything it creates is named "ZZA" / "zza-" and removed when it finishes (and at the start, if an earlier run was interrupted).
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as H from "@/db/schema";
import { readAccess } from "@/lib/auth/access";
import { createAuth } from "@/lib/auth/better-auth";
import { buildGrants, can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { AccessEmployee } from "@/lib/hr-link/access-rules";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const auth = createAuth(db);

let current: CurrentUser | null = null;
const hr = vi.hoisted(() => ({ store: null as unknown, openFails: false }));

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ db }));
vi.mock("@/lib/auth/server", () => ({ auth }));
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
type Person = typeof H.appUsers.$inferSelect;

let Core: typeof import("@/lib/hr-link/erp-access");
let Act: typeof import("@/lib/hr-link/access-actions");
let StoreCls: typeof import("@/lib/hrstudio/server/store").Store;
let WORKSPACE_SLUG: string;
let staffExisted = false;

const emp = (id: string, name: string, email = "", extra: Partial<AccessEmployee> = {}): AccessEmployee => ({ id, name, email, phone: "", status: "Active", ...extra });
let n = 0;
const temp = () => `test temporary password ${++n}`;

async function workspace(): Promise<{ store: Store; orgId: string; owner: Actor }> {
  const store = new StoreCls(":memory:");
  const owner: Actor = { id: randomUUID(), orgId: randomUUID(), name: "Owner", email: "owner@hr.example", accessRole: "owner", employeeId: null, mustChangePassword: false };
  await store.db
    .prepare("INSERT INTO organizations(id,slug,settings) VALUES(?,?,?)")
    .run(owner.orgId, WORKSPACE_SLUG, JSON.stringify({ name: "Test Co", departments: ["Operations"], leaveTypes: ["Casual Leave"], timezone: "Asia/Kolkata", currency: "INR" }));
  await store.db.prepare("INSERT INTO users(id,org_id,name,email,password_hash,role) VALUES(?,?,?,?,?,?)").run(owner.id, owner.orgId, owner.name, owner.email, "x", "owner");
  return { store, orgId: owner.orgId, owner };
}

async function cleanup() {
  await pool.query("delete from activity_log where summary like '%ZZA %'");
  await pool.query("delete from user_roles where user_id in (select id from app_users where full_name like 'ZZA %')");
  await pool.query("delete from user_roles where role_id in (select id from roles where name like 'ZZA %')");
  await pool.query("delete from role_permissions where role_id in (select id from roles where name like 'ZZA %')");
  await pool.query("delete from roles where name like 'ZZA %'");
  await pool.query("delete from auth_sessions where user_id in (select auth_user_id from app_users where full_name like 'ZZA %')");
  await pool.query("delete from auth_accounts where user_id in (select id from auth_users where email like 'zza-%')");
  await pool.query("delete from app_users where full_name like 'ZZA %'");
  await pool.query("delete from auth_users where email like 'zza-%'");
  await pool.query("delete from team_members where name like 'ZZA %'");
  if (!staffExisted) {
    await pool.query("delete from user_roles where role_id in (select id from roles where lower(name) = 'staff')");
    await pool.query("delete from role_permissions where role_id in (select id from roles where lower(name) = 'staff')");
    await pool.query("delete from roles where lower(name) = 'staff'");
  }
}

const counts = async () => ({
  team: Number((await pool.query("select count(*) from team_members where name like 'ZZA %'")).rows[0].count),
  users: Number((await pool.query("select count(*) from app_users where full_name like 'ZZA %'")).rows[0].count),
  accounts: Number((await pool.query("select count(*) from auth_users where email like 'zza-%'")).rows[0].count),
});

const userByName = async (name: string) => (await db.select().from(H.appUsers).where(eq(H.appUsers.fullName, name)))[0] as Person | undefined;

async function as(p: Person, permissions: string[]) {
  const grants = buildGrants([{ scopeOwnDepartments: false, permissions }], { allDepartments: true, departments: [] });
  current = { id: p.id, authUserId: "t", sessionId: "t", name: p.fullName, email: p.email ?? "", mobile: null, teamMemberId: p.teamMemberId, mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [], grants } as CurrentUser;
}

const F = {} as { admin: Person; existing: Person };

describe.skipIf(skip)("Give ERP access to the people in HR Studio", () => {
  beforeAll(async () => {
    Core = await import("@/lib/hr-link/erp-access");
    Act = await import("@/lib/hr-link/access-actions");
    StoreCls = (await import("@/lib/hrstudio/server/store")).Store;
    WORKSPACE_SLUG = (await import("@/lib/hrstudio/sso")).WORKSPACE_SLUG;
    staffExisted = Number((await pool.query("select count(*) from roles where lower(name) = 'staff'")).rows[0].count) > 0;
    await cleanup();
    const mk = async (name: string, email: string) => {
      const [tm] = await db.insert(H.teamMembers).values({ name, email }).returning();
      const [u] = await db.insert(H.appUsers).values({ teamMemberId: tm.id, fullName: name, email, canSignIn: true }).returning();
      return u;
    };
    F.admin = await mk("ZZA Admin", "zza-admin@example.com");
    F.existing = await mk("ZZA Existing Person", "zza-existing@example.com");
  });
  afterAll(async () => {
    await cleanup();
    await pool.end();
  });

  it("gives a sign-in to those with their own email, a name-only person to those without, and leaves existing people and leavers alone", async () => {
    const before = JSON.stringify(await userByName("ZZA Existing Person"));
    const employees = [
      emp("1", "ZZA Asha Signin", "ZZA-Asha@Example.com", { phone: "98220 12345" }),
      emp("2", "ZZA Ravi Nomail"),
      emp("3", "ZZA Existing Person", "ZZA-EXISTING@example.com"),
      emp("4", "ZZA Gone Person", "zza-gone@example.com", { status: "Resigned" }),
    ];
    const r = await Core.runErpAccess({ db, auth, makeTempPassword: temp }, employees);
    expect(r.created.map((c) => `${c.name}:${c.kind}`)).toEqual(["ZZA Asha Signin:signin", "ZZA Ravi Nomail:name-only"]);
    expect(r.alreadyThere).toBe(1);
    expect(r.skipped.map((s) => `${s.name}:${s.reason}`)).toEqual(["ZZA Gone Person:inactive"]);
    expect(r.failed).toEqual([]);
    expect(r.role).toBe("Staff");

    // the sign-in is real: the temporary password works, it must be changed, and the role is Attendance only
    const asha = (await userByName("ZZA Asha Signin"))!;
    const pw = r.created[0].tempPassword!;
    expect(pw).toMatch(/^test temporary password \d+$/);
    expect(asha).toMatchObject({ email: "zza-asha@example.com", mobile: "9822012345", canSignIn: true, mustChangePassword: true, allDepartments: true });
    expect(asha.authUserId).toBeTruthy();
    expect((await auth.api.signInEmail({ body: { email: "zza-asha@example.com", password: pw } })).user.email).toBe("zza-asha@example.com");
    const access = (await readAccess(db, asha.authUserId!))!;
    expect(access.roles.map((x) => x.name)).toEqual(["Staff"]);
    const cur = { grants: access.grants } as unknown as CurrentUser;
    expect(can(cur, "attendance.use")).toBe(true);
    for (const p of ["crm.view", "planning.view", "inventory.view", "settings.edit", "users.manage", "attendance.admin"] as const) expect(can(cur, p), p).toBe(false);
    const staff = await pool.query("select rp.permission from roles r join role_permissions rp on rp.role_id = r.id where lower(r.name) = 'staff'");
    expect(staff.rows.map((x) => x.permission)).toEqual(["attendance.use"]);
    // she is in the people master the other modules read
    const [tm] = await db.select().from(H.teamMembers).where(eq(H.teamMembers.id, asha.teamMemberId));
    expect(tm).toMatchObject({ name: "ZZA Asha Signin", email: "zza-asha@example.com", isActive: true });

    // the person without an email cannot sign in and has no roles; nothing was invented for them
    const ravi = (await userByName("ZZA Ravi Nomail"))!;
    expect(ravi).toMatchObject({ email: null, canSignIn: false, authUserId: null });
    expect(r.created[1].tempPassword).toBeNull();
    expect(await pool.query("select 1 from user_roles where user_id = $1", [ravi.id]).then((x) => x.rowCount)).toBe(0);
    expect((await db.select().from(H.teamMembers).where(eq(H.teamMembers.id, ravi.teamMemberId)))[0]).toMatchObject({ name: "ZZA Ravi Nomail", email: null });

    // someone already in ERP is not touched; a leaver got nothing
    expect(JSON.stringify(await userByName("ZZA Existing Person"))).toBe(before);
    expect(await userByName("ZZA Gone Person")).toBeUndefined();
  });

  it("a second run makes nobody twice", async () => {
    const before = await counts();
    const employees = [emp("1", "ZZA Asha Signin", "zza-asha@example.com"), emp("2", "ZZA Ravi Nomail"), emp("3", "ZZA Existing Person", "zza-existing@example.com")];
    const r = await Core.runErpAccess({ db, auth, makeTempPassword: temp }, employees);
    expect(r.created).toEqual([]);
    expect(r.alreadyThere).toBe(3);
    expect(await counts()).toEqual(before);
  });

  it("a sign-in that cannot be made leaves no half-made person, and the next try starts clean", async () => {
    const before = await counts();
    const employees = [emp("1", "ZZA Fail Case", "zza-fail@example.com"), emp("2", "ZZA After Fail", "zza-after@example.com")];
    const bad = await Core.runErpAccess({ db, auth, makeTempPassword: () => { throw new Error("no password could be made"); } }, employees);
    expect(bad.created).toEqual([]);
    expect(bad.failed.map((f) => f.name)).toEqual(["ZZA Fail Case", "ZZA After Fail"]);
    expect(await counts()).toEqual(before);
    const good = await Core.runErpAccess({ db, auth, makeTempPassword: temp }, employees);
    expect(good.created.map((c) => c.name)).toEqual(["ZZA Fail Case", "ZZA After Fail"]);
  });

  it("an email that a sign-in account already holds (without an ERP person) is skipped, not half-created", async () => {
    await auth.api.createUser({ body: { email: "zza-orphan@example.com", password: "orphan test password 1", name: "ZZA Orphan Account" } });
    const before = await counts();
    const r = await Core.runErpAccess({ db, auth, makeTempPassword: temp }, [emp("1", "ZZA Orphan Person", "zza-orphan@example.com")]);
    expect(r.created).toEqual([]);
    expect(r.skipped.map((s) => s.reason)).toEqual(["email-in-use"]);
    expect((await counts()).team).toBe(before.team);
  });

  it("the action needs users.manage, makes people for HR Studio's employees, and leaves Activity log lines", async () => {
    StoreCls = (await import("@/lib/hrstudio/server/store")).Store;
    const ws = await workspace();
    hr.store = ws.store;
    const save = (name: string, email: string, status = "Active") =>
      ws.store.save(ws.owner, "employees", { name, email, avatar: "", department: "Operations", role: "Staff", status, contact: "98220 11111", hireDate: "2020-01-06", salary: { basic: 20000, hra: 0, allowances: 0, deductions: 0 } });
    await save("ZZA Action Signin", "zza-action@example.com");
    await save("ZZA Action Nomail", "");
    await save("ZZA Action Left", "zza-left@example.com", "Resigned");

    // HR (Attendance admin) alone may not create sign-ins
    await as(F.admin, ["attendance.admin", "attendance.use"]);
    const before = await counts();
    expect(await Act.giveErpAccessAction()).toMatchObject({ ok: false });
    expect(await counts()).toEqual(before);
    current = null;
    expect(await Act.giveErpAccessAction()).toMatchObject({ ok: false });
    expect(await counts()).toEqual(before);

    // HR Studio down: nothing is created
    await as(F.admin, ["users.manage", "attendance.use"]);
    hr.openFails = true;
    expect(await Act.giveErpAccessAction()).toMatchObject({ ok: false });
    hr.openFails = false;
    expect(await counts()).toEqual(before);

    const r = await Act.giveErpAccessAction();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.created.map((c) => `${c.name}:${c.kind}`).sort()).toEqual(["ZZA Action Nomail:name-only", "ZZA Action Signin:signin"]);
    expect(r.data.skipped.map((s) => s.name)).toEqual(["ZZA Action Left"]);
    const log = await pool.query("select summary from activity_log where summary like 'Added ZZA Action%' order by summary");
    expect(log.rows.map((x) => x.summary)).toEqual(["Added ZZA Action Nomail from HR Studio (name only)", "Added ZZA Action Signin from HR Studio (can sign in, Staff role)"]);
    expect(JSON.stringify(log.rows)).not.toMatch(/password|Mango|temporary/i);

    // pressing it again finds nothing to do
    const again = await Act.giveErpAccessAction();
    expect(again.ok && again.data.created).toEqual([]);

    // the overview's numbers say the same, and need no secret
    const Hub = await import("@/lib/hr-link/hub");
    const hub = await Hub.loadHub(current!);
    expect(hub.access).toMatchObject({ canCreate: true, signIn: 0, nameOnly: 0 });
    expect(hub.access!.skipped.map((s) => s.name)).toContain("ZZA Action Left");
    await as(F.admin, ["attendance.admin", "attendance.use"]);
    expect((await Hub.loadHub(current!)).access?.canCreate).toBe(false);
  });
});
