/**
 * Inventory: changing an item or a supplier needs a reason (ACDRI's rule everywhere, MOM), against a real database. Run it on its OWN
 * test database (database tests drop and rebuild the one they use, and other sessions share the default one):
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_invreason npx vitest run --project db tests/inventory-edit-reason.db.test.ts
 *
 * - adding an item or a supplier asks for no reason;
 * - changing one without a reason (or with a too short one) is refused, and nothing is changed;
 * - with a reason it is changed, and the reason sits in History next to what changed.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import "@/lib/activity"; // makes the record histories also go to the Activity log (for a signed-in person)
import { setActorResolver } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { EMPTY_ITEM_FORM, EMPTY_SUPPLIER_FORM } from "@/lib/validation/inventory";
import { testDb } from "./helpers";
import { historyOf, setupPurchase, userAs, type PurchaseCast } from "./purchase-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

let c: PurchaseCast;
beforeEach(() => setActorResolver(async () => c.logReader));
afterEach(() => setActorResolver(async () => null));

describe.skipIf(skip)("Inventory: a reason when an item or a supplier is changed", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
  }, 240_000);
  afterAll(() => pool.end());

  const itemValues = async () => {
    const [cat] = await db.select().from(s.invCategories).limit(1);
    const [unit] = await db.select().from(s.invUnits).limit(1);
    return { ...EMPTY_ITEM_FORM, name: "Demo reason resin", categoryId: cat.id, unitId: unit.id, reorderLevel: "10", reorderQty: "20" };
  };

  it("an item: adding asks for no reason; changing needs one, and it is kept in History", async () => {
    const { saveItemAction } = await import("@/lib/actions/inventory");
    current = userAs("Store", c.store);
    const added = await saveItemAction(null, await itemValues());
    expect(added).toMatchObject({ ok: true });
    const id = (added as { data: { id: string } }).data.id;

    const edited = { ...(await itemValues()), name: "Demo reason resin (grey)" };
    for (const bad of [undefined, "", "   ", "no"]) {
      const r = await saveItemAction(id, edited, undefined, bad);
      expect(r).toMatchObject({ ok: false });
      expect((r as { message: string }).message).toMatch(/why/i);
    }
    expect((await db.select().from(s.invItems).where(eq(s.invItems.id, id)))[0].name).toBe("Demo reason resin"); // nothing changed

    const ok = await saveItemAction(id, edited, undefined, "The supplier changed the grade.");
    expect(ok).toMatchObject({ ok: true });
    expect((await db.select().from(s.invItems).where(eq(s.invItems.id, id)))[0].name).toBe("Demo reason resin (grey)");
    const changed = (await historyOf(db, "inv_item", id)).filter((h) => h.action === "changed");
    expect(changed).toHaveLength(1);
    expect(changed[0].summary).toContain("Reason: The supplier changed the grade.");
    current = null;
  });

  it("a supplier: adding asks for no reason; changing needs one, and it is kept in History", async () => {
    const { saveSupplierAction } = await import("@/lib/actions/inventory");
    current = userAs("Store", c.store);
    const added = await saveSupplierAction(null, { ...EMPTY_SUPPLIER_FORM, name: "Demo reason supplier" });
    expect(added).toMatchObject({ ok: true });
    const id = (added as { data: { id: string } }).data.id;

    const edited = { ...EMPTY_SUPPLIER_FORM, name: "Demo reason supplier", phone: "9876543210" };
    for (const bad of [undefined, "", "   ", "no"]) {
      expect(await saveSupplierAction(id, edited, bad)).toMatchObject({ ok: false });
    }
    expect((await db.select().from(s.invSuppliers).where(eq(s.invSuppliers.id, id)))[0].phone ?? "").not.toContain("9876543210");

    expect(await saveSupplierAction(id, edited, "The number was out of date.")).toMatchObject({ ok: true });
    const changed = (await historyOf(db, "supplier", id)).filter((h) => h.action === "changed");
    expect(changed).toHaveLength(1);
    expect(changed[0].summary).toContain("Reason: The number was out of date.");
    current = null;
  });

  it("a person without the permission is still refused first", async () => {
    const { saveItemAction } = await import("@/lib/actions/inventory");
    current = userAs("Viewer", c.admin);
    expect(await saveItemAction(null, await itemValues())).toMatchObject({ ok: false });
    current = null;
  });
});
