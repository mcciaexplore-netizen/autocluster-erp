/**
 * Inventory: "Stock in & out" can be filtered by department (MOM), against a real database. Run it on its OWN test database (database
 * tests drop and rebuild the one they use, and other sessions share the default one):
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_invdept npx vitest run --project db tests/inventory-dept-filter.db.test.ts
 *
 * A record belongs to a department when one of its items is kept for that department (Items > Department(s)); a record with items of
 * two departments shows under both; an item kept for no department shows only when no department is chosen.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createItem, createSupplier } from "@/db/inv-master-writer";
import * as s from "@/db/schema";
import { receiveStock } from "@/db/stock-writer";
import type { CurrentUser } from "@/lib/auth/current-user";
import { EMPTY_ITEM_FORM, EMPTY_SUPPLIER_FORM } from "@/lib/validation/inventory";
import { testDb } from "./helpers";
import { setupPurchase, userAs, type PurchaseCast } from "./purchase-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

let c: PurchaseCast;
const docs: Record<"env" | "ppf" | "both" | "none", string> = { env: "", ppf: "", both: "", none: "" };

describe.skipIf(skip)("Inventory: Stock in & out by department", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    const [cat] = await db.select().from(s.invCategories).limit(1);
    const [unit] = await db.select().from(s.invUnits).limit(1);
    const sup = await createSupplier(db, { ...EMPTY_SUPPLIER_FORM, name: "Demo dept supplier" });
    const make = async (name: string, deptCodes: string[]) =>
      (await createItem(db, { ...EMPTY_ITEM_FORM, name, categoryId: cat.id, unitId: unit.id, reorderLevel: "1", reorderQty: "2", deptCodes })).id;
    const env = await make("Demo env item", ["ENV"]);
    const ppf = await make("Demo ppf item", ["PPF"]);
    const none = await make("Demo no-department item", []);
    const get = async (lines: { itemId: string }[]) => (await receiveStock(db, { supplierId: sup.id, lines: lines.map((l) => ({ itemId: l.itemId, qty: "5", rate: "10" })) })).docNo;
    docs.env = await get([{ itemId: env }]);
    docs.ppf = await get([{ itemId: ppf }]);
    docs.both = await get([{ itemId: env }, { itemId: ppf }]);
    docs.none = await get([{ itemId: none }]);
  }, 240_000);
  afterAll(() => pool.end());

  const listed = async (params: Record<string, string> = {}) => {
    const { docFiltersFromParams, listInvDocuments } = await import("@/lib/inventory-data");
    current = userAs("Store", c.store);
    const rows = await listInvDocuments(docFiltersFromParams(params));
    current = null;
    return rows.map((r) => r.docNo).sort();
  };
  const all = () => Object.values(docs).sort();

  it("no department chosen: every record", async () => {
    expect(await listed()).toEqual(all());
  });

  it("a department shows the records with an item kept for it", async () => {
    expect(await listed({ dept: "ENV" })).toEqual([docs.env, docs.both].sort());
    expect(await listed({ dept: "PPF" })).toEqual([docs.ppf, docs.both].sort());
  });

  it("a department nobody uses, or an unreadable one, is not allowed to widen or break the list", async () => {
    expect(await listed({ dept: "ZZZ" })).toEqual([]);
    expect(await listed({ dept: "x'; drop table inv_documents; --" })).toEqual(all()); // not a code: ignored
  });

  it("it combines with the other filters", async () => {
    expect(await listed({ dept: "ENV", type: "OUT" })).toEqual([]);
    expect(await listed({ dept: "ENV", type: "IN" })).toEqual([docs.env, docs.both].sort());
  });
});
