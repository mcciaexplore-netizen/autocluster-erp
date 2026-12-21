/**
 * The Management dashboard's foundation (Module 11, part 2): its module switch, who opens it, who may change the financial-year month,
 * and what the page gives each person. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_m11a npx vitest run --project db tests/dashboard.db.test.ts
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDashSettings } from "@/db/dashboard-common";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { setActivityHook, type WriterActivity } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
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
let admin = "";
let md = "";
let finance = "";
let hod = "";
let execution = "";
const reported: WriterActivity[] = [];
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};
const setDashboard = (on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["dashboard"] }).where(eq(s.settings.id, 1));

describe.skipIf(skip)("the Management dashboard: foundation (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    admin = await person(db, "Alok Admin");
    md = await person(db, "Mona Md");
    finance = await person(db, "Farah Finance");
    hod = await person(db, "Hari Hod");
    execution = await person(db, "Esha Execution");
    await giveRole(db, admin, "Admin");
    await giveLevel(db, md, 13);
    await giveLevel(db, finance, 11);
    await giveLevel(db, hod, 4);
    await giveLevel(db, execution, 6);
    await inDepartment(db, hod, "ENV");
    await inDepartment(db, execution, "ENV");
    await setDashboard(true);
    setActivityHook(async (_conn, e) => void reported.push(e)); // the app forwards these to the Activity log; here they are collected
  }, 240_000);
  afterAll(async () => {
    current = null;
    await pool.end();
  });

  it("the settings row is there from the start: the financial year begins in April", async () => {
    expect((await getDashSettings(db)).fyStartMonth).toBe(4);
  });

  it("the AGM-level, Accounts, head-of-department and Admin people open the page; the execution team does not", async () => {
    const { getDashboardPage } = await import("@/lib/dashboard-data");
    for (const who of [md, finance, hod, admin]) {
      await as(who);
      const d = await getDashboardPage({});
      expect(d.fyStartMonth).toBe(4);
      expect(d.ctx.range.kind).toBe("month");
    }
    await as(execution);
    await expect(getDashboardPage({})).rejects.toMatchObject(FORBIDDEN);
    await as(null);
    await expect(getDashboardPage({})).rejects.toBeDefined();
  });

  it("a head of department is limited to their own department; the MD and Accounts are not", async () => {
    const { getDashboardPage } = await import("@/lib/dashboard-data");
    await as(hod);
    expect((await getDashboardPage({})).limitedTo).toEqual(["ENV"]);
    await as(md);
    expect((await getDashboardPage({})).limitedTo).toBeNull();
    await as(finance);
    expect((await getDashboardPage({})).limitedTo).toBeNull();
  });

  it("the page opens on this month, and any other range in the address is read with the financial-year start", async () => {
    const { getDashboardPage } = await import("@/lib/dashboard-data");
    await as(md);
    const d = await getDashboardPage({ range: "year", on: "2026-12-19" });
    expect([d.ctx.range.from, d.ctx.range.to]).toEqual(["2026-04-01", "2027-03-31"]);
    const c = await getDashboardPage({ range: "custom", from: "2026-12-10", to: "2026-12-01" });
    expect([c.ctx.range.kind, c.ctx.range.from, c.ctx.range.to]).toEqual(["custom", "2026-12-01", "2026-12-10"]);
    // Nonsense in the address falls back to this month, never to "all dates".
    const bad = await getDashboardPage({ range: "forever" });
    expect(bad.ctx.range.kind).toBe("month");
  });

  it("only the Admin role changes the month; it needs a real month and the change is reported once", async () => {
    const { saveDashboardSettingsAction } = await import("@/lib/actions/dashboard-settings");
    const { getDashboardSettingsPage, getDashboardPage } = await import("@/lib/dashboard-data");
    for (const who of [md, finance, hod, execution]) {
      await as(who);
      expect(await saveDashboardSettingsAction({ fyStartMonth: 1 })).toMatchObject({ ok: false });
      await expect(getDashboardSettingsPage()).rejects.toMatchObject(FORBIDDEN);
    }
    await as(admin);
    expect(await saveDashboardSettingsAction({ fyStartMonth: 0 })).toMatchObject({ ok: false });
    expect(await saveDashboardSettingsAction({ fyStartMonth: 13 })).toMatchObject({ ok: false });
    expect(await saveDashboardSettingsAction({ fyStartMonth: 2.5 })).toMatchObject({ ok: false });
    expect(await saveDashboardSettingsAction({ fyStartMonth: "April" })).toMatchObject({ ok: false });
    expect((await getDashSettings(db)).fyStartMonth).toBe(4);
    expect((await saveDashboardSettingsAction({ fyStartMonth: 1 })).ok).toBe(true);
    expect((await getDashboardSettingsPage()).fyStartMonth).toBe(1);
    // The same save again says nothing new, so the history does not repeat itself.
    expect((await saveDashboardSettingsAction({ fyStartMonth: 1 })).ok).toBe(true);
    const log = reported.filter((e) => e.entityType === "dash_settings");
    expect(log).toHaveLength(1);
    expect(log[0].summary).toMatch(/January.*was April/);
    // The dashboard now reads the year from January.
    await as(md);
    const d = await getDashboardPage({ range: "year", on: "2026-12-19" });
    expect([d.ctx.range.from, d.ctx.range.to]).toEqual(["2026-01-01", "2026-12-31"]);
    expect(d.fyMonthName).toBe("January");
    await as(admin);
    expect((await saveDashboardSettingsAction({ fyStartMonth: 4 })).ok).toBe(true);
  });

  it("switched off, the page, the settings and the save are all refused, and it works again when switched on", async () => {
    const { saveDashboardSettingsAction } = await import("@/lib/actions/dashboard-settings");
    const { getDashboardPage, getDashboardSettingsPage } = await import("@/lib/dashboard-data");
    await setDashboard(false);
    try {
      await as(admin);
      await expect(getDashboardPage({})).rejects.toMatchObject(FORBIDDEN);
      await expect(getDashboardSettingsPage()).rejects.toMatchObject(FORBIDDEN);
      expect(await saveDashboardSettingsAction({ fyStartMonth: 7 })).toMatchObject({ ok: false });
      // A session read before the switch still holds the permission: the action refuses on its own.
      await setDashboard(true);
      await as(admin);
      await setDashboard(false);
      expect(await saveDashboardSettingsAction({ fyStartMonth: 7 })).toMatchObject({ ok: false, message: expect.stringMatching(/switched off/) });
    } finally {
      await setDashboard(true);
    }
    expect((await getDashSettings(db)).fyStartMonth).toBe(4);
  });
});
