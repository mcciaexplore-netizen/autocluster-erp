/**
 * The Attendance -> HR Studio link (lib/hr-link), integration test: ERP1's real Postgres for Attendance and the Activity log, and a real HR
 * Studio store (its own Store class over an in-memory SQLite, HR Studio's own functions: store.save, attendanceData, leaveDetails) for the
 * other side. Only the opening of HR Studio's store is replaced (lib/hr-link/hr-store.ts), so each case controls which HR Studio exists.
 *
 * What it proves: a finished day and an approved leave arrive in HR Studio once (second run: nothing new; a changed day updates the same
 * record; a cancelled leave goes away); the person is matched by email, any case, and only when Active; no match, no email, an inactive
 * employee, an overlap, a missing workspace, a module switched off, a store that is down, and a refused leave are all skipped, with one
 * Activity log line per quiet period and never an HR Studio employee, workspace or account created; the real Attendance actions
 * (check-out, approving a regularization, approving and cancelling a leave) still succeed when HR Studio is broken; the retry (backfill)
 * is idempotent and a dry run writes nothing.
 *
 * Everything it creates in ERP1 belongs to a team member named "ZZH ..." and is removed at the end (and at the start, if an earlier run was interrupted).
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, eq, gt, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as H from "@/db/schema";
import * as T from "@/db/schema-attendance";
import { DEFAULT_SETTINGS } from "@/lib/attendance/settings";
import { addDays, istDay, istMoment } from "@/lib/attendance/time";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

/** The HR Studio the link will open, and the things the cases switch. */
const hr = vi.hoisted(() => ({ store: null as unknown, openFails: false, afterThrows: false, queue: [] as Promise<unknown>[] }));

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => null }));
vi.mock("@/db", () => ({ db }));
// after() runs the work at once and remembers it, so a case can wait for it (in the app it starts when the answer has gone).
vi.mock("next/server", () => ({ connection: async () => {}, after: (work: () => Promise<unknown>) => {
    if (hr.afterThrows) throw new Error("after() was called outside a request scope");
    hr.queue.push(Promise.resolve().then(work));
  },
}));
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

const OFFICE_IP = "203.0.113.88";
let M: {
  sync: typeof import("@/lib/hr-link/attendance-sync");
  leave: typeof import("@/lib/hr-link/leave-sync");
  back: typeof import("@/lib/hr-link/backfill");
  trace: typeof import("@/lib/hr-link/trace");
  CI: typeof import("@/lib/attendance/checkin");
  LV: typeof import("@/lib/attendance/leave");
  AP: typeof import("@/lib/attendance/approvals");
  cfg: typeof import("@/lib/attendance/config");
  Store: typeof import("@/lib/hrstudio/server/store").Store;
  SOURCE: string;
  WORKSPACE_SLUG: string;
  DEMO_SLUG: string;
};

// ── HR Studio side: a workspace the way HR Studio makes one, and employees saved through its own store ─────────────────────────────────
interface Ws {
  store: Store;
  orgId: string;
  owner: Actor;
}
async function workspace(slug: string, opts: { leaveTypes?: string[]; suite?: Rec } = {}): Promise<Ws> {
  const store = new M.Store(":memory:");
  const owner: Actor = { id: randomUUID(), orgId: randomUUID(), name: "Owner", email: "owner@hr.example", accessRole: "owner", employeeId: null, mustChangePassword: false };
  await store.db
    .prepare("INSERT INTO organizations(id,slug,settings) VALUES(?,?,?)")
    .run(owner.orgId, slug, JSON.stringify({ name: "Test Co", departments: ["Operations", "HR"], leaveTypes: opts.leaveTypes ?? ["Casual Leave", "Sick Leave"], timezone: "Asia/Kolkata", currency: "INR", ...(opts.suite ? { suite: opts.suite } : {}) }));
  await store.db.prepare("INSERT INTO users(id,org_id,name,email,password_hash,role) VALUES(?,?,?,?,?,?)").run(owner.id, owner.orgId, owner.name, owner.email, "x", "owner");
  return { store, orgId: owner.orgId, owner };
}
async function employee(ws: Ws, name: string, email: string, status = "Active"): Promise<Rec> {
  return ws.store.save(ws.owner, "employees", { name, email, avatar: "", department: "Operations", role: "Staff", status, contact: "", hireDate: "2020-01-06", salary: { basic: 20000, hra: 0, allowances: 0, deductions: 0 } });
}
const records = (ws: Ws, kind: string) => ws.store.list(ws.orgId, kind as never) as Promise<Rec[]>;

// ── ERP side ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
let seq = 0;
let startLog = 0;
let savedSettings: typeof T.settings.$inferSelect | undefined;
let HRBOSS: { id: string; name: string; hr: true };
let CL: { id: string };
let PL: { id: string };
let memberRoleId: number;

async function person(name: string, email: string | null | undefined = undefined): Promise<Person> {
  const n = ++seq;
  const [tm] = await db.insert(H.teamMembers).values({ name: `ZZH ${name} ${n}` }).returning();
  const [u] = await db
    .insert(H.appUsers)
    .values({ teamMemberId: tm.id, fullName: name, email: email === undefined ? `zzh-${n}-${randomUUID().slice(0, 6)}@example.com` : email, canSignIn: true })
    .returning();
  await db.insert(H.userRoles).values({ userId: u.id, roleId: memberRoleId });
  return u;
}
/** A finished day, written straight into Attendance (as check-out or an approved correction leaves it). */
async function day(userId: string, date: string, inMin = 9 * 60 + 30, outMin = 18 * 60) {
  const [row] = await db
    .insert(T.attendance)
    .values({ userId, date, checkInTime: istMoment(date, inMin), checkOutTime: istMoment(date, outMin), checkInMethod: "manual", checkOutMethod: "manual", status: "present" })
    .returning();
  return row;
}
async function leaveRow(userId: string, typeId: string, startDate: string, endDate: string, extra: Partial<typeof T.leaveRequests.$inferInsert> = {}) {
  const days = Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000) + 1;
  const [row] = await db
    .insert(T.leaveRequests)
    .values({ userId, leaveTypeId: typeId, startDate, endDate, halfDay: "none", daysCount: days, status: "approved", reason: "Family function", ...extra })
    .returning();
  return row;
}
const skippedLines = async (personId?: string) =>
  (await db.select().from(H.activityLog).where(and(gt(H.activityLog.id, startLog), eq(H.activityLog.action, "HR Studio sync skipped")))).filter((r) => !personId || r.onBehalfOfUserId === personId);
const waitForSync = async () => {
  const done = await Promise.allSettled(hr.queue.splice(0));
  return done.every((d) => d.status === "fulfilled");
};

/** Days well apart, so cases never touch each other's rows. */
let dayCursor = 0;
const freshDay = () => addDays(istDay(), -(10 + ++dayCursor));
let leaveCursor = 0;
/** A Monday to Wednesday in 2027, a new week for every case. */
const freshLeave = () => {
  const start = addDays("2027-03-01", 7 * ++leaveCursor);
  return { start, end: addDays(start, 2) };
};

async function cleanup() {
  // The people are found through their team member ("ZZH ..."), because most of them have a real-looking email (the link matches on it).
  const members = (await db.select({ id: H.teamMembers.id }).from(H.teamMembers).where(like(H.teamMembers.name, "ZZH %"))).map((m) => m.id);
  const people = members.length ? (await db.select({ id: H.appUsers.id }).from(H.appUsers).where(inArray(H.appUsers.teamMemberId, members))).map((u) => u.id) : [];
  if (people.length) {
    for (const t of [T.attendance, T.leaveRequests, T.leaveBalances, T.leaveAdjustments, T.regularizationRequests, T.timeLogs, T.timesheets, T.userProfiles]) {
      await db.delete(t).where(inArray((t as typeof T.attendance).userId, people));
    }
    await db.delete(T.hrNotifications).where(inArray(T.hrNotifications.userId, people));
    await db.delete(H.activityLog).where(inArray(H.activityLog.onBehalfOfUserId, people));
    await db.delete(H.activityLog).where(inArray(H.activityLog.userId, people));
  }
  if (startLog) await db.delete(H.activityLog).where(and(gt(H.activityLog.id, startLog), eq(H.activityLog.area, "Attendance"), inArray(H.activityLog.action, ["HR Studio sync skipped", "HR Studio sync run"])));
  if (people.length) await db.delete(H.appUsers).where(inArray(H.appUsers.id, people)); // user_roles go with them
  await db.delete(H.teamMembers).where(like(H.teamMembers.name, "ZZH %"));
  await db.delete(H.roles).where(like(H.roles.name, "ZZH %"));
}

describe.skipIf(skip)("Attendance -> HR Studio link", () => {
  beforeAll(async () => {
    delete process.env.DEMO_MODE;
    delete process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.SMTP_HOST;
    M = {
      sync: await import("@/lib/hr-link/attendance-sync"),
      leave: await import("@/lib/hr-link/leave-sync"),
      back: await import("@/lib/hr-link/backfill"),
      trace: await import("@/lib/hr-link/trace"),
      CI: await import("@/lib/attendance/checkin"),
      LV: await import("@/lib/attendance/leave"),
      AP: await import("@/lib/attendance/approvals"),
      cfg: await import("@/lib/attendance/config"),
      Store: (await import("@/lib/hrstudio/server/store")).Store,
      SOURCE: (await import("@/lib/hr-link/rules")).SOURCE,
      WORKSPACE_SLUG: (await import("@/lib/hrstudio/sso")).WORKSPACE_SLUG,
      DEMO_SLUG: (await import("@/lib/hrstudio/server/demo-access")).DEMO_SLUG,
    };
    // The seeds (default shift, four leave types) come from the module's SQL file, as in the Attendance test.
    await pool.query(fs.readFileSync(path.resolve(__dirname, "../drizzle/attendance/0001_attendance.sql"), "utf8"));
    [savedSettings] = await db.select().from(T.settings).where(eq(T.settings.key, "config"));
    startLog = (await db.select({ id: H.activityLog.id }).from(H.activityLog).orderBy(H.activityLog.id)).at(-1)?.id ?? 0;
    await cleanup();
    await M.cfg.saveSettings(randomUUID(), { ...DEFAULT_SETTINGS, officeIps: [OFFICE_IP], goLiveDate: addDays(istDay(), -90), firstEnabledOn: istDay() });
    const [role] = await db.insert(H.roles).values({ name: "ZZH Member" }).returning();
    memberRoleId = role.id;
    await db.insert(H.rolePermissions).values({ roleId: role.id, permission: "attendance.use" });
    const [hrRole] = await db.insert(H.roles).values({ name: "ZZH HR" }).returning();
    await db.insert(H.rolePermissions).values({ roleId: hrRole.id, permission: "attendance.admin" });
    const boss = await person("Hema Boss");
    await db.insert(H.userRoles).values({ userId: boss.id, roleId: hrRole.id });
    HRBOSS = { id: boss.id, name: boss.fullName, hr: true };
    const types = await M.LV.listLeaveTypes();
    CL = types.find((t) => t.name === "Casual Leave")!;
    PL = types.find((t) => t.name === "Privileged Leave")!;
  }, 120_000);

  beforeEach(async () => {
    hr.openFails = false;
    hr.afterThrows = false;
    hr.queue.length = 0;
    delete process.env.DEMO_MODE;
  });

  afterAll(async () => {
    try {
      await cleanup();
      if (savedSettings) await db.insert(T.settings).values(savedSettings).onConflictDoUpdate({ target: T.settings.key, set: { value: savedSettings.value } });
    } finally {
      await pool.end();
    }
  }, 60_000);

  // ── Days ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  describe("attendance days", () => {
    it("sends a finished day once: source, externalId, the employee, the day and the times in the company's time zone", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      const emp = await employee(ws, "Amit Patil", "amit.patil@demo.example");
      const u = await person("Amit Patil", "amit.patil@demo.example");
      const date = freshDay();
      const row = await day(u.id, date);
      const [o] = await M.sync.syncAttendance({ id: row.id });
      expect(o).toMatchObject({ state: "created", kind: "attendance", sourceId: row.id });
      const list = await records(ws, "attendance");
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ employeeId: emp.id, employeeName: "Amit Patil", date, source: M.SOURCE, externalId: `att:${row.id}` });
      expect(list[0].checkInAt).toBe(istMoment(date, 9 * 60 + 30).toISOString());
      expect(list[0].checkOutAt).toBe(istMoment(date, 18 * 60).toISOString());
      expect(list[0].checkIn).toBe("09:30");
      expect(list[0].checkOut).toBe("18:00");
    });

    it("a second run changes nothing and makes no duplicate (same record, same version)", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Bina Rao", "bina.rao@demo.example");
      const u = await person("Bina Rao", "bina.rao@demo.example");
      const row = await day(u.id, freshDay());
      await M.sync.syncAttendance({ id: row.id });
      const [first] = await records(ws, "attendance");
      const again = await M.sync.syncAttendance({ id: row.id });
      expect(again[0].state).toBe("unchanged");
      const list = await records(ws, "attendance");
      expect(list).toHaveLength(1);
      expect(list[0].id).toBe(first.id);
      expect(list[0].version).toBe(first.version);
    });

    it("a changed day (HR corrected the times) updates the same HR Studio record", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Chetan Das", "chetan.das@demo.example");
      const u = await person("Chetan Das", "chetan.das@demo.example");
      const date = freshDay();
      const row = await day(u.id, date);
      await M.sync.syncAttendance({ id: row.id });
      const [first] = await records(ws, "attendance");
      await db.update(T.attendance).set({ checkOutTime: istMoment(date, 19 * 60) }).where(eq(T.attendance.id, row.id));
      const [o] = await M.sync.syncAttendance({ userId: u.id, date });
      expect(o.state).toBe("updated");
      const list = await records(ws, "attendance");
      expect(list).toHaveLength(1);
      expect(list[0].id).toBe(first.id);
      expect(list[0].checkOut).toBe("19:00");
      expect(list[0].version).toBeGreaterThan(first.version);
    });

    it("matches the email in any letter case, with spaces around it", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Deepa Nair", "deepa.nair@demo.example");
      const u = await person("Deepa Nair", " Deepa.NAIR@Demo.Example ");
      const [o] = await M.sync.syncAttendance({ id: (await day(u.id, freshDay())).id });
      expect(o.state).toBe("created");
    });

    it("an open day (no check-out) is not sent", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Esha Gill", "esha.gill@demo.example");
      const u = await person("Esha Gill", "esha.gill@demo.example");
      const date = freshDay();
      const [row] = await db.insert(T.attendance).values({ userId: u.id, date, checkInTime: istMoment(date, 9 * 60), checkInMethod: "manual", status: "present" }).returning();
      const [o] = await M.sync.syncAttendance({ id: row.id });
      expect(o.state).toBe("not-complete");
      expect(await records(ws, "attendance")).toHaveLength(0);
      expect(await skippedLines(u.id)).toHaveLength(0);
    });

    it("no matching employee: skipped, nothing written, no employee created, one line in the Activity log, and a repeat does not add another", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Someone Else", "someone.else@demo.example");
      const before = (await records(ws, "employees")).length;
      const u = await person("Farhan Khan", "farhan.khan@demo.example");
      const rows = [await day(u.id, freshDay()), await day(u.id, freshDay())];
      const out = await M.sync.pushDays(rows);
      expect(out.map((o) => o.state + ":" + o.reason)).toEqual(["skipped:no-employee", "skipped:no-employee"]);
      expect(await records(ws, "attendance")).toHaveLength(0);
      expect((await records(ws, "employees")).length).toBe(before);
      const lines = await skippedLines(u.id);
      expect(lines).toHaveLength(1); // two days, one person, one line
      expect(lines[0]).toMatchObject({ area: "Attendance", action: "HR Studio sync skipped", userId: null });
      expect(lines[0].summary).toContain("Farhan Khan");
      expect(lines[0].summary).toContain("farhan.khan@demo.example");
      await M.sync.pushDays(rows);
      expect(await skippedLines(u.id)).toHaveLength(1);
    });

    it("a person with no email in ERP1: skipped and traced", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      const u = await person("Gauri Mehta", null);
      const [o] = await M.sync.syncAttendance({ id: (await day(u.id, freshDay())).id });
      expect(o).toMatchObject({ state: "skipped", reason: "no-email" });
      expect(await skippedLines(u.id)).toHaveLength(1);
    });

    it("employees with no email in HR Studio are never matched or touched: people with a blank email are skipped, two such employees coexist, the person with an email still syncs to their own", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      // HR Studio allows an employee without an email, and many of them (only a given email must be unique).
      const none1 = await employee(ws, "Nikita Rao", "");
      const none2 = await employee(ws, "Omkar Rane", "");
      const mine = await employee(ws, "Pooja Sen", "pooja.sen@demo.example");
      await expect(employee(ws, "Pooja Again", "POOJA.sen@demo.example")).rejects.toThrow(); // the same given email is still refused
      expect(await records(ws, "employees")).toHaveLength(3);
      const blank = await person("Nikita Rao", "");
      const spaces = await person("Omkar Rane", "   ");
      const nobody = await person("Quinn Roy", null);
      const withMail = await person("Pooja Sen", "pooja.sen@demo.example");
      const out = await M.sync.pushDays([await day(blank.id, freshDay()), await day(spaces.id, freshDay()), await day(nobody.id, freshDay()), await day(withMail.id, freshDay())]);
      expect(out.map((o) => o.state + ":" + (o.reason ?? ""))).toEqual(["skipped:no-email", "skipped:no-email", "skipped:no-email", "created:"]);
      const synced = await records(ws, "attendance");
      expect(synced).toHaveLength(1);
      expect(synced[0].employeeId).toBe(mine.id);
      const now = await records(ws, "employees");
      for (const e of [none1, none2, mine]) expect(now.find((x) => x.id === e.id)).toMatchObject({ version: e.version, email: e.email });
      // the same for leave
      const { start, end } = freshLeave();
      const l1 = await leaveRow(blank.id, CL.id, start, end);
      expect((await M.leave.syncLeave(l1.id))[0]).toMatchObject({ state: "skipped", reason: "no-email" });
      expect(await records(ws, "leaves")).toHaveLength(0);
      // and for the retry script: nothing is sent for the blank-email person and no employee is made
      const back = await M.back.backfillHrLink({ userId: blank.id });
      expect(back.counts).toMatchObject({ "no-email": 2 });
      expect(await records(ws, "employees")).toHaveLength(3);
      expect(await records(ws, "attendance")).toHaveLength(1);
    });

    it("an inactive HR Studio employee: skipped, nothing written, the employee unchanged", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      const emp = await employee(ws, "Harsh Vyas", "harsh.vyas@demo.example", "Inactive");
      const u = await person("Harsh Vyas", "harsh.vyas@demo.example");
      const [o] = await M.sync.syncAttendance({ id: (await day(u.id, freshDay())).id });
      expect(o).toMatchObject({ state: "skipped", reason: "inactive-employee" });
      expect(await records(ws, "attendance")).toHaveLength(0);
      expect((await records(ws, "employees")).find((e) => e.id === emp.id)).toMatchObject({ status: "Inactive", version: emp.version });
      expect(await skippedLines(u.id)).toHaveLength(1);
    });

    it("overlapping a record HR Studio already has: skipped, that record untouched, nothing else added", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      const emp = await employee(ws, "Isha Jain", "isha.jain@demo.example");
      const u = await person("Isha Jain", "isha.jain@demo.example");
      const date = freshDay();
      // HR typed this period in HR Studio by hand (the way HR Studio's own attendance screen does).
      const { attendanceData } = await import("@/lib/hrstudio/server/suite-records");
      const manual = await ws.store.save(ws.owner, "attendance", await attendanceData(ws.store, ws.owner, { employeeId: emp.id, employeeName: "Isha Jain", checkInAt: istMoment(date, 9 * 60).toISOString(), checkOutAt: istMoment(date, 13 * 60).toISOString() }));
      const [o] = await M.sync.syncAttendance({ id: (await day(u.id, date, 9 * 60 + 30, 18 * 60)).id });
      expect(o).toMatchObject({ state: "skipped", reason: "overlap" });
      const list = await records(ws, "attendance");
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: manual.id, version: manual.version, checkOut: "13:00" });
      expect(list[0].source).not.toBe(M.SOURCE);
      expect(await skippedLines(u.id)).toHaveLength(1);
    });

    it("a period longer than 24 hours, or not yet over, is refused by HR Studio's own rule and skipped", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Jay Kapoor", "jay.kapoor@demo.example");
      const u = await person("Jay Kapoor", "jay.kapoor@demo.example");
      const date = freshDay();
      const [long] = await db.insert(T.attendance).values({ userId: u.id, date, checkInTime: istMoment(date, 9 * 60), checkOutTime: istMoment(addDays(date, 2), 9 * 60), checkInMethod: "manual", status: "present" }).returning();
      const today = istDay();
      const [future] = await db.insert(T.attendance).values({ userId: u.id, date: today, checkInTime: new Date(Date.now() - 3600000), checkOutTime: new Date(Date.now() + 3600000), checkInMethod: "manual", status: "present" }).returning();
      const out = await M.sync.pushDays([long, future]);
      expect(out.map((o) => o.reason)).toEqual(["invalid-period", "invalid-period"]);
      expect(await records(ws, "attendance")).toHaveLength(0);
    });

    it("a record that carries this day's externalId but belongs to someone else is never overwritten", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      const other = await employee(ws, "Kiran Lal", "kiran.lal@demo.example");
      await employee(ws, "Leena Mody", "leena.mody@demo.example");
      const u = await person("Leena Mody", "leena.mody@demo.example");
      const date = freshDay();
      const row = await day(u.id, date);
      const { attendanceData } = await import("@/lib/hrstudio/server/suite-records");
      const planted = await ws.store.save(ws.owner, "attendance", { ...(await attendanceData(ws.store, ws.owner, { employeeId: other.id, employeeName: "Kiran Lal", checkInAt: istMoment(date, 9 * 60).toISOString(), checkOutAt: istMoment(date, 17 * 60).toISOString() })), source: M.SOURCE, externalId: `att:${row.id}` });
      const [o] = await M.sync.syncAttendance({ id: row.id });
      expect(o).toMatchObject({ state: "skipped", reason: "other-employee" });
      expect((await records(ws, "attendance")).find((r) => r.id === planted.id)).toMatchObject({ employeeId: other.id, version: planted.version });
    });

    it("no HR Studio workspace for the company: skipped, and none is created", async () => {
      const empty = new M.Store(":memory:");
      hr.store = empty;
      const u = await person("Mira Sen", "mira.sen@demo.example");
      const [o] = await M.sync.syncAttendance({ id: (await day(u.id, freshDay())).id });
      expect(o).toMatchObject({ state: "skipped", reason: "no-workspace" });
      expect(Number((await empty.db.prepare("SELECT COUNT(*) AS n FROM organizations").get())?.n)).toBe(0);
      expect(Number((await empty.db.prepare("SELECT COUNT(*) AS n FROM users").get())?.n)).toBe(0);
      const lines = (await skippedLines()).filter((l) => l.entityType === "hr-studio" && l.entityId === "no-workspace");
      expect(lines.length).toBe(1);
    });

    it("a workspace with another code (not this company's) is not used", async () => {
      const ws = await workspace("some-other-company");
      hr.store = ws.store;
      await employee(ws, "Nikhil Pai", "nikhil.pai@demo.example");
      const u = await person("Nikhil Pai", "nikhil.pai@demo.example");
      const [o] = await M.sync.syncAttendance({ id: (await day(u.id, freshDay())).id });
      expect(o).toMatchObject({ state: "skipped", reason: "no-workspace" });
      expect(await records(ws, "attendance")).toHaveLength(0);
    });

    it("the Attendance and leave module switched off in HR Studio: skipped", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG, { suite: { enabledModules: ["employees", "payroll"] } });
      hr.store = ws.store;
      await employee(ws, "Om Prasad", "om.prasad@demo.example");
      const u = await person("Om Prasad", "om.prasad@demo.example");
      const [o] = await M.sync.syncAttendance({ id: (await day(u.id, freshDay())).id });
      expect(o).toMatchObject({ state: "skipped", reason: "module-off" });
      expect(await records(ws, "attendance")).toHaveLength(0);
    });

    it("HR Studio's database cannot be opened: skipped, traced once, and the next days of the batch also get an outcome", async () => {
      hr.openFails = true;
      const u = await person("Pooja Rane", "pooja.rane@demo.example");
      const rows = [await day(u.id, freshDay()), await day(u.id, freshDay())];
      const out = await M.sync.pushDays(rows);
      expect(out.map((o) => o.reason)).toEqual(["store-unavailable", "store-unavailable"]);
      expect((await skippedLines()).filter((l) => l.entityId === "store-unavailable")).toHaveLength(1);
    });

    it("an error while saving one day is skipped and traced, and the other days in the batch still go through", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Qasim Ali", "qasim.ali@demo.example");
      const u = await person("Qasim Ali", "qasim.ali@demo.example");
      const rows = [await day(u.id, freshDay()), await day(u.id, freshDay())];
      const realSave = ws.store.save.bind(ws.store);
      let calls = 0;
      ws.store.save = (async (...args: Parameters<Store["save"]>) => {
        if (++calls === 1) throw new Error("disk full");
        return realSave(...args);
      }) as Store["save"];
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const out = await M.sync.pushDays(rows);
      spy.mockRestore();
      expect(out.map((o) => o.state)).toEqual(["skipped", "created"]);
      expect(out[0].reason).toBe("error");
      expect(await records(ws, "attendance")).toHaveLength(1);
      expect((await skippedLines(u.id)).some((l) => (l.data as Rec).reason === "error")).toBe(true);
    });

    it("the demo site sends to the demo workspace when it exists, and to the company workspace otherwise", async () => {
      process.env.DEMO_MODE = "true";
      const demo = await workspace(M.DEMO_SLUG);
      hr.store = demo.store;
      await employee(demo, "Rina Das", "rina.das@demo.example");
      const u = await person("Rina Das", "rina.das@demo.example");
      expect((await M.sync.syncAttendance({ id: (await day(u.id, freshDay())).id }))[0].state).toBe("created");
      expect(await records(demo, "attendance")).toHaveLength(1);
      // Demo site, but only the company workspace exists: that one is used.
      const company = await workspace(M.WORKSPACE_SLUG);
      hr.store = company.store;
      await employee(company, "Rina Das", "rina.das@demo.example");
      expect((await M.sync.syncAttendance({ id: (await day(u.id, freshDay())).id }))[0].state).toBe("created");
      expect(await records(company, "attendance")).toHaveLength(1);
      // Not the demo site: the demo workspace is ignored.
      delete process.env.DEMO_MODE;
      hr.store = demo.store;
      expect((await M.sync.syncAttendance({ id: (await day(u.id, freshDay())).id }))[0].reason).toBe("no-workspace");
    });
  });

  // ── The Attendance actions themselves ──────────────────────────────────────────────────────────────────────────────────────────────
  describe("the Attendance actions", () => {
    it("check-out: the real action succeeds, and the day reaches HR Studio after it", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Sana Qureshi", "sana.qureshi@demo.example");
      const u = await person("Sana Qureshi", "sana.qureshi@demo.example");
      const today = istDay();
      // Checked in 8 hours ago (the shift's 7.5 hours are worked), so the check-out is allowed whatever time the test runs.
      const [row] = await db.insert(T.attendance).values({ userId: u.id, date: today, checkInTime: new Date(Date.now() - 8 * 3600000), checkInMethod: "ip", status: "present" }).returning();
      const msg = await M.CI.checkOut(u.id, { ip: OFFICE_IP, position: null });
      expect(msg.message).toMatch(/^Checked out/);
      expect(await waitForSync()).toBe(true);
      const list = await records(ws, "attendance");
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ externalId: `att:${row.id}`, source: M.SOURCE });
    });

    it("check-out: with HR Studio down the action still succeeds and the queued sync neither throws nor leaves the day half done", async () => {
      hr.openFails = true;
      const u = await person("Tara Bhat", "tara.bhat@demo.example");
      const today = istDay();
      await db.insert(T.attendance).values({ userId: u.id, date: today, checkInTime: new Date(Date.now() - 8 * 3600000), checkInMethod: "ip", status: "present" });
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const msg = await M.CI.checkOut(u.id, { ip: OFFICE_IP, position: null });
      expect(msg.message).toMatch(/^Checked out/);
      expect(await waitForSync()).toBe(true);
      spy.mockRestore();
      const [saved] = await db.select().from(T.attendance).where(and(eq(T.attendance.userId, u.id), eq(T.attendance.date, today)));
      expect(saved.checkOutTime).not.toBeNull();
    });

    it("check-out: outside a web request (no after(), as in a script or the Attendance tests) scheduling is a silent no-op and the action is unaffected", async () => {
      hr.afterThrows = true;
      const u = await person("Ujwal Kale", "ujwal.kale@demo.example");
      const today = istDay();
      await db.insert(T.attendance).values({ userId: u.id, date: today, checkInTime: new Date(Date.now() - 8 * 3600000), checkInMethod: "ip", status: "present" });
      const msg = await M.CI.checkOut(u.id, { ip: OFFICE_IP, position: null });
      expect(msg.message).toMatch(/^Checked out/);
      expect(hr.queue).toHaveLength(0);
    });

    it("regularization: approving a correction passes the corrected day on; the action succeeds", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Uday Shetty", "uday.shetty@demo.example");
      const u = await person("Uday Shetty", "uday.shetty@demo.example");
      const date = freshDay();
      const [req] = await db.insert(T.regularizationRequests).values({ userId: u.id, date, missed: "both", requestedCheckin: "09:15", requestedCheckout: "17:45", reason: "Forgot to punch", approverId: null }).returning();
      const msg = await M.AP.decide(HRBOSS, "regularization", req.id, true, "");
      expect(msg).toMatch(/^Approved/);
      expect(await waitForSync()).toBe(true);
      const list = await records(ws, "attendance");
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ date, checkIn: "09:15", checkOut: "17:45", source: M.SOURCE });
    });

    it("regularization: with HR Studio down the approval still goes through", async () => {
      hr.openFails = true;
      const u = await person("Vani Joshi", "vani.joshi@demo.example");
      const date = freshDay();
      const [req] = await db.insert(T.regularizationRequests).values({ userId: u.id, date, missed: "both", requestedCheckin: "09:15", requestedCheckout: "17:45", reason: "Forgot to punch", approverId: null }).returning();
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await M.AP.decide(HRBOSS, "regularization", req.id, true, "")).toMatch(/^Approved/);
      expect(await waitForSync()).toBe(true);
      spy.mockRestore();
      const [r] = await db.select().from(T.regularizationRequests).where(eq(T.regularizationRequests.id, req.id));
      expect(r.status).toBe("approved");
      expect((await db.select().from(T.attendance).where(and(eq(T.attendance.userId, u.id), eq(T.attendance.date, date))))[0]?.checkOutTime).not.toBeNull();
    });
  });

  // ── Leave ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  describe("leave", () => {
    it("an approved whole-day leave becomes an Approved HR Studio leave with source and externalId, once", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      const emp = await employee(ws, "Waman Pol", "waman.pol@demo.example");
      const u = await person("Waman Pol", "waman.pol@demo.example");
      const { start, end } = freshLeave();
      const lv = await leaveRow(u.id, CL.id, start, end);
      const [o] = await M.leave.syncLeave(lv.id);
      expect(o.state).toBe("created");
      const list = await records(ws, "leaves");
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ employeeId: emp.id, leaveType: "Casual Leave", startDate: start, endDate: end, status: "Approved", days: 3, source: M.SOURCE, externalId: `attleave:${lv.id}` });
      expect(list[0].decisions[0]).toMatchObject({ action: "Approved", name: M.SOURCE });
      expect((await M.leave.syncLeave(lv.id))[0].state).toBe("unchanged");
      const again = await records(ws, "leaves");
      expect(again).toHaveLength(1);
      expect(again[0].version).toBe(list[0].version);
    });

    it("a leave that is cancelled afterwards is taken out of HR Studio; a rejected one never was in", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Xena Dsouza", "xena.dsouza@demo.example");
      const u = await person("Xena Dsouza", "xena.dsouza@demo.example");
      const a = freshLeave();
      const lv = await leaveRow(u.id, CL.id, a.start, a.end);
      await M.leave.syncLeave(lv.id);
      expect(await records(ws, "leaves")).toHaveLength(1);
      await db.update(T.leaveRequests).set({ status: "cancelled" }).where(eq(T.leaveRequests.id, lv.id));
      expect((await M.leave.syncLeave(lv.id))[0].state).toBe("removed");
      expect(await records(ws, "leaves")).toHaveLength(0);
      expect((await M.leave.syncLeave(lv.id))[0].state).toBe("not-approved");
      const b = freshLeave();
      const rejected = await leaveRow(u.id, CL.id, b.start, b.end, { status: "rejected" });
      expect((await M.leave.syncLeave(rejected.id))[0].state).toBe("not-approved");
      expect(await records(ws, "leaves")).toHaveLength(0);
    });

    it("only what the link put in is ever taken out: a leave HR typed in HR Studio, even with a look-alike externalId, stays", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      const emp = await employee(ws, "Yash Thakur", "yash.thakur@demo.example");
      const u = await person("Yash Thakur", "yash.thakur@demo.example");
      const { start, end } = freshLeave();
      const lv = await leaveRow(u.id, CL.id, start, end, { status: "cancelled" });
      const manual = await ws.store.save(ws.owner, "leaves", { employeeId: emp.id, employeeName: "Yash Thakur", leaveType: "Casual Leave", startDate: start, endDate: end, days: 3, status: "Approved", reason: "typed by HR", source: "Manual", externalId: `attleave:${lv.id}`, decisions: [] });
      expect((await M.leave.syncLeave(lv.id))[0].state).toBe("not-approved");
      expect((await records(ws, "leaves")).map((l) => l.id)).toEqual([manual.id]);
    });

    it("real actions: approving a leave sends it; cancelling the approved leave takes it out; both succeed even with HR Studio down", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Zoya Anwar", "zoya.anwar@demo.example");
      const u = await person("Zoya Anwar", "zoya.anwar@demo.example");
      const { start, end } = freshLeave();
      const pending = await leaveRow(u.id, CL.id, start, end, { status: "pending", approverId: null });
      expect(await M.AP.decide(HRBOSS, "leave", pending.id, true, "")).toMatch(/^Approved/);
      expect(await waitForSync()).toBe(true);
      expect(await records(ws, "leaves")).toHaveLength(1);
      await M.LV.cancelLeave(u.id, pending.id);
      expect(await waitForSync()).toBe(true);
      expect(await records(ws, "leaves")).toHaveLength(0);

      // HR Studio down: approval and cancellation still succeed.
      hr.openFails = true;
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const b = freshLeave();
      const second = await leaveRow(u.id, CL.id, b.start, b.end, { status: "pending", approverId: null });
      expect(await M.AP.decide(HRBOSS, "leave", second.id, true, "")).toMatch(/^Approved/);
      await M.LV.cancelLeave(u.id, second.id);
      expect(await waitForSync()).toBe(true);
      spy.mockRestore();
      expect((await db.select().from(T.leaveRequests).where(eq(T.leaveRequests.id, second.id)))[0].status).toBe("cancelled");
    });

    it("a rejection is not sent (nothing to take back, nothing to add)", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Aman Bose", "aman.bose@demo.example");
      const u = await person("Aman Bose", "aman.bose@demo.example");
      const { start, end } = freshLeave();
      const pending = await leaveRow(u.id, CL.id, start, end, { status: "pending", approverId: null });
      expect(await M.AP.decide(HRBOSS, "leave", pending.id, false, "Not now")).toMatch(/^Rejected/);
      expect(await waitForSync()).toBe(true);
      expect(await records(ws, "leaves")).toHaveLength(0);
    });

    it("half-day leave is skipped and traced (HR Studio leave is whole days)", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Binu Nath", "binu.nath@demo.example");
      const u = await person("Binu Nath", "binu.nath@demo.example");
      const { start } = freshLeave();
      const lv = await leaveRow(u.id, CL.id, start, start, { halfDay: "first", daysCount: 0.5 as unknown as number });
      const [o] = await M.leave.syncLeave(lv.id);
      expect(o).toMatchObject({ state: "skipped", reason: "half-day" });
      expect(await records(ws, "leaves")).toHaveLength(0);
      expect((await skippedLines(u.id)).some((l) => (l.data as Rec).reason === "half-day")).toBe(true);
    });

    it("an Attendance leave type with no same-named HR Studio type is skipped; no type is invented", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Chitra Iyer", "chitra.iyer@demo.example");
      const u = await person("Chitra Iyer", "chitra.iyer@demo.example");
      const { start, end } = freshLeave();
      const lv = await leaveRow(u.id, PL.id, start, end);
      const [o] = await M.leave.syncLeave(lv.id);
      expect(o).toMatchObject({ state: "skipped", reason: "no-leave-type", detail: "Privileged Leave" });
      expect(await records(ws, "leaves")).toHaveLength(0);
      expect((await ws.store.company(ws.orgId)).leaveTypes).toEqual(["Casual Leave", "Sick Leave"]);
    });

    it("no matching employee, an inactive one, or no workspace: skipped and nothing created", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Dev Anand", "dev.anand@demo.example", "Inactive");
      const noOne = await person("Eka Bhatt", "eka.bhatt@demo.example");
      const inactive = await person("Dev Anand", "dev.anand@demo.example");
      const a = freshLeave();
      const b = freshLeave();
      const l1 = await leaveRow(noOne.id, CL.id, a.start, a.end);
      const l2 = await leaveRow(inactive.id, CL.id, b.start, b.end);
      expect([(await M.leave.syncLeave(l1.id))[0].reason, (await M.leave.syncLeave(l2.id))[0].reason]).toEqual(["no-employee", "inactive-employee"]);
      expect(await records(ws, "leaves")).toHaveLength(0);
      hr.store = new M.Store(":memory:");
      expect((await M.leave.syncLeave(l1.id))[0].reason).toBe("no-workspace");
    });

    it("overlapping a leave HR Studio already has for those dates: skipped, the HR Studio leave untouched", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      const emp = await employee(ws, "Fiza Merchant", "fiza.merchant@demo.example");
      const u = await person("Fiza Merchant", "fiza.merchant@demo.example");
      const { start, end } = freshLeave();
      const typed = await ws.store.save(ws.owner, "leaves", { employeeId: emp.id, employeeName: "Fiza Merchant", leaveType: "Sick Leave", startDate: start, endDate: start, days: 1, status: "Pending", reason: "typed in HR Studio", decisions: [] });
      const lv = await leaveRow(u.id, CL.id, start, end);
      const [o] = await M.leave.syncLeave(lv.id);
      expect(o).toMatchObject({ state: "skipped", reason: "overlap" });
      const list = await records(ws, "leaves");
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: typed.id, version: typed.version, status: "Pending" });
    });

    it("a leave HR Studio would refuse (not enough balance under its own policy): skipped with its reason, nothing forced in", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG, { suite: { leavePolicies: [{ leaveType: "Casual Leave", annualDays: 1, accrual: "Annual", excludeNonWorking: false, paid: true, carryForward: 0 }] } });
      hr.store = ws.store;
      await employee(ws, "Gopal Rao", "gopal.rao@demo.example");
      const u = await person("Gopal Rao", "gopal.rao@demo.example");
      const { start, end } = freshLeave();
      const lv = await leaveRow(u.id, CL.id, start, end);
      const [o] = await M.leave.syncLeave(lv.id);
      expect(o).toMatchObject({ state: "skipped", reason: "refused" });
      expect(o.detail).toMatch(/Insufficient Casual Leave balance/);
      expect(await records(ws, "leaves")).toHaveLength(0);
    });
  });

  // ── Retry / backfill ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  describe("retry (backfill)", () => {
    it("a dry run writes nothing; the real run sends what is missing; a second run reports everything as already there; it never creates an employee", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Hari Om", "hari.om@demo.example");
      const known = await person("Hari Om", "hari.om@demo.example");
      const stranger = await person("Indu Ghosh", "indu.ghosh@demo.example");
      const d1 = freshDay();
      const d2 = freshDay();
      await day(known.id, d1);
      await day(known.id, d2);
      await day(stranger.id, d1);
      const { start, end } = freshLeave();
      await leaveRow(known.id, CL.id, start, end);
      const employeesBefore = (await records(ws, "employees")).length;
      const logBefore = (await db.select({ id: H.activityLog.id }).from(H.activityLog).where(gt(H.activityLog.id, startLog))).length;

      const dry = await M.back.backfillHrLink({ userId: known.id, dryRun: true });
      expect(dry.counts).toMatchObject({ created: 3 });
      expect(await records(ws, "attendance")).toHaveLength(0);
      expect(await records(ws, "leaves")).toHaveLength(0);
      expect((await db.select({ id: H.activityLog.id }).from(H.activityLog).where(gt(H.activityLog.id, startLog))).length).toBe(logBefore); // not even a log line

      const real = await M.back.backfillHrLink({ userId: known.id });
      expect(real.counts).toMatchObject({ created: 3 });
      expect(real.summary).toBe("3 sent, 0 already there");
      expect(await records(ws, "attendance")).toHaveLength(2);
      expect(await records(ws, "leaves")).toHaveLength(1);

      const second = await M.back.backfillHrLink({ userId: known.id });
      expect(second.counts).toMatchObject({ unchanged: 3 });
      expect(second.counts.created ?? 0).toBe(0);
      expect(await records(ws, "attendance")).toHaveLength(2);
      expect(await records(ws, "leaves")).toHaveLength(1);

      const withStranger = await M.back.backfillHrLink({ userId: stranger.id });
      expect(withStranger.counts).toMatchObject({ "no-employee": 1 });
      expect((await records(ws, "employees")).length).toBe(employeesBefore);
      // One summary line per real run, not one per day.
      const runs = await db.select().from(H.activityLog).where(and(gt(H.activityLog.id, startLog), eq(H.activityLog.action, "HR Studio sync run")));
      expect(runs.length).toBeGreaterThanOrEqual(3);
    });

    it("once the missing employee is added in HR Studio, running it again sends what was skipped", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      const u = await person("Jyoti Rege", "jyoti.rege@demo.example");
      await day(u.id, freshDay());
      expect((await M.back.backfillHrLink({ userId: u.id })).counts).toMatchObject({ "no-employee": 1 });
      await employee(ws, "Jyoti Rege", "jyoti.rege@demo.example");
      expect((await M.back.backfillHrLink({ userId: u.id })).counts).toMatchObject({ created: 1 });
      expect(await records(ws, "attendance")).toHaveLength(1);
    });

    it("a leave cancelled after it was sent is taken out by the retry", async () => {
      const ws = await workspace(M.WORKSPACE_SLUG);
      hr.store = ws.store;
      await employee(ws, "Kamal Hasan", "kamal.hasan@demo.example");
      const u = await person("Kamal Hasan", "kamal.hasan@demo.example");
      const { start, end } = freshLeave();
      const lv = await leaveRow(u.id, CL.id, start, end);
      await M.back.backfillHrLink({ userId: u.id, only: "leave" });
      expect(await records(ws, "leaves")).toHaveLength(1);
      await db.update(T.leaveRequests).set({ status: "cancelled" }).where(eq(T.leaveRequests.id, lv.id));
      expect((await M.back.backfillHrLink({ userId: u.id, only: "leave" })).counts).toMatchObject({ removed: 1 });
      expect(await records(ws, "leaves")).toHaveLength(0);
    });
  });
});
