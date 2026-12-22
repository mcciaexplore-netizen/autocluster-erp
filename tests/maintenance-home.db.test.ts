/**
 * The Maintenance home page (Module 9): the four cards (Overdue calibrations, Due soon, Open requests, AMCs ending soon) and the short lists
 * behind them, read from the demo (scripts/demo-maintenance.ts). Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_mnt_home npx vitest run --project db tests/maintenance-home.db.test.ts
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setUpDemoUsers } from "@/db/demo-users";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { createAuth } from "@/lib/auth/better-auth";
import type { CurrentUser } from "@/lib/auth/current-user";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { loadModuleDemos } from "@/scripts/demo-modules";
import { setMaintenance, userFor } from "./maintenance-helpers";
import { clearWipeLeftovers, TEST_DB_URL, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

const FORBIDDEN = { digest: "NEXT_HTTP_ERROR_FALLBACK;403" };
const as = async (name: string | null) => {
  if (!name) return void (current = null);
  const [u] = await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, name));
  current = await userFor(db, u.id);
};

afterAll(async () => {
  current = null;
  delete process.env.DEMO_MODE;
  await pool.end();
});

describe.skipIf(skip)("the Maintenance home page", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    process.env.DEMO_MODE = "true";
    // What an earlier test file leaves behind: the out-of-calibration policy at Block (Issue #73). The demo must start from the default all the same.
    await db.execute(sql`INSERT INTO mnt_settings (id, hard_block_policy) VALUES (1, 'BLOCK') ON CONFLICT (id) DO UPDATE SET hard_block_policy = 'BLOCK'`);
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx); // settings an earlier test file left set (Issues #73, #74)
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, crm: true, inventory: true, planning: true });
    });
    await setUpDemoUsers(db, createAuth(db), { now: new Date("2026-12-20T06:00:00Z") });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await loadModuleDemos(db, TEST_DB_URL, () => {}, { fresh: true });
    await setMaintenance(db, true);
  }, 300_000);

  it("shows the four cards and the lists behind them, worst first", async () => {
    const { getMaintenanceHome } = await import("@/lib/maintenance-data");
    await as("Arjun Mehta"); // Purchase
    const h = await getMaintenanceHome();
    expect(h.cards).toEqual({ overdue: 1, dueSoon: 1, openRequests: 2, urgentRequests: 1, amcsEndingSoon: 1 });
    expect(h.calibration.map((r) => [r.equipmentId, r.cal.state])).toEqual([["DEMO/MC/03", "OVERDUE"], ["DEMO/MC/02", "DUE_SOON"]]);
    expect(h.requests.map((r) => [r.urgency, r.status])).toEqual([["URGENT", "IN_PROGRESS"], ["NORMAL", "OPEN"]]);
    expect(h.requests[0].problem).toMatch(/overheating alarm/);
    expect(h.amcs).toHaveLength(1);
    expect(h.amcs[0]).toMatchObject({ vendorName: "Demo Service Co", machines: 3, st: { state: "ENDING_SOON" } });
    expect(h.tasks.map((t) => [t.equipmentId, t.title])).toEqual([["DEMO/MC/07", "Clean the dust filters"]]);
    expect(h.machines).toEqual({ total: 7, inService: 4, underMaintenance: 1, outOfCalibration: 1, retired: 1 });
    expect(h.leadDays).toEqual({ calibration: 30, amc: 30, pm: 7 });
    expect(JSON.stringify(h)).not.toMatch(/180000|95000/); // the amount of a contract is never on the home page
  });

  it("the buttons follow what each person may do", async () => {
    const { getMaintenanceHome } = await import("@/lib/maintenance-data");
    await as("Arjun Mehta");
    expect((await getMaintenanceHome()).can).toEqual({ add: true, raise: false }); // Purchase adds machines and works requests, it does not raise them
    await as("Suresh Nair"); // HOD
    expect((await getMaintenanceHome()).can).toEqual({ add: true, raise: true });
    await as("Priya Shah"); // Assistant Manager: raises, and adds machines of their own department (Pratik's answer 4)
    expect((await getMaintenanceHome()).can).toEqual({ add: true, raise: true });
    await as("Rohan Deshpande"); // Execution team: sees only
    const view = await getMaintenanceHome();
    expect(view.can).toEqual({ add: false, raise: false });
    expect(view.cards.overdue).toBe(1);
    await as("Board Member"); // MD
    expect((await getMaintenanceHome()).can).toEqual({ add: false, raise: false });
  });

  it("is refused for a person who may not see Maintenance, signed out, and while Maintenance is switched off", async () => {
    const { getMaintenanceHome } = await import("@/lib/maintenance-data");
    await as("Kavita Rao"); // Customer Support
    await expect(getMaintenanceHome()).rejects.toMatchObject(FORBIDDEN);
    await as(null);
    await expect(getMaintenanceHome()).rejects.toBeTruthy();
    await setMaintenance(db, false);
    try {
      for (const name of ["Arjun Mehta", "Demo Admin", "Suresh Nair"]) {
        await as(name);
        await expect(getMaintenanceHome(), name).rejects.toMatchObject(FORBIDDEN);
      }
    } finally {
      await setMaintenance(db, true);
    }
  });
});
