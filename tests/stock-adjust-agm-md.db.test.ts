/**
 * Pratham's list, item 15, as Pratik put it ("AGM or MD only"): only the AGM (authority level 12) or the MD (level 13) adjusts stock, always with
 * a note, and the note goes to History. Nothing is taken away from any role: Store and others keep the right `inventory.adjust`, but the adjust
 * action looks at the person's level. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_stock_agm_md npx vitest run --project db tests/stock-adjust-agm-md.db.test.ts
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { setActivityHook, type WriterActivity } from "@/lib/auth/actor";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ONLY_AGM_OR_MD_ADJUSTS } from "@/lib/inventory/adjust-rule";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, person, userFor } from "./maintenance-helpers";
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

const people: Record<string, CurrentUser> = {};
const reported: WriterActivity[] = [];
let itemId = "";
let reasonId = "";

const adjustDocs = async () => (await db.select().from(s.invDocuments).where(eq(s.invDocuments.type, "ADJ"))).length;
const qtyOf = async () => Number((await db.select({ q: s.invItems.qtyOnHand }).from(s.invItems).where(eq(s.invItems.id, itemId)))[0].q);
const remove = (note: string) => ({ note, lines: [{ itemId, direction: "REMOVE" as const, qty: "1", reasonId }] });

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("only the AGM or the MD adjusts stock (item 15)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, inventory: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    for (const [name, level] of [["Support Role Tester", 1], ["Quote Role Tester", 2], ["Sales Order Role Tester", 3], ["Head Role Tester", 4], ["Assistant Role Tester", 5], ["Execution Role Tester", 6], ["Material Role Tester", 7], ["Store Role Tester", 8], ["Purchase Role Tester", 9], ["Admin Role Tester", 10], ["Accounts Role Tester", 11], ["Agm Role Tester", 12], ["Md Role Tester", 13]] as const) {
      const id = await person(db, name);
      await giveLevel(db, id, level);
      people[`L${level}`] = await userFor(db, id);
    }
    const [item] = await db.select({ id: s.invItems.id }).from(s.invItems).where(sql`${s.invItems.qtyOnHand}::numeric > 5`).limit(1);
    itemId = item.id;
    reasonId = (await db.select({ id: s.invAdjustReasons.id }).from(s.invAdjustReasons).limit(1))[0].id;
    // The actions register the app's own History hook when they load, so load them first and then collect what is reported.
    await import("@/lib/actions/stock");
    await import("@/lib/inventory/adjust-access");
    setActivityHook(async (_conn, e) => void reported.push(e));
  }, 300_000);

  it("Store keeps the right to adjust stock (nothing is taken away), and the AGM and MD roles never had it", () => {
    expect(can(people.L8, "inventory.adjust")).toBe(true);
    expect(can(people.L12, "inventory.adjust")).toBe(false);
    expect(can(people.L13, "inventory.adjust")).toBe(false);
  });

  it("everyone but the AGM and the MD is refused with one plain sentence, signed in with the right or not, and nothing is written", async () => {
    const { adjustStockAction } = await import("@/lib/actions/stock");
    const before = { docs: await adjustDocs(), qty: await qtyOf() };
    for (const level of ["L1", "L2", "L3", "L5", "L6", "L7", "L8", "L4", "L9", "L10", "L11"]) {
      current = people[level];
      const r = await adjustStockAction(remove("A note that explains why."));
      expect(r, level).toEqual({ ok: false, message: ONLY_AGM_OR_MD_ADJUSTS });
    }
    current = null;
    expect(await adjustStockAction(remove("Signed out."))).toMatchObject({ ok: false });
    expect({ docs: await adjustDocs(), qty: await qtyOf() }).toEqual(before);
  });

  it("an AGM or MD still on a temporary password gets the same answer as for every other action, and nothing is written", async () => {
    const { adjustStockAction } = await import("@/lib/actions/stock");
    const { CHANGE_PASSWORD_FIRST } = await import("@/lib/auth/guard");
    const before = { docs: await adjustDocs(), qty: await qtyOf() };
    for (const level of ["L12", "L13"]) {
      current = { ...people[level], mustChangePassword: true };
      expect(await adjustStockAction(remove("A note that explains why.")), level).toEqual({ ok: false, message: CHANGE_PASSWORD_FIRST });
    }
    expect({ docs: await adjustDocs(), qty: await qtyOf() }).toEqual(before);
  });

  it("the AGM and the MD each adjust stock with a note; the stock moves and the note is in History, against the person who did it", async () => {
    const { adjustStockAction } = await import("@/lib/actions/stock");
    for (const [level, note] of [["L12", "Two bottles cracked in transit"], ["L13", "Count came out one short"]] as const) {
      current = people[level];
      const before = { docs: await adjustDocs(), qty: await qtyOf() };
      const r = await adjustStockAction(remove(note));
      expect(r.ok, level).toBe(true);
      expect(await adjustDocs(), level).toBe(before.docs + 1);
      expect(await qtyOf(), level).toBeCloseTo(before.qty - 1, 6);
      const doc = (await db.select().from(s.invDocuments).where(eq(s.invDocuments.type, "ADJ"))).at(-1)!;
      expect(doc.note).toBe(note);
      const entry = reported.find((e) => e.entityType === "inv_document" && e.entityId === doc.id);
      expect(entry?.summary, level).toContain("Stock adjusted");
      expect(entry?.summary, level).toContain(`Note: ${note}`);
    }
  });

  it("a note is needed every time: without one nothing changes, even for the AGM or the MD", async () => {
    const { adjustStockAction } = await import("@/lib/actions/stock");
    const before = { docs: await adjustDocs(), qty: await qtyOf() };
    for (const level of ["L12", "L13"]) {
      current = people[level];
      for (const note of ["", "  ", "ab"]) {
        const r = await adjustStockAction(remove(note));
        expect(r.ok, `${level} ${note}`).toBe(false);
        expect(r.ok ? "" : r.message).toMatch(/short note about why/);
      }
    }
    expect({ docs: await adjustDocs(), qty: await qtyOf() }).toEqual(before);
  });

  it("the AGM and the MD are refused while Inventory is switched off", async () => {
    const { adjustStockAction } = await import("@/lib/actions/stock");
    const [row] = await db.select({ off: s.settings.disabledModules }).from(s.settings).where(eq(s.settings.id, 1));
    await db.update(s.settings).set({ disabledModules: [...(row.off ?? []), "inventory"] }).where(eq(s.settings.id, 1));
    try {
      for (const level of ["L12", "L13"]) {
        current = people[level];
        const r = await adjustStockAction(remove("While it is switched off"));
        expect(r.ok, level).toBe(false);
      }
    } finally {
      await db.update(s.settings).set({ disabledModules: row.off ?? [] }).where(eq(s.settings.id, 1));
    }
  });

  it("the buttons: the page asks the same question, and only the AGM and the MD get a yes", async () => {
    const { mayAdjustStock } = await import("@/lib/inventory/adjust-access");
    for (const level of ["L1", "L2", "L3", "L5", "L6", "L7", "L8", "L4", "L9", "L10", "L11"]) {
      current = people[level];
      expect(await mayAdjustStock(), level).toBe(false);
    }
    for (const level of ["L12", "L13"]) {
      current = people[level];
      expect(await mayAdjustStock(), level).toBe(true);
    }
    current = null;
    expect(await mayAdjustStock()).toBe(false);
  });

  it("the rule is exactly levels 12 and 13, and the buttons, page and action all read it from one place", async () => {
    const { STOCK_ADJUST_LEVELS } = await import("@/lib/inventory/adjust-rule");
    expect([...STOCK_ADJUST_LEVELS]).toEqual([12, 13]);
    const { readFileSync } = await import("node:fs");
    for (const file of ["lib/actions/stock.ts", "lib/inventory/adjust-access.ts"]) expect(readFileSync(file, "utf8"), file).toContain("STOCK_ADJUST_LEVELS");
  });
});
