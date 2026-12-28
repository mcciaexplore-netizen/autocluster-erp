/**
 * Admin's foundation (Module 10, part 1): its module switch, who opens it, who sets it up, and what the page gives each person.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_admin npx vitest run --project db tests/admin-settings.db.test.ts
 */
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getAdmSettings } from "@/db/admin-common";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { setActivityHook, type WriterActivity } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import { navFor } from "@/components/layout/nav";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, inDepartment, person, userFor } from "./maintenance-helpers";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const FORBIDDEN = { digest: "NEXT_HTTP_ERROR_FALLBACK;403" };
let adminRole = "";
let level10 = "";
let finance = "";
let md = "";
let agm = "";
let adminHod = "";
let adminAssistant = "";
let otherHod = "";
let otherAssistant = "";
let execution = "";
let adminDept = "";
const reported: WriterActivity[] = [];
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};
const setAdmin = (on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["admin"] }).where(eq(s.settings.id, 1));

describe.skipIf(skip)("Admin: foundation (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    // The Admin department is ADMIN, or ADM where the older demo department of the same meaning exists: use whichever this database has.
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    adminDept = d.code;
    adminRole = await person(db, "Admin Role Tester");
    level10 = await person(db, "Level Ten Tester");
    finance = await person(db, "Finance Tester");
    md = await person(db, "MD Tester");
    agm = await person(db, "AGM Tester");
    adminHod = await person(db, "Admin Head Tester");
    adminAssistant = await person(db, "Admin Assistant Tester");
    otherHod = await person(db, "Other Head Tester");
    otherAssistant = await person(db, "Other Assistant Tester");
    execution = await person(db, "Execution Tester");
    await giveRole(db, adminRole, "Admin");
    await giveLevel(db, level10, 10);
    await giveLevel(db, finance, 11);
    await giveLevel(db, md, 13);
    await giveLevel(db, agm, 12);
    await giveLevel(db, adminHod, 4);
    await giveLevel(db, adminAssistant, 5);
    await giveLevel(db, otherHod, 4);
    await giveLevel(db, otherAssistant, 5);
    await giveLevel(db, execution, 6);
    await inDepartment(db, adminHod, adminDept);
    await inDepartment(db, adminAssistant, adminDept);
    await inDepartment(db, otherHod, "ENV");
    await inDepartment(db, otherAssistant, "ENV");
    await inDepartment(db, execution, adminDept);
    await setAdmin(true);
    setActivityHook(async (_conn, e) => void reported.push(e)); // the app forwards these to the Activity log; here they are collected
  }, 240_000);
  afterAll(async () => {
    current = null;
    await pool.end();
  });

  it("the settings row is there from the start: reminders 60 and 30 days before an agreement ends", async () => {
    const row = await getAdmSettings(db);
    expect([row.expiryReminderFirstDays, row.expiryReminderSecondDays]).toEqual([60, 30]);
  });

  it("Admin, Level 10, Accounts, the AGM, the MD and the Admin department's own heads open it; nobody else does", async () => {
    const { getAdminHome } = await import("@/lib/admin-module-data");
    for (const who of [adminRole, level10, finance, agm, md, adminHod, adminAssistant]) {
      await as(who);
      await expect(getAdminHome()).resolves.toBeDefined();
    }
    // A head of department and an Assistant Manager of another department hold the right only for their own department.
    for (const who of [otherHod, otherAssistant, execution]) {
      await as(who);
      await expect(getAdminHome()).rejects.toMatchObject(FORBIDDEN);
    }
    await as(null);
    await expect(getAdminHome()).rejects.toBeDefined();
  });

  it("the sidebar shows Admin to the same people and to no other head of department", async () => {
    for (const who of [adminRole, level10, finance, agm, md, adminHod, adminAssistant]) {
      await as(who);
      expect(navFor(current!.grants), who).toContain("/admin");
    }
    for (const who of [otherHod, otherAssistant, execution]) {
      await as(who);
      expect(navFor(current!.grants), who).not.toContain("/admin");
    }
  });

  it("who may change things: Level 10, Admin and the Admin department's heads; Accounts, the AGM and the MD only look", async () => {
    const { getAdminHome } = await import("@/lib/admin-module-data");
    const flags = async (who: string) => {
      await as(who);
      return getAdminHome();
    };
    for (const who of [adminRole, level10, adminHod, adminAssistant]) expect((await flags(who)).can.manage, who).toBe(true);
    for (const who of [finance, agm, md]) expect((await flags(who)).can.manage, who).toBe(false);
  });

  it("only the Admin role sets the reminders up; both must be whole days, the second closer than the first, and a change is reported once", async () => {
    const { saveAdminSettingsAction } = await import("@/lib/actions/admin-settings");
    const { getAdminSettingsPage } = await import("@/lib/admin-module-data");
    for (const who of [level10, finance, md, agm, adminHod, adminAssistant, otherHod, execution]) {
      await as(who);
      expect(await saveAdminSettingsAction({ expiryReminderFirstDays: 90, expiryReminderSecondDays: 45 }), who).toMatchObject({ ok: false });
      await expect(getAdminSettingsPage()).rejects.toMatchObject(FORBIDDEN);
    }
    await as(adminRole);
    for (const bad of [
      { expiryReminderFirstDays: 0, expiryReminderSecondDays: 0 },
      { expiryReminderFirstDays: 366, expiryReminderSecondDays: 30 },
      { expiryReminderFirstDays: 60, expiryReminderSecondDays: 60 },
      { expiryReminderFirstDays: 30, expiryReminderSecondDays: 60 },
      { expiryReminderFirstDays: 60.5, expiryReminderSecondDays: 30 },
      { expiryReminderFirstDays: "60", expiryReminderSecondDays: 30 },
    ]) {
      expect(await saveAdminSettingsAction(bad), JSON.stringify(bad)).toMatchObject({ ok: false });
    }
    const row = await getAdmSettings(db);
    expect([row.expiryReminderFirstDays, row.expiryReminderSecondDays]).toEqual([60, 30]);
    expect((await saveAdminSettingsAction({ expiryReminderFirstDays: 90, expiryReminderSecondDays: 45 })).ok).toBe(true);
    expect(await getAdminSettingsPage()).toEqual({ expiryReminderFirstDays: 90, expiryReminderSecondDays: 45, annualEscalationPct: "" });
    // The same save again says nothing new, so the history does not repeat itself.
    expect((await saveAdminSettingsAction({ expiryReminderFirstDays: 90, expiryReminderSecondDays: 45 })).ok).toBe(true);
    const log = reported.filter((e) => e.entityType === "adm_settings");
    expect(log).toHaveLength(1);
    expect(log[0].summary).toMatch(/90 and 45 days.*were 60 and 30/);
    expect((await saveAdminSettingsAction({ expiryReminderFirstDays: 60, expiryReminderSecondDays: 30 })).ok).toBe(true);
  });

  it("the yearly rise in rent is set in the same place: a percentage from 0 to 100, left out keeps it, empty clears it, and a change is reported", async () => {
    const { saveAdminSettingsAction } = await import("@/lib/actions/admin-settings");
    const { getAdminSettingsPage } = await import("@/lib/admin-module-data");
    const days = { expiryReminderFirstDays: 60, expiryReminderSecondDays: 30 };
    for (const who of [level10, finance, md, adminHod]) {
      await as(who);
      expect(await saveAdminSettingsAction({ ...days, annualEscalationPct: 5 }), who).toMatchObject({ ok: false });
    }
    await as(adminRole);
    for (const bad of [-1, 101, 7.123, "7"]) expect(await saveAdminSettingsAction({ ...days, annualEscalationPct: bad }), String(bad)).toMatchObject({ ok: false });
    expect((await getAdminSettingsPage()).annualEscalationPct).toBe("");
    const before = reported.filter((e) => e.entityType === "adm_settings").length;
    expect((await saveAdminSettingsAction({ ...days, annualEscalationPct: 7.5 })).ok).toBe(true);
    expect((await getAdminSettingsPage()).annualEscalationPct).toBe("7.5");
    expect((await saveAdminSettingsAction(days)).ok).toBe(true); // left out: unchanged
    expect((await getAdminSettingsPage()).annualEscalationPct).toBe("7.5");
    expect((await saveAdminSettingsAction({ ...days, annualEscalationPct: 7.5 })).ok).toBe(true); // the same again: nothing new reported
    const lines = reported.filter((e) => e.entityType === "adm_settings").slice(before);
    expect(lines).toHaveLength(1);
    expect(lines[0].summary).toBe("The yearly rise in rent is now 7.5% (was not set).");
    expect((await saveAdminSettingsAction({ ...days, annualEscalationPct: null })).ok).toBe(true);
    expect((await getAdminSettingsPage()).annualEscalationPct).toBe("");
  });

  it("switched off, the page, the settings and the save are all refused, and it works again when switched on", async () => {
    const { saveAdminSettingsAction } = await import("@/lib/actions/admin-settings");
    const { getAdminHome, getAdminSettingsPage } = await import("@/lib/admin-module-data");
    await setAdmin(false);
    try {
      await as(adminRole);
      await expect(getAdminHome()).rejects.toMatchObject(FORBIDDEN);
      await expect(getAdminSettingsPage()).rejects.toMatchObject(FORBIDDEN);
      expect(navFor(current!.grants)).not.toContain("/admin");
      expect(await saveAdminSettingsAction({ expiryReminderFirstDays: 80, expiryReminderSecondDays: 40 })).toMatchObject({ ok: false });
      // A session read before the switch still holds the permission: the action refuses on its own.
      await setAdmin(true);
      await as(adminRole);
      await setAdmin(false);
      expect(await saveAdminSettingsAction({ expiryReminderFirstDays: 80, expiryReminderSecondDays: 40 })).toMatchObject({ ok: false, message: expect.stringMatching(/switched off/) });
    } finally {
      await setAdmin(true);
    }
    const row = await getAdmSettings(db);
    expect([row.expiryReminderFirstDays, row.expiryReminderSecondDays]).toEqual([60, 30]);
  });
});
