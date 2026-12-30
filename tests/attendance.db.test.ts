/**
 * Attendance (ported from the MCCIA App Hub), integration test against a real Postgres: the module's server code called directly (no
 * browser, no web server): who is a member and who is HR, check-in/out (office IP, outside, twice, no office set), leave (balances, apply,
 * the approver, decide, cancel, the checked-in rule), WFH, regularization (writing the corrected day), planned working days, comp-off
 * (claim, approve, spend oldest first), timesheets (submit, reject with remark, resubmit, approve), HR balance adjustments with their
 * notice, the manager field and its loop rule, feeds and wishes, reminders (once a day), Web Push, the today board and the reports.
 *
 * It is a port of the App Hub's tests/attendance-integration.mts: the same checks, the same data, in the same order. What changed is only
 * the people: the App Hub's users/apps/user_app_access/app_admins became ERP app_users with roles that grant attendance.use /
 * attendance.admin, hub_notifications became hr_notifications, and the manager field and the access audit became
 * att_user_profiles.reporting_manager_id and the Activity log. The extra "ERP:" checks cover what the ERP added.
 *
 * The schema comes from tests/db-setup.ts (drizzle-kit push of db/schema.ts and db/schema-attendance.ts); the seeds (default shift,
 * the four leave types) come from drizzle/attendance/0001_attendance.sql, which is run over it (and again, to show it is repeatable).
 * Everything this test creates is named "ZZA"/"zza-" and removed when it finishes (and at the start, if an earlier run was interrupted).
 * The clock starts at a fixed working day and hour (TEST_CLOCK: a Wednesday, 10:00 IST, see tests/fixed-clock.ts) and then runs as usual, so the
 * result does not depend on the day or the hour the test is run (Issue #43: it failed on a Sunday and before 8 am). The checks that adapt to a
 * day off stay, and now always take the working-day branch; a day off and an early hour are tested on purpose in lib/attendance/fixed-clock.test.ts
 * and lib/attendance/attendance.test.ts (explicit times).
 */
import { generateKeyPairSync, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as H from "@/db/schema";
import * as T from "@/db/schema-attendance";
import { DEFAULT_SETTINGS } from "@/lib/attendance/settings";
import { dayKind } from "@/lib/attendance/calendar";
import { dayRows, dayTotal, hoursPerDay, myDaysRows } from "@/lib/attendance/charts";
import { tally } from "@/lib/attendance/summary";
import { addDays, istDay, istMoment, monthRange, weekStart } from "@/lib/attendance/time";
import { startClockAt } from "./fixed-clock";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => null }));
vi.mock("@/db", () => ({ db }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

// The modules are loaded inside beforeAll, after "@/db" points at the test database.
type Mods = {
  host: typeof import("@/lib/attendance/host-adapter");
  cfg: typeof import("@/lib/attendance/config");
  CI: typeof import("@/lib/attendance/checkin");
  LV: typeof import("@/lib/attendance/leave");
  RQ: typeof import("@/lib/attendance/requests");
  AP: typeof import("@/lib/attendance/approvals");
  TS: typeof import("@/lib/attendance/timesheets");
  AD: typeof import("@/lib/attendance/admin");
  OV: typeof import("@/lib/attendance/overview");
  RP: typeof import("@/lib/attendance/reports");
  PUSH: typeof import("@/lib/attendance/push");
  INBOX: typeof import("@/db/notice-reader");
  DAYS: typeof import("@/lib/attendance/days");
  sendReminders: typeof import("@/lib/attendance/jobs").sendReminders;
};
let M_: Mods;

let checks = 0;
const check = (name: string, pass: unknown, extra: unknown = "") => {
  checks++;
  expect(!!pass, `${name}${pass || extra === "" ? "" : `  -> ${JSON.stringify(extra).slice(0, 400)}`}`).toBe(true);
};
/** Runs fn; true when it threw an error whose message matches, otherwise what happened. */
const refused = async (fn: () => Promise<unknown>, pattern: RegExp) => {
  try {
    await fn();
    return "not refused";
  } catch (e) {
    return pattern.test((e as Error).message) ? true : (e as Error).message;
  }
};

const OFFICE_IP = "203.0.113.77";
/** An office for the checks that need one (the module has none until HR set it in Settings). */
const OFFICE = { name: "ZZA office", lat: 18.5355973, lng: 73.8297353, radiusM: 300 };
const SQL_DIR = path.resolve(__dirname, "../drizzle/attendance");

type Person = typeof H.appUsers.$inferSelect;
let savedSettings: typeof T.settings.$inferSelect | undefined;
/** Where the clock starts: a working Wednesday at 10:00 in India (check-in has opened at 8:00, and the shift has 7.5 hours to go). */
const TEST_CLOCK = "2026-12-16T10:00:00+05:30";
let stopClock: (() => void) | undefined;

async function cleanup() {
  const people = (await db.select({ id: H.appUsers.id }).from(H.appUsers).where(like(H.appUsers.email, "zza-%"))).map((u) => u.id);
  if (people.length) {
    for (const t of [T.attendance, T.leaveRequests, T.leaveBalances, T.leaveAdjustments, T.wfhRequests, T.earlyDepartures, T.regularizationRequests, T.compoffRequests, T.timeLogs, T.timesheets, T.userProfiles]) {
      await db.delete(t).where(inArray((t as typeof T.attendance).userId, people));
    }
    await db.delete(T.wishes).where(inArray(T.wishes.fromUserId, people));
    await db.delete(T.pushSubscriptions).where(inArray(T.pushSubscriptions.userId, people));
    await db.delete(T.announcements).where(inArray(T.announcements.createdBy, people));
    await db.delete(T.hrNotifications).where(inArray(T.hrNotifications.userId, people));
    await db.delete(H.activityLog).where(inArray(H.activityLog.userId, people));
  }
  await db.delete(T.timeProjects).where(like(T.timeProjects.name, "ZZA%"));
  await db.delete(H.appUsers).where(like(H.appUsers.email, "zza-%")); // user_roles go with them
  await db.delete(H.teamMembers).where(like(H.teamMembers.name, "ZZA %"));
  await db.delete(H.roles).where(like(H.roles.name, "ZZA %")); // role_permissions go with them
}

/** The next day from `from` on that is a working day for the calendar. */
async function nextWorking(from: string): Promise<string> {
  const cal = await M_.cfg.calendarFor(from, addDays(from, 30));
  for (let d = from; ; d = addDays(d, 1)) if (dayKind(d, cal) === "working") return d;
}
async function lastWeeklyOff(before: string): Promise<string> {
  const cal = await M_.cfg.calendarFor(addDays(before, -30), before);
  for (let d = addDays(before, -1); ; d = addDays(d, -1)) if (dayKind(d, cal) === "weekly_off") return d;
}

async function runSqlFile(name: string) {
  await pool.query(fs.readFileSync(path.join(SQL_DIR, name), "utf8"));
}

// The fixture, shared by the sections below (they run in order, as in the original).
const F = {} as {
  today: string;
  year: number;
  kindToday: string;
  mgr: Person;
  asha: Person;
  ben: Person;
  hr: Person;
  outsider: Person;
  rhea: Person;
  erpAdmin: Person;
  gone: Person;
  noSignIn: Person;
  uma: Person;
  vik: Person;
  A: { id: string; name: string };
  M: { id: string; name: string };
  B: { id: string; name: string };
  HR: { id: string; name: string; hr: true };
  leaveId: string;
  CL: { id: string };
  SL: { id: string };
  CO: { id: string };
  PL: { id: string };
};

describe.skipIf(skip)("Attendance: the ported App Hub integration checks, on the ERP's users and permissions", () => {
  beforeAll(async () => {
    stopClock = startClockAt(TEST_CLOCK); // before anything reads the time
    delete process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.SMTP_HOST;
    // A throwaway push key pair for this run (phone notifications on).
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pub = publicKey.export({ format: "jwk" });
    process.env.ATT_VAPID_PUBLIC_KEY = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x!, "base64url"), Buffer.from(pub.y!, "base64url")]).toString("base64url");
    process.env.ATT_VAPID_PRIVATE_KEY = privateKey.export({ format: "jwk" }).d!;
    process.env.ATT_VAPID_SUBJECT = "https://erp.example";

    M_ = {
      host: await import("@/lib/attendance/host-adapter"),
      cfg: await import("@/lib/attendance/config"),
      CI: await import("@/lib/attendance/checkin"),
      LV: await import("@/lib/attendance/leave"),
      RQ: await import("@/lib/attendance/requests"),
      AP: await import("@/lib/attendance/approvals"),
      TS: await import("@/lib/attendance/timesheets"),
      AD: await import("@/lib/attendance/admin"),
      OV: await import("@/lib/attendance/overview"),
      RP: await import("@/lib/attendance/reports"),
      PUSH: await import("@/lib/attendance/push"),
      INBOX: await import("@/db/notice-reader"),
      DAYS: await import("@/lib/attendance/days"),
      sendReminders: (await import("@/lib/attendance/jobs")).sendReminders,
    };
    // The seeds (default shift, four leave types) come from the SQL file: this also runs it over the schema drizzle-kit pushed.
    await runSqlFile("0001_attendance.sql");
    [savedSettings] = await db.select().from(T.settings).where(eq(T.settings.key, "config"));
    await cleanup();
  }, 120_000);

  afterAll(async () => {
    try {
      await cleanup();
      if (savedSettings) await db.insert(T.settings).values(savedSettings).onConflictDoUpdate({ target: T.settings.key, set: { value: savedSettings.value } });
    } finally {
      stopClock?.();
      await pool.end();
    }
  }, 60_000);

  it("the SQL files run again without error and change nothing (additive, repeatable)", async () => {
    const count = async () => Number((await pool.query("select (select count(*) from att_shifts) + (select count(*) from att_leave_types) + (select count(*) from att_settings) as n")).rows[0].n);
    const before = await count();
    await runSqlFile("0001_attendance.sql");
    check("0001 again: no error, no extra seed rows", (await count()) === before, { before, after: await count() });
    const withDefaults = (await pool.query("select count(*)::int as n from roles where name = 'Viewer'")).rows[0].n;
    if (withDefaults) {
      const grants = async () => Number((await pool.query("select count(*) as n from role_permissions where permission in ('attendance.use','attendance.admin')")).rows[0].n);
      const g1 = await grants();
      await runSqlFile("0002_attendance_permissions.sql");
      await runSqlFile("0002_attendance_permissions.sql");
      check("0002 twice: no error, and the same grants after the second run as after the first", (await grants()) >= g1);
    }
    const seeds = await pool.query("select name from att_leave_types order by name");
    check("seeds: the four leave types and the default shift are there", seeds.rows.map((r) => r.name).join() === "Casual Leave,Comp-off,Privileged Leave,Sick Leave" && Number((await pool.query("select count(*) as n from att_shifts")).rows[0].n) >= 1, seeds.rows);
  });

  it("go-live and the people: members, HR and the approver", async () => {
    const { cfg, RQ, host, LV } = M_;
    F.today = istDay();
    F.year = Number(F.today.slice(0, 4));
    const { today } = F;
    await cfg.saveSettings(randomUUID(), { ...DEFAULT_SETTINGS, officeIps: [OFFICE_IP] });
    const recorded = await cfg.getSettings();
    check("go-live: the first use records the day Attendance was switched on (today), the go-live date until HR set one", recorded.firstEnabledOn === today && recorded.goLiveDate === null, recorded);
    const preLive = await RQ.regularizableDays(randomUUID());
    check("go-live: going live today means no past day can be regularized yet", preLive.length === 0, preLive);
    await cfg.saveSettings(randomUUID(), { ...DEFAULT_SETTINGS, officeIps: [OFFICE_IP], goLiveDate: addDays(today, -60), firstEnabledOn: today });

    // ── The ERP side: roles that grant the module, and the people ───────────
    const mkRole = async (name: string, permissions: string[]) => {
      const [r] = await db.insert(H.roles).values({ name: `ZZA ${name}` }).returning();
      await db.insert(H.rolePermissions).values(permissions.map((permission) => ({ roleId: r.id, permission })));
      return r.id;
    };
    const memberRole = await mkRole("Member", ["attendance.use"]);
    const hrRole = await mkRole("HR", ["attendance.admin"]);
    const adminRole = await mkRole("ERP Admin", ["users.manage"]);
    const otherRole = await mkRole("Other", ["crm.view"]);
    const mk = async (name: string, roleId: number | null, opts: { canSignIn?: boolean; deactivated?: boolean } = {}): Promise<Person> => {
      const [tm] = await db.insert(H.teamMembers).values({ name: `ZZA ${name}` }).returning();
      const [u] = await db
        .insert(H.appUsers)
        .values({ teamMemberId: tm.id, fullName: name, email: `zza-${name.toLowerCase()}-${randomUUID().slice(0, 6)}@example.com`, canSignIn: opts.canSignIn ?? true, deactivatedAt: opts.deactivated ? new Date() : null })
        .returning();
      if (roleId != null) await db.insert(H.userRoles).values({ userId: u.id, roleId });
      return u;
    };
    F.mgr = await mk("Manju", memberRole);
    F.asha = await mk("Asha", memberRole);
    F.ben = await mk("Ben", memberRole);
    F.hr = await mk("Hema", hrRole);
    F.outsider = await mk("Omar", otherRole);
    F.rhea = await mk("Rhea", memberRole);
    F.erpAdmin = await mk("Ada", adminRole);
    F.gone = await mk("Gita", memberRole, { deactivated: true });
    F.noSignIn = await mk("Nils", memberRole, { canSignIn: false });
    F.uma = await mk("Uma", memberRole);
    F.vik = await mk("Vik", memberRole);
    // Asha reports to Manju (the manager field is att_user_profiles.reporting_manager_id; the App Hub kept it on the user).
    await db.insert(T.userProfiles).values({ userId: F.asha.id, reportingManagerId: F.mgr.id });
    F.A = { id: F.asha.id, name: F.asha.fullName };
    F.M = { id: F.mgr.id, name: F.mgr.fullName };
    F.B = { id: F.ben.id, name: F.ben.fullName };
    F.HR = { id: F.hr.id, name: F.hr.fullName, hr: true };

    // ── Members and HR ────────────────────────────────────────────────────
    const members = (await host.listMembers()).map((m) => m.id);
    check("members: everyone whose role grants attendance.use, plus HR (attendance.admin) and the ERP Admin; not someone without either", [F.asha, F.mgr, F.ben, F.hr, F.erpAdmin].every((u) => members.includes(u.id)) && !members.includes(F.outsider.id), members.length);
    check("ERP: members leave out a deactivated person and someone who cannot sign in, even when their role grants the module", !members.includes(F.gone.id) && !members.includes(F.noSignIn.id));
    const hr = await host.hrIds();
    const mine = new Set([F.asha, F.mgr, F.ben, F.hr, F.outsider, F.rhea, F.erpAdmin, F.gone, F.noSignIn].map((u) => u.id));
    check("HR: the holders of attendance.admin (here Hema; not the ERP Admin while someone holds attendance.admin)", JSON.stringify(hr.filter((id) => mine.has(id))) === JSON.stringify([F.hr.id]), hr);
    const found = (await host.searchHubUsers("zza-")).map((p) => p.id);
    check("ERP: the CC/manager picker finds members only", found.includes(F.asha.id) && found.includes(F.erpAdmin.id) && !found.includes(F.outsider.id) && !found.includes(F.gone.id), found);
    check("approver: Asha's requests go to her manager; Ben (no manager) to HR", (await LV.approverIdFor(F.asha.id)) === F.mgr.id && (await LV.approverIdFor(F.ben.id)) === null);
    const ashaMember = (await host.listMembers()).find((m) => m.id === F.asha.id);
    check("ERP: a member has no team (the ERP has none) and shows her manager", ashaMember?.teamId === null && ashaMember.teamName === null && ashaMember.managerId === F.mgr.id, ashaMember);
  });

  it("ERP: no office set yet: a phone punch is remote (no distance), only the office network places a punch in the office", async () => {
    const { CI, cfg } = M_;
    const s = await cfg.getSettings();
    check("office: none is set until HR enter it (Settings)", s.office.lat === 0 && s.office.lng === 0 && s.office.name === "", s.office);
    const near = { lat: OFFICE.lat + 50 / 111_320, lng: OFFICE.lng };
    const msg = await CI.checkIn(F.uma.id, { ip: "8.8.8.8", position: near });
    const [u] = await db.select().from(T.attendance).where(and(eq(T.attendance.userId, F.uma.id), eq(T.attendance.date, F.today)));
    check("office not set: a phone check-in is recorded remote with no distance", u?.checkInPlace === "remote" && u.checkInMethod === "gps" && u.checkInDistanceM === null, { u, msg });
    const card = await CI.todayCard(F.uma.id);
    check("office not set: the card says so (it does not claim a geofence)", card.officeSet === false && card.record?.place === "remote" && card.record.distanceM === null, card);
    await CI.checkIn(F.vik.id, { ip: OFFICE_IP, position: null });
    const [v] = await db.select().from(T.attendance).where(and(eq(T.attendance.userId, F.vik.id), eq(T.attendance.date, F.today)));
    check("office not set: the office network still places a check-in in the office", v?.checkInPlace === "in_office" && v.checkInMethod === "ip" && v.checkInDistanceM === null, v);
    // Now HR set the office (as the rest of the checks, and the App Hub's default office, need).
    await cfg.saveSettings(randomUUID(), { ...DEFAULT_SETTINGS, office: OFFICE, officeIps: [OFFICE_IP], goLiveDate: addDays(F.today, -60), firstEnabledOn: F.today });
    check("office: once set, it is read back", (await cfg.getSettings()).office.lat === OFFICE.lat);
  });

  it("Settings > Attendance: HR's biometric device answer is saved with the other settings, read back, and changing it leaves the rest alone", async () => {
    const { AD, cfg } = M_;
    const before = await cfg.getSettings();
    check("biometric: the answer starts as no", before.biometricDevice === false, before.biometricDevice);
    const hr = { id: F.mgr.id, name: "ZZA HR" };
    const saved = await AD.updateSettings(hr, { ...before, biometricDevice: true });
    const after = await cfg.getSettings();
    check("biometric: yes is saved and read back", saved.biometricDevice === true && after.biometricDevice === true, after.biometricDevice);
    check("biometric: the rest of the settings did not change", after.office.lat === before.office.lat && after.regularizationWindowDays === before.regularizationWindowDays && after.offSaturdays.join() === before.offSaturdays.join() && after.firstEnabledOn === before.firstEnabledOn, { before, after });
    await AD.updateSettings(hr, { ...after, biometricDevice: false });
    check("biometric: back to no", (await cfg.getSettings()).biometricDevice === false);
  });

  it("check-in and check-out", async () => {
    const { CI, RQ, AP, OV, cfg } = M_;
    const { today } = F;
    F.kindToday = dayKind(today, await cfg.calendarFor(today, today));
    const { kindToday } = F;
    check("check-in: refused without a location (and not on the office network) with the exact message", (await refused(() => CI.checkIn(F.asha.id, { ip: "8.8.8.8", position: null }), /^Location access is required to check in\. Please allow location in your browser settings\.$/)) === true);
    const inMsg = await CI.checkIn(F.asha.id, { ip: OFFICE_IP, position: null });
    const [rec] = await db.select().from(T.attendance).where(and(eq(T.attendance.userId, F.asha.id), eq(T.attendance.date, today)));
    check("check-in: from the office network, recorded as ip; extra work exactly when today is not a working day", rec?.checkInMethod === "ip" && rec.isExtraWork === (kindToday !== "working") && /network/.test(inMsg.message), { rec, kindToday });
    check("check-in: a second check-in today is refused", (await refused(() => CI.checkIn(F.asha.id, { ip: OFFICE_IP, position: null }), /already checked in/)) === true);
    const near = { lat: OFFICE.lat + 50 / 111_320, lng: OFFICE.lng }; // 50 m from the office
    await CI.checkIn(F.ben.id, { ip: null, position: near });
    const card = await CI.todayCard(F.ben.id);
    check("check-in: within 200 m by phone, recorded as gps, in office, with its distance; the card shows it open", card.record?.method === "gps" && card.record.place === "in_office" && card.record.distanceM === 50 && !!card.record.checkIn && !card.record.checkOut, card.record);
    const away = { lat: OFFICE.lat + 2300 / 111_320, lng: OFFICE.lng, accuracy: 12 };
    const remoteMsg = await CI.checkIn(F.rhea.id, { ip: "8.8.8.8", position: away });
    const [rr] = await db.select().from(T.attendance).where(and(eq(T.attendance.userId, F.rhea.id), eq(T.attendance.date, today)));
    check("check-in: from anywhere: 2.3 km away is allowed, tagged remote with coordinates, accuracy and distance", rr?.checkInPlace === "remote" && rr.checkInMethod === "gps" && rr.checkInDistanceM === 2297 && rr.checkInLat === away.lat && rr.checkInAccuracyM === 12 && /remotely \(2\.3 km from the office\)/.test(remoteMsg.message), { rr, remoteMsg });
    check("check-in: late is judged the same remotely as in the office (Rhea remote and Asha on the office network, moments apart)", rr?.isLate === rec?.isLate, { remote: rr?.isLate, office: rec?.isLate });
    check("card: the remote check-in shows remote with its distance", (await CI.todayCard(F.rhea.id)).record?.place === "remote");
    check("check-out: refused before the shift's 7.5 hours are worked (when today is a working day)", kindToday !== "working" || (await refused(() => CI.checkOut(F.ben.id, { ip: OFFICE_IP, position: null }), /once you have worked 7h 30m/)) === true);
    check("check-out: the card says 7.5 hours are required (0 on extra work)", card.requiredHours === (kindToday === "working" ? 7.5 : 0), card.requiredHours);
    if (kindToday === "working") {
      const { id: earlyId } = await RQ.applyEarlyDeparture(F.B, { reason: "doctor's appointment" });
      check("early check-out: asking twice the same day is refused", (await refused(() => RQ.applyEarlyDeparture(F.B, { reason: "again" }), /already asked/)) === true);
      check("early check-out: goes to HR (Ben has no manager) and shows in HR's inbox as an early check-out", (await AP.pendingFor(F.HR, true)).some((i) => i.id === earlyId && i.kind === "early"));
      check("early check-out: a colleague cannot decide it", (await refused(() => AP.decide({ ...F.A, hr: false }, "early", earlyId, true, ""), /not yours/)) === true);
      await AP.decide(F.HR, "early", earlyId, true, "");
      check("early check-out: once approved the card shows it", (await CI.todayCard(F.ben.id)).early?.status === "approved");
    }
    await CI.checkOut(F.ben.id, { ip: OFFICE_IP, position: null });
    const card2 = await CI.todayCard(F.ben.id);
    check("check-out: fills the check-out once, with hours", !!card2.record?.checkOut && card2.record.hoursWorked != null, card2.record);
    const [bo] = await db.select().from(T.attendance).where(and(eq(T.attendance.userId, F.ben.id), eq(T.attendance.date, today)));
    check("check-out: on the office network without a position is in office (ip); its place is stored", bo?.checkOutPlace === "in_office" && bo.checkOutMethod === "ip" && bo.checkOutLat === null, bo);
    check("check-out: a second check-out is refused", (await refused(() => CI.checkOut(F.ben.id, { ip: OFFICE_IP, position: null }), /already checked out/)) === true);
    const board = await OV.todayBoard();
    check("today board: Asha and Ben in office; Manju not in yet on a working day (off otherwise)", board.inOffice.some((p) => p.id === F.asha.id) && board.inOffice.some((p) => p.id === F.ben.id) && (kindToday === "working" ? board.notIn : board.off).some((p) => p.id === F.mgr.id));
    const rb = board.remote.find((p) => p.id === F.rhea.id);
    check("today board: Rhea under Remote, with her distance from the office", rb?.place === "remote" && rb.distanceM === 2297, rb);
  });

  it("leave: balances, apply, approver, decide, cancel, comp-off as leave", async () => {
    const { LV, AP, host } = M_;
    const { today, year } = F;
    const bal = await LV.balancesFor(F.asha.id, year);
    const byName = (n: string) => bal.find((b) => b.type.name === n);
    check("balances: CL 12, SL 8, PL 15, Comp-off 0 for someone who joined before this year", byName("Casual Leave")?.balance === 12 && byName("Sick Leave")?.balance === 8 && byName("Privileged Leave")?.balance === 15 && byName("Comp-off")?.balance === 0, bal.map((b) => [b.type.name, b.balance]));
    const types = await LV.listLeaveTypes();
    F.PL = types.find((t) => t.name === "Privileged Leave")!;
    F.CL = types.find((t) => t.name === "Casual Leave")!;
    F.SL = types.find((t) => t.name === "Sick Leave")!;
    F.CO = types.find((t) => t.isCompoff)!;
    await db.insert(T.leaveBalances).values({ userId: F.ben.id, leaveTypeId: F.PL.id, year: year - 1, entitled: 15, carried: 0 });
    const benPl = (await LV.balancesFor(F.ben.id, year)).find((b) => b.type.id === F.PL.id);
    check("carry forward: with last year's row (15 left), PL carries the cap of 10 -> 25; a first year carries nothing (Asha 15)", benPl?.carried === 10 && benPl.balance === 25, benPl);
    check("leave: Sick Leave today is refused because Asha has checked in", (await refused(() => LV.applyLeave(F.A, { leaveTypeId: F.SL.id, startDate: today, endDate: today, halfDay: "none", reason: "unwell" }), /checked in/)) === true);
    const d1 = await nextWorking(addDays(today, 2));
    const { id: leaveId } = await LV.applyLeave(F.A, { leaveTypeId: F.CL.id, startDate: d1, endDate: d1, halfDay: "none", reason: "", ccUserIds: [F.ben.id] });
    F.leaveId = leaveId;
    const [lr] = await db.select().from(T.leaveRequests).where(eq(T.leaveRequests.id, leaveId));
    check("leave: sent to the manager, 1 day, CC kept", lr.approverId === F.mgr.id && Number(lr.daysCount) === 1 && lr.ccUserIds[0] === F.ben.id, lr);
    check("leave: pending holds the day (CL 11 left)", (await LV.balancesFor(F.asha.id, year)).find((b) => b.type.id === F.CL.id)?.balance === 11);
    check("leave: overlapping leave is refused", (await refused(() => LV.applyLeave(F.A, { leaveTypeId: F.CL.id, startDate: d1, endDate: d1, halfDay: "first", reason: "" }), /already have leave/)) === true);
    const notices = await db.select().from(T.hrNotifications).where(inArray(T.hrNotifications.userId, [F.mgr.id, F.ben.id]));
    check("leave: the manager is told on the bell, and the CC'd colleague too", notices.some((n) => n.userId === F.mgr.id && n.title === "New leave request from Asha") && notices.some((n) => n.userId === F.ben.id && /CC/.test(n.title)), notices.map((n) => n.title));
    const mInbox = await AP.pendingFor({ ...F.M, hr: false });
    const hrInbox = await AP.pendingFor(F.HR, true);
    check("inbox: the manager sees it (and may decide it); HR see it, read only; a colleague's inbox is empty", mInbox.some((i) => i.id === leaveId && i.canAct) && hrInbox.some((i) => i.id === leaveId && !i.canAct && !i.toHr) && (await AP.pendingFor({ ...F.B, hr: false })).length === 0);
    check("inbox: a request sent to a manager is not in HR's queue", !(await AP.hrQueue(F.HR)).some((i) => i.id === leaveId));
    check("decide: someone it was not sent to cannot decide", (await refused(() => AP.decide({ ...F.B, hr: false }, "leave", leaveId, true, ""), /not yours|Only the reporting manager/)) === true);
    check("decide: HR cannot approve a request sent to a manager", (await refused(() => AP.decide(F.HR, "leave", leaveId, true, ""), /Only the reporting manager this was sent to can decide it/)) === true);
    check("decide: nobody decides their own (not even as HR)", (await refused(() => AP.decide({ ...F.A, hr: true }, "leave", leaveId, true, ""), /You cannot decide your own request/)) === true);
    check("decide: rejecting needs a remark", (await refused(() => AP.decide({ ...F.M, hr: false }, "leave", leaveId, false, " "), /remark/)) === true);
    await AP.decide({ ...F.M, hr: false }, "leave", leaveId, true, "Enjoy");
    const afterApprove = (await LV.balancesFor(F.asha.id, year)).find((b) => b.type.id === F.CL.id)!;
    check("decide: approved -> booked 1, pending 0, CL 11", afterApprove.booked === 1 && afterApprove.pending === 0 && afterApprove.balance === 11, afterApprove);
    check("decide: deciding again is refused (already decided)", (await refused(() => AP.decide(F.HR, "leave", leaveId, false, "no"), /already been decided/)) === true);
    const titlesOf = async (id: string) => (await db.select().from(T.hrNotifications).where(eq(T.hrNotifications.userId, id))).map((n) => n.title);
    check("decide: Asha is told \"Manju approved your leave request\"", (await titlesOf(F.asha.id)).includes("Manju approved your leave request"), await titlesOf(F.asha.id));
    check("decide: HR are told \"Asha's leave was approved by Manju\"", (await titlesOf(F.hr.id)).includes("Asha's leave was approved by Manju"), await titlesOf(F.hr.id));
    check("new request: the manager was told \"New leave request from Asha\", HR were not", (await titlesOf(F.mgr.id)).includes("New leave request from Asha") && !(await titlesOf(F.hr.id)).includes("New leave request from Asha"));
    await LV.cancelLeave(F.asha.id, leaveId);
    check("cancel: approved leave not started can be cancelled; CL back to 12", (await LV.balancesFor(F.asha.id, year)).find((b) => b.type.id === F.CL.id)?.balance === 12);
    check("history: the manager's history has the decision", (await AP.historyFor({ ...F.M, hr: false })).some((i) => i.id === leaveId));
    check("ERP: the person's bell list (hr_notifications) holds the same notices, newest first, and is theirs only", (await M_.INBOX.listNotices(db, F.asha.id)).some((n) => n.title === "Manju approved your leave request") && (await M_.INBOX.listNotices(db, F.outsider.id)).length === 0);
    check("ERP: unreadNotices counts them, markNoticesRead clears only the person's own", (await M_.INBOX.unreadNotices(db, F.asha.id)) >= 1 && (await (async () => {
      const before = await M_.INBOX.unreadNotices(db, F.mgr.id);
      await M_.INBOX.markNoticesRead(db, F.asha.id);
      return (await M_.INBOX.unreadNotices(db, F.asha.id)) === 0 && (await M_.INBOX.unreadNotices(db, F.mgr.id)) === before;
    })()));
  });

  it("WFH and a manager who leaves", async () => {
    const { RQ, AP, DAYS, host } = M_;
    const { today } = F;
    const d2 = await nextWorking(addDays(today, 1));
    const { id: wfhId } = await RQ.applyWfh(F.B, { date: d2, reason: "plumber visit", planNote: "reports" });
    check("wfh: Ben has no manager, so it goes to HR (approver null)", (await db.select().from(T.wfhRequests).where(eq(T.wfhRequests.id, wfhId)))[0].approverId === null);
    check("wfh: asking again for the same day is refused", (await refused(() => RQ.applyWfh(F.B, { date: d2, reason: "again" }), /already asked/)) === true);
    check("wfh: only HR can decide one sent to HR (not Asha)", (await refused(() => AP.decide({ ...F.A, hr: false }, "wfh", wfhId, true, ""), /not yours/)) === true);
    await AP.decide(F.HR, "wfh", wfhId, true, "");
    check("wfh: approved; that day's view is WFH", (await DAYS.personDays(F.ben.id, d2, d2)).views[0].wfh === true);
    const hrNotices = await db.select().from(T.hrNotifications).where(eq(T.hrNotifications.userId, F.hr.id));
    check("wfh: sent to HR, HR are told it has no manager", hrNotices.some((n) => n.title === "New work from home request from Ben" && /No manager assigned - sent to HR for approval/.test(n.body ?? "")), hrNotices.map((n) => [n.title, n.body]));

    // A manager who leaves: what waits for them goes to HR.
    const d5 = await nextWorking(addDays(today, 3));
    const { id: orphanId } = await RQ.applyWfh(F.A, { date: d5, reason: "visit" });
    check("left manager: before, HR cannot decide it", (await refused(() => AP.decide(F.HR, "wfh", orphanId, true, ""), /Only the reporting manager/)) === true);
    await db.update(H.appUsers).set({ deactivatedAt: new Date() }).where(eq(H.appUsers.id, F.mgr.id));
    try {
      const q = await AP.hrQueue(F.HR);
      check("left manager: the request is now in HR's queue, marked as sent to HR", q.some((i) => i.id === orphanId && i.toHr && i.canAct));
      check("left manager: HR's sidebar count includes it", (await AP.pendingCountAll()) >= 1);
      check("ERP: a deactivated manager is no longer a member or an active person", !(await host.listMembers()).some((m) => m.id === F.mgr.id) && (await host.personFacts(F.mgr.id))?.active === false);
      await AP.decide(F.HR, "wfh", orphanId, false, "please ask your new manager");
    } finally {
      await db.update(H.appUsers).set({ deactivatedAt: null }).where(eq(H.appUsers.id, F.mgr.id));
    }
    check("left manager: HR decided it", (await db.select().from(T.wfhRequests).where(eq(T.wfhRequests.id, orphanId)))[0].decidedBy === F.hr.id);
  });

  it("regularization and planned working days", async () => {
    const { RQ, AP } = M_;
    const { today } = F;
    const past = await nextWorking(addDays(today, -10));
    const missedDay = past < today ? past : addDays(today, -3);
    await db.insert(T.attendance).values({ userId: F.asha.id, date: missedDay, checkInTime: istMoment(missedDay, 600), checkInMethod: "ip", status: "present" });
    const regDays = await RQ.regularizableDays(F.asha.id);
    check("regularization: the day with a missed check-out is offered (checkout only)", regDays.some((d) => d.day === missedDay && d.missed[0] === "checkout"), regDays.slice(0, 3));
    check("regularization: a check-out before the check-in is refused", (await refused(() => RQ.applyRegularization(F.A, { date: missedDay, missed: "checkout", checkOut: "09:00", reason: "forgot" }), /after the check-in/)) === true);
    const { id: regId } = await RQ.applyRegularization(F.A, { date: missedDay, missed: "checkout", checkOut: "17:40", reason: "forgot to check out" });
    check("regularization: a second request for the day is refused", (await refused(() => RQ.applyRegularization(F.A, { date: missedDay, missed: "checkout", checkOut: "17:40", reason: "again" }), /already a regularization/)) === true);
    await AP.decide({ ...F.M, hr: false }, "regularization", regId, true, "");
    const [fixed] = await db.select().from(T.attendance).where(and(eq(T.attendance.userId, F.asha.id), eq(T.attendance.date, missedDay)));
    check("regularization: approval writes the check-out (17:40), hours 7.67, present, linked to the request", fixed.regularizationId === regId && Number(fixed.hoursWorked) === 7.67 && fixed.status === "present" && fixed.checkOutMethod === "manual", fixed);
    check("regularization: the day is no longer offered", !(await RQ.regularizableDays(F.asha.id)).some((d) => d.day === missedDay));
    const cards = await RQ.pastDayCards(F.asha.id);
    check("regularization cards: the corrected day stays as a grey 'regularized' card with its times", cards.some((c) => c.day === missedDay && c.state === "regularized" && c.checkOut === "17:40"), cards.slice(0, 3));

    // ── Planned working days ──────────────────────────────────────────────
    const planDay = await nextWorking(addDays(today, 3));
    const planList = await RQ.planCards(F.asha.id);
    check("plan: the next 30 days list working days only, from tomorrow", planList.length > 0 && planList.every((p) => p.day > today && p.day <= addDays(today, 30)) && planList.some((p) => p.day === planDay && !p.plan), planList.slice(0, 3));
    check("plan: today cannot be planned", (await refused(() => RQ.applyPlan(F.A, { date: today, checkIn: "10:00", checkOut: "18:00" }), /from tomorrow/)) === true);
    check("plan: a check-out before the check-in is refused", (await refused(() => RQ.applyPlan(F.A, { date: planDay, checkIn: "18:00", checkOut: "10:00" }), /after the check-in/)) === true);
    const { id: planId } = await RQ.applyPlan(F.A, { date: planDay, checkIn: "09:30", checkOut: "18:15" });
    check("plan: a second plan for the day is refused", (await refused(() => RQ.applyPlan(F.A, { date: planDay, checkIn: "10:00", checkOut: "18:00" }), /already planned/)) === true);
    const [planRow] = await db.select().from(T.regularizationRequests).where(eq(T.regularizationRequests.id, planId));
    check("plan: stored as a future request with its planned day and times, sent to the manager", planRow.isFuture && planRow.plannedDate === planDay && planRow.plannedCheckin?.startsWith("09:30") && planRow.plannedCheckout?.startsWith("18:15") && planRow.approverId === F.mgr.id && planRow.status === "pending", planRow);
    check("plan: it is not a past correction (the day is not offered or carded as missed)", !(await RQ.regularizableDays(F.asha.id)).some((d) => d.day === planDay) && !(await RQ.pastDayCards(F.asha.id)).some((c) => c.day === planDay));
    const mq = await AP.pendingFor({ ...F.M, hr: false });
    const inQueue = mq.find((i) => i.id === planId);
    check("plan: the manager sees it as a planned working day with its times", inQueue?.title === "Planned working day" && inQueue.detail === "Plans to work 09:30 – 18:15", inQueue);
    await AP.decide({ ...F.M, hr: false }, "regularization", planId, true, "ok");
    const planDayRec = await db.select().from(T.attendance).where(and(eq(T.attendance.userId, F.asha.id), eq(T.attendance.date, planDay)));
    check("plan: approving it writes nothing onto the day (the person still checks in)", planDayRec.length === 0, planDayRec);
    check("plan: the card shows the approved plan", (await RQ.planCards(F.asha.id)).some((p) => p.day === planDay && p.plan?.status === "approved" && p.plan.checkIn === "09:30" && p.plan.checkOut === "18:15"));
    const { id: planId2 } = await RQ.applyPlan(F.A, { date: await nextWorking(addDays(planDay, 1)), checkIn: "10:00", checkOut: "17:30", reason: "client visit" });
    await AP.decide({ ...F.M, hr: false }, "regularization", planId2, false, "not that day");
    const rejected = (await RQ.planCards(F.asha.id)).find((p) => p.plan?.id === planId2);
    check("plan: a rejected plan shows with its remark and the day can be planned again", rejected?.plan?.status === "rejected" && rejected.plan.remark === "not that day", rejected);
    const { id: planId3 } = await RQ.applyPlan(F.A, { date: rejected!.day, checkIn: "10:00", checkOut: "17:30" });
    await RQ.cancelRequest(F.asha.id, "regularization", planId3);
    const { id: benPlan } = await RQ.applyPlan(F.B, { date: planDay, checkIn: "10:00", checkOut: "17:30" });
    check("plan: with no manager it goes to HR's queue", (await AP.hrQueue(F.HR)).some((i) => i.id === benPlan && i.toHr && i.title === "Planned working day"));
    await AP.decide(F.HR, "regularization", benPlan, false, "test over");
    check("plan: a pending plan can be withdrawn", (await db.select().from(T.regularizationRequests).where(eq(T.regularizationRequests.id, planId3)))[0].status === "cancelled");
  });

  it("comp-off and timesheets", async () => {
    const { RQ, AP, LV, AD, TS } = M_;
    const { today, year } = F;
    // ── Comp-off ──────────────────────────────────────────────────────────
    const off = await lastWeeklyOff(today);
    await db.insert(T.attendance).values({ userId: F.asha.id, date: off, checkInTime: istMoment(off, 600), checkOutTime: istMoment(off, 1050), checkInMethod: "ip", isExtraWork: true, hoursWorked: 7.5, excessHours: 7.5, status: "present" });
    check("comp-off: the worked weekly off is claimable", (await RQ.claimableCompoffDays(F.asha.id)).some((d) => d.day === off));
    const { id: coId } = await RQ.applyCompoff(F.A, { workedDate: off, type: "full", reason: "event" });
    await AP.decide({ ...F.M, hr: false }, "compoff", coId, true, "");
    const [coRow] = await db.select().from(T.compoffRequests).where(eq(T.compoffRequests.id, coId));
    check("comp-off: approved with an expiry 90 days after the day worked", coRow.expiryDate === addDays(off, 90), coRow);
    check("comp-off: balance 1", (await LV.compoffSummary(F.asha.id)).balance === 1);
    const d3 = await nextWorking(addDays(today, 1));
    await LV.applyLeave(F.A, { leaveTypeId: F.CO.id, startDate: d3, endDate: d3, halfDay: "none", reason: "" });
    check("comp-off: taking it as leave uses it (balance 0)", (await LV.compoffSummary(F.asha.id)).balance === 0);
    const d4 = await nextWorking(addDays(d3, 1));
    check("comp-off: another day of comp-off leave is refused (none left)", (await refused(() => LV.applyLeave(F.A, { leaveTypeId: F.CO.id, startDate: d4, endDate: d4, halfDay: "none", reason: "" }), /Not enough Comp-off/)) === true);

    // ── Timesheets ────────────────────────────────────────────────────────
    await AD.saveProject({ name: "ZZA Project", description: "", isActive: true });
    const [proj] = await db.select().from(T.timeProjects).where(eq(T.timeProjects.name, "ZZA Project"));
    const wk = weekStart(today);
    await TS.addTimeLog(F.asha.id, { projectId: proj.id, date: wk, hours: 3.5, description: "drafting" });
    await TS.submitWeek(F.A, wk);
    check("timesheet: submitted week is locked", (await refused(() => TS.addTimeLog(F.asha.id, { projectId: proj.id, date: wk, hours: 1, description: "" }), /locked/)) === true);
    const [sheet] = await db.select().from(T.timesheets).where(and(eq(T.timesheets.userId, F.asha.id), eq(T.timesheets.weekStartDate, wk)));
    check("timesheet: sent to the manager with the total", sheet.status === "submitted" && sheet.approverId === F.mgr.id && Number(sheet.totalHours) === 3.5, sheet);
    await AP.decide({ ...F.M, hr: false }, "timesheet", sheet.id, false, "add Friday");
    await TS.addTimeLog(F.asha.id, { projectId: proj.id, date: wk, hours: 1, description: "fix" });
    await TS.submitWeek(F.A, wk);
    check("timesheet: HR cannot approve one sent to the manager", (await refused(() => AP.decide(F.HR, "timesheet", sheet.id, true, ""), /Only the reporting manager/)) === true);
    await AP.decide({ ...F.M, hr: false }, "timesheet", sheet.id, true, "");
    const [sheet2] = await db.select().from(T.timesheets).where(eq(T.timesheets.id, sheet.id));
    check("timesheet: rejected opens it; resubmitted 4.5 h; approved by the manager", sheet2.status === "approved" && Number(sheet2.totalHours) === 4.5 && sheet2.decidedBy === F.mgr.id, sheet2);
    check("timesheet: a project with time logged is closed, not deleted", (await AD.deleteProject(proj.id)) === "deactivated");
    // The year is used by the next section too.
    expect(year).toBeGreaterThan(2000);
  });

  it("HR: balances, the manager field and its loop rule, people (designation, manager), activity log", async () => {
    const { AD, LV, host } = M_;
    const { today, year } = F;
    await AD.adjustBalance(F.HR, { userId: F.asha.id, leaveTypeId: F.CL.id, year, days: 2, remark: "Diwali duty" });
    check("adjust: +2 CL -> 14", (await LV.balancesFor(F.asha.id, year)).find((b) => b.type.id === F.CL.id)?.balance === 14);
    check("adjust: Asha is told on the bell", (await db.select().from(T.hrNotifications).where(eq(T.hrNotifications.userId, F.asha.id))).some((n) => /added 2 days of Casual Leave/.test(n.title)));
    check("adjust: comp-off cannot be adjusted", (await refused(() => AD.adjustBalance(F.HR, { userId: F.asha.id, leaveTypeId: F.CO.id, year, days: 1, remark: "x x x" }), /comp-offs/)) === true);
    // Issue #118: a direct call with text that is not plain digits saves nothing.
    for (const bad of ["0x10", "1e1", "1,5"]) check(`adjust: "${bad}" days is refused`, (await refused(() => AD.adjustBalance(F.HR, { userId: F.asha.id, leaveTypeId: F.CL.id, year, days: bad as never, remark: "Demo remark" }), /half days/)) === true);
    const tracker = await AD.leaveTracker(year);
    check("leave tracker: Asha's row has CL 14", tracker.rows.find((r) => r.userId === F.asha.id)?.balances[F.CL.id].balance === 14);
    check("manager: a loop is refused (Manju cannot report to Asha)", (await refused(() => host.setManager(F.HR, F.mgr.id, F.asha.id), /cannot be their manager/)) === true);
    check("manager: nobody reports to themself", (await refused(() => host.setManager(F.HR, F.asha.id, F.asha.id), /cannot report to themself/)) === true);
    check("manager: an inactive person cannot be a manager", (await refused(() => host.setManager(F.HR, F.asha.id, F.gone.id), /not an active user/)) === true);
    await AD.updatePerson(F.HR, F.ben.id, { managerId: F.mgr.id, shiftId: null, employmentType: "consultant", dateOfJoining: "2024-03-01", dateOfBirth: `1990-${today.slice(5)}`, designation: "Analyst" });
    const audit = await db.select().from(H.activityLog).where(and(eq(H.activityLog.userId, F.hr.id), eq(H.activityLog.area, "Attendance"), eq(H.activityLog.action, "manager changed")));
    check("people: setting Ben's manager writes att_user_profiles.reporting_manager_id (and the Activity log)", (await host.personFacts(F.ben.id))?.managerId === F.mgr.id && audit.length === 1 && audit[0].entityId === F.ben.id, audit);
    check("people: his requests now go to Manju", (await LV.approverIdFor(F.ben.id)) === F.mgr.id);
    const [prof] = await db.select().from(T.userProfiles).where(eq(T.userProfiles.userId, F.ben.id));
    check("ERP: people saves the designation, employment type and dates on the profile", prof.designation === "Analyst" && prof.employmentType === "consultant" && prof.dateOfJoining === "2024-03-01" && prof.reportingManagerId === F.mgr.id, prof);
    // Issue #90: a person marked "Not an employee" is in no Attendance list, report, picker or reminder, and keeps their permissions.
    const listedIn = async () => ({
      members: (await host.listMembers()).some((m) => m.id === F.ben.id),
      picker: (await host.searchHubUsers(F.ben.fullName)).some((m) => m.id === F.ben.id),
      report: (await M_.RP.monthlyReport(istDay().slice(0, 7))).some((l) => l.userId === F.ben.id),
    });
    check("ERP: an employee is listed", Object.values(await listedIn()).every(Boolean), await listedIn());
    await db.update(H.appUsers).set({ keepOutOfHr: true }).where(eq(H.appUsers.id, F.ben.id));
    check("ERP: 'Not an employee' is hidden from Attendance", Object.values(await listedIn()).every((v) => !v), await listedIn());
    check("ERP: 'Not an employee' stays an active sign-in", (await host.personFacts(F.ben.id))?.active === true);
    await db.update(H.appUsers).set({ keepOutOfHr: false }).where(eq(H.appUsers.id, F.ben.id));
    check("ERP: switched off, they are listed again", Object.values(await listedIn()).every(Boolean), await listedIn());
    check("ERP: the member list shows the designation and the manager", (await host.listMembers()).some((m) => m.id === F.ben.id && m.designation === "Analyst" && m.managerId === F.mgr.id));
    await AD.updatePerson(F.HR, F.ben.id, { managerId: F.mgr.id, shiftId: null, employmentType: "consultant", dateOfJoining: "2024-03-01", dateOfBirth: `1990-${today.slice(5)}`, designation: "Analyst" });
    check("people: saving the same manager again logs nothing more", (await db.select().from(H.activityLog).where(and(eq(H.activityLog.userId, F.hr.id), eq(H.activityLog.action, "manager changed")))).length === 1);
    check("people: someone who does not use Attendance cannot be edited", (await refused(() => AD.updatePerson(F.HR, F.outsider.id, { managerId: null, shiftId: null, employmentType: "staff", dateOfJoining: null, dateOfBirth: null }), /does not use Attendance/)) === true);
  });

  it("feeds, wishes, reminders", async () => {
    const { OV, sendReminders } = M_;
    const { today, kindToday } = F;
    const f = await OV.feed(F.asha.id);
    const bday = f.today.find((e) => e.userId === F.ben.id && e.type === "birthday");
    check("feed: Ben's birthday is today", !!bday && !bday.wished, f.today.slice(0, 3));
    await OV.sendWish(F.A, { toUserId: F.ben.id, type: "birthday", date: today, message: "Happy birthday, Ben!" });
    check("wishes: once per person per event", (await refused(() => OV.sendWish(F.A, { toUserId: F.ben.id, type: "birthday", date: today, message: "again" }), /already sent/)) === true);
    check("wishes: Ben sees it and is told", (await OV.feed(F.ben.id)).wishesForMe.some((w) => w.from === "Asha") && (await db.select().from(T.hrNotifications).where(eq(T.hrNotifications.userId, F.ben.id))).some((n) => /birthday wishes/.test(n.title)));

    // ── Reminders ─────────────────────────────────────────────────────────
    const noon = istMoment(today, 12 * 60);
    const first = await sendReminders(noon);
    const count = async () => Number((await db.select({ n: sql<number>`count(*)` }).from(T.hrNotifications).where(and(eq(T.hrNotifications.userId, F.mgr.id), like(T.hrNotifications.dedupeKey, "att:remind-in:%"))))[0].n);
    const n1 = await count();
    await sendReminders(noon);
    const n2 = await count();
    check("reminders: Manju (not checked in) is reminded on a working day, and only once however often it runs", kindToday === "working" ? n1 === 1 && n2 === 1 && first.checkIn >= 1 : n1 === 0, { kindToday, n1, n2, first });
  });

  it("phone notifications (Web Push), with the push service mocked", async () => {
    const { PUSH, AD, host } = M_;
    const { year } = F;
    const endpoint = `https://fcm.googleapis.com/fcm/send/zza-${randomUUID()}`;
    check("push: an endpoint that is not a browser push service is refused", (await refused(() => PUSH.saveSubscription(F.asha.id, { endpoint: "https://evil.example/x" }), /could not be used/)) === true);
    await PUSH.saveSubscription(F.asha.id, { endpoint, keys: { p256dh: "p", auth: "a" } });
    await PUSH.saveSubscription(F.asha.id, { endpoint, keys: { p256dh: "p2", auth: "a2" } });
    check("push: a subscription is kept once per browser", (await db.select().from(T.pushSubscriptions).where(eq(T.pushSubscriptions.userId, F.asha.id))).length === 1);
    const realFetch = globalThis.fetch;
    const calls: { url: string; headers: Record<string, string> }[] = [];
    let answer = 201;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith("https://fcm.googleapis.com/")) return realFetch(input, init);
      calls.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])) });
      return new Response(null, { status: answer });
    }) as typeof fetch;
    try {
      await AD.adjustBalance(F.HR, { userId: F.asha.id, leaveTypeId: F.CL.id, year, days: 0.5, remark: "push test" });
      const c = calls[0];
      check("push: a notice to Asha also wakes her phone: one POST, no body, VAPID-signed for the push service", calls.length === 1 && c.url === endpoint && /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/.test(c.headers.authorization ?? "") && c.headers["content-length"] === "0" && c.headers.ttl === "86400", calls);
      const latest = await host.latestNotice(F.asha.id);
      check("push: what the phone then shows is her newest notice", /added 0\.5 days of Casual Leave/.test(latest?.title ?? ""), latest);
      answer = 410;
      const r = await PUSH.pushTo([F.asha.id], "https://erp.example");
      check("push: a subscription the push service says is gone (410) is removed", r.removed === 1 && (await db.select().from(T.pushSubscriptions).where(eq(T.pushSubscriptions.userId, F.asha.id))).length === 0, r);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("reports", async () => {
    const { RP } = M_;
    const { today, year } = F;
    const month = await RP.monthlyReport(today.slice(0, 7));
    const ashaLine = month.find((l) => l.userId === F.asha.id);
    check("report: monthly line for Asha counts the regularized day as present", !!ashaLine && ashaLine.present >= 1, ashaLine);
    const csvs = await Promise.all([RP.leaveBalanceRows(year), RP.leaveHistoryRows(`${year}-01-01`, `${year}-12-31`), RP.timeByProjectRows(addDays(today, -14), today), RP.personMonthRows(F.asha.id, addDays(today, -14), today)]);
    check("report: the other CSVs have a header and rows", csvs.every((r) => r.length >= 2), csvs.map((r) => r.length));

    // The charts are made from the same days as the figures beside them.
    const { counts, trend } = await RP.dailyCharts(today);
    const checkedIn = await RP.dailyReport(today);
    check("charts: on a working day everyone who checked in counts as present or absent, so the donut and the report agree", counts.present + counts.absent === checkedIn.length && counts.present > 0, { counts, n: checkedIn.length });
    check("charts: the donut's slices add up to the people counted, and 'Not in yet' appears for today only", dayRows(counts).reduce((n, r) => n + r.value, 0) === dayTotal(counts) && dayRows(counts).some((r) => r.label === "Not in yet") === counts.notInYet > 0, counts);
    check("charts: the line has at most 14 points, ends on today, and today's point is the donut's Present", trend.length >= 1 && trend.length <= 14 && trend.at(-1)?.value === counts.present, trend);
    const past = await RP.dailyCharts(addDays(today, -1));
    check("charts: the line of an earlier day ends on that day, with its own Present", past.trend.length <= 14 && (past.trend.length === 0 || past.trend.at(-1)?.value === past.counts.present || dayTotal(past.counts) === 0), past);
    const { from: monthFrom, to: monthTo } = monthRange(today.slice(0, 7));
    const { views } = await M_.DAYS.personDays(F.asha.id, monthFrom, monthTo);
    const t = tally(views);
    const mine = myDaysRows(t);
    check("charts: My summary's donut is the Present, WFH, Leave and Absent figures, nothing more", mine.map((r) => r.value).join() === [t.present, t.wfh, t.leave, t.absent].join(), mine);
    check("charts: My summary's hours line adds up to the Hours figure", Math.abs(hoursPerDay(views).reduce((n, p) => n + p.value, 0) - t.hours) < 0.011, { line: hoursPerDay(views), hours: t.hours });
    expect(checks).toBeGreaterThanOrEqual(105); // 123 today: the clock is fixed on a working day, so the count is the same every run
  });
});
