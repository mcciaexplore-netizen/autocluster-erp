/**
 * Settings > Quotations, "Facilities to complete" (read only): the facilities in use with no MSME rate and with no unit, with the Rate Card line as a
 * suggestion where exactly one line has the same department and name. Only a person who may change the quotation settings gets it, and loading it
 * changes nothing. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_gaps npx vitest run --project db tests/quotations-settings-gaps.db.test.ts
 * Every name and rate here is made up.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, person, userFor } from "./maintenance-helpers";
import { clearWipeLeftovers, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

const people: Record<string, string> = {};

afterAll(async () => {
  current = null;
  await pool.end();
});

const names = (rows: { name: string }[]) => rows.map((r) => r.name).sort();
const loadGaps = async () => {
  const { getQuoteSettings } = await import("@/lib/quotes-data");
  return (await getQuoteSettings()).gaps;
};

describe.skipIf(skip)("Settings > Quotations: facilities to complete (read only)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
      await loadDemoData(tx, { quiet: true, crm: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    people.admin = await person(db, "Settings Admin");
    await giveRole(db, people.admin, "Admin");
    for (const level of [1, 2, 3, 4, 5]) {
      people[`l${level}`] = await person(db, `Settings Level ${level}`);
      await giveLevel(db, people[`l${level}`], level);
    }
    await db.delete(s.quoteFacilities);
    const unit = (name: string, dept: string, msme: string, oem: string, unitType: "PER_SAMPLE" | "PER_KG") => ({ deptCode: dept, name, unitType, unitLabel: "x", rateMsme: msme, rateOem: oem, effectiveFrom: "2026-01-01" });
    await db.insert(s.services).values([
      unit("Demo gap A", "ENV", "11.00", "70.00", "PER_SAMPLE"), // exactly one line: suggested
      unit("Demo gap B", "ENV", "21.00", "70.00", "PER_KG"), unit("Demo gap B", "ENV", "22.00", "70.00", "PER_SAMPLE"), // two lines: no suggestion
    ]);
    const fac = (name: string, dept: string, over: Partial<typeof s.quoteFacilities.$inferInsert> = {}) => ({ deptCode: dept, name, ratePerHour: "70.00", rateMsme: null, unitCode: null, ...over });
    await db.insert(s.quoteFacilities).values([
      fac("Demo gap A", "ENV"), // no MSME rate, no unit, one Rate Card line
      fac("Demo gap B", "ENV", { rateMsme: "5.00" }), // no unit, two Rate Card lines
      fac("Demo gap C", "ENV", { unitCode: "PER_DAY" }), // no MSME rate, no Rate Card line
      fac("Demo gap D", "ENV", { rateMsme: "6.00", unitCode: "PER_DAY" }), // complete
      fac("Demo gap E", "ENV", { isActive: false }), // not in use: not counted
      fac("Demo gap F", "RPL"), // another department
    ]);
  }, 300_000);

  it("lists, with their department, the facilities in use with no MSME rate and with no unit; counts and names are exact", async () => {
    current = await userFor(db, people.admin);
    const g = await loadGaps();
    expect(names(g.noMsme)).toEqual(["Demo gap A", "Demo gap C", "Demo gap F"]);
    expect(names(g.noUnit)).toEqual(["Demo gap A", "Demo gap B", "Demo gap F"]);
    expect(g.noMsme.length).toBe(3);
    expect(g.noUnit.length).toBe(3);
    const dept = (list: typeof g.noMsme, n: string) => list.find((f) => f.name === n)!.deptName;
    const [env] = await db.select({ n: s.departments.name }).from(s.departments).where(eq(s.departments.code, "ENV"));
    const [rpl] = await db.select({ n: s.departments.name }).from(s.departments).where(eq(s.departments.code, "RPL"));
    expect(dept(g.noMsme, "Demo gap A")).toBe(env.n);
    expect(dept(g.noMsme, "Demo gap F")).toBe(rpl.n);
    current = null;
  });

  it("suggests the Rate Card line's MSME rate and unit only where exactly one line has the same department and name", async () => {
    current = await userFor(db, people.admin);
    const g = await loadGaps();
    expect(g.noMsme.find((f) => f.name === "Demo gap A")!.suggestion).toEqual({ rateMsmePaise: 1_100, rateOemPaise: 7_000, unitCode: "PER_SAMPLE" });
    expect(g.noUnit.find((f) => f.name === "Demo gap A")!.suggestion?.unitCode).toBe("PER_SAMPLE");
    expect(g.noUnit.find((f) => f.name === "Demo gap B")!.suggestion).toBeNull(); // two lines
    expect(g.noMsme.find((f) => f.name === "Demo gap C")!.suggestion).toBeNull(); // no line
    expect(g.noMsme.find((f) => f.name === "Demo gap F")!.suggestion).toBeNull(); // the only line of that name would be in another department
    current = null;
  });

  it("only a person who may change the settings sees it: whoever holds the right gets it, everyone else is refused", async () => {
    const results: Record<string, boolean> = {};
    for (const [label, id] of Object.entries(people)) {
      current = await userFor(db, id);
      const may = can(current, "settings.edit");
      const { getQuoteSettings } = await import("@/lib/quotes-data");
      const got = await getQuoteSettings().then(() => true, () => false);
      expect(got, label).toBe(may);
      results[label] = may;
    }
    expect(results.admin).toBe(true); // somebody sees it
    expect(results.l1).toBe(false); // and somebody does not
    expect(results.l2).toBe(false);
    // Signed out: refused as well.
    current = null;
    const { getQuoteSettings } = await import("@/lib/quotes-data");
    await expect(getQuoteSettings()).rejects.toThrow();
  });

  it("looking at it writes nothing, and filling a facility in (by its own boxes) takes it off the list", async () => {
    current = await userFor(db, people.admin);
    const snapshot = async () => JSON.stringify(await db.select().from(s.quoteFacilities).orderBy(s.quoteFacilities.name));
    const before = await snapshot();
    await loadGaps();
    await loadGaps();
    expect(await snapshot()).toBe(before);
    const { saveFacilityAction } = await import("@/lib/actions/quote-settings");
    const [a] = await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.name, "Demo gap A"));
    expect(await saveFacilityAction({ id: a.id, deptCode: "ENV", name: "Demo gap A", rate: "70", rateMsme: "11", unitCode: "PER_SAMPLE", active: true })).toMatchObject({ ok: true });
    const g = await loadGaps();
    expect(names(g.noMsme)).toEqual(["Demo gap C", "Demo gap F"]);
    expect(names(g.noUnit)).toEqual(["Demo gap B", "Demo gap F"]);
    current = null;
  });

  it("the History keeps the old rates as well as the new ones when a facility is saved (Issue #113 retest)", async () => {
    current = await userFor(db, people.admin);
    const { saveFacilityAction } = await import("@/lib/actions/quote-settings");
    const lines = async (name: string) => (await db.select().from(s.activityLog)).map((a) => a.summary).filter((t) => t.includes(`Facility list of ENV: ${name}`) || t.includes(`Facility list of ENV: added ${name}`));
    expect(await saveFacilityAction({ deptCode: "ENV", name: "Demo hist rig", rate: "600", rateMsme: "500", unitCode: "PER_HOUR", active: true })).toMatchObject({ ok: true });
    const [f] = await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.name, "Demo hist rig"));
    expect(await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo hist rig", rate: "650", rateMsme: "520.50", unitCode: "PER_HOUR", active: true })).toMatchObject({ ok: true });
    // a save that leaves out the MSME rate shows it as it still is
    expect(await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo hist rig", rate: "700", active: true })).toMatchObject({ ok: true });
    const h = await lines("Demo hist rig");
    expect(h).toHaveLength(3);
    expect(h[0]).toContain("added Demo hist rig. MSME rate Rs 500.00. OEM rate Rs 600.00.");
    expect(h[1]).toContain("MSME rate Rs 520.50 (was Rs 500.00). OEM rate Rs 650.00 (was Rs 600.00).");
    expect(h[2]).toContain("MSME rate Rs 520.50 (was Rs 520.50). OEM rate Rs 700.00 (was Rs 650.00).");
    current = null;
  });

  it("a save that leaves out the MSME rate or the unit leaves them as they are; sending them empty still empties them (Issue #113 retest)", async () => {
    current = await userFor(db, people.admin);
    const { saveFacilityAction } = await import("@/lib/actions/quote-settings");
    const get = async (id: string) => (await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.id, id)))[0];
    expect(await saveFacilityAction({ deptCode: "ENV", name: "Demo keep rates", rate: "60", rateMsme: "45", unitCode: "PER_KG", active: true })).toMatchObject({ ok: true });
    const [f] = await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.name, "Demo keep rates"));
    expect(f).toMatchObject({ ratePerHour: "60.00", rateMsme: "45.00", unitCode: "PER_KG" });
    // only the OEM rate and the name are sent (what a client from before the MSME rate sends): the MSME rate and the unit stay
    expect(await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo keep rates", rate: "65", active: true })).toMatchObject({ ok: true });
    expect(await get(f.id)).toMatchObject({ ratePerHour: "65.00", rateMsme: "45.00", unitCode: "PER_KG" });
    // switching it off without the other boxes changes only that
    expect(await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo keep rates", rate: "65", active: false })).toMatchObject({ ok: true });
    expect(await get(f.id)).toMatchObject({ rateMsme: "45.00", unitCode: "PER_KG", isActive: false });
    // sent empty = emptied, as before
    expect(await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo keep rates", rate: "65", rateMsme: "", unitCode: "", active: true })).toMatchObject({ ok: true });
    expect(await get(f.id)).toMatchObject({ rateMsme: null, unitCode: null });
    // a bad value is still refused when sent
    expect((await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo keep rates", rate: "65", rateMsme: "abc", active: true })).ok).toBe(false);
    expect((await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo keep rates", rate: "65", unitCode: "PER_FORTNIGHT", active: true })).ok).toBe(false);
    current = null;
  });

  it("a facility's typed rates are read strictly: hex, exponent, signs and letters are refused and nothing is saved (Issue #112, retest)", async () => {
    current = await userFor(db, people.admin);
    const { saveFacilityAction } = await import("@/lib/actions/quote-settings");
    const [a] = await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.name, "Demo gap A"));
    const before = JSON.stringify(await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.id, a.id)));
    const attempt = (rate: string, rateMsme = "11") => saveFacilityAction({ id: a.id, deptCode: "ENV", name: "Demo gap A", rate, rateMsme, unitCode: "PER_SAMPLE", active: true });
    // the OEM rate and the MSME rate (lib/actions/quote-settings.ts, the two facility rate fields) go through the same strict reader
    for (const bad of ["0x10", "0X1F", "1e1", "1e3", "1E2", "+5", "-5", "12abc", "abc", "1.2.3", "0b11", "\u0663"]) {
      expect((await attempt(bad)).ok, `rate ${bad}`).toBe(false);
      expect((await attempt("70", bad)).ok, `MSME rate ${bad}`).toBe(false);
    }
    expect(JSON.stringify(await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.id, a.id)))).toBe(before);
    expect((await attempt("1,250.50", "11")).ok).toBe(true); // a normal typed rate still works
    const [after] = await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.id, a.id));
    expect(Number(after.ratePerHour)).toBe(1250.5);
    await attempt("70", "11");
    current = null;
  });
});
