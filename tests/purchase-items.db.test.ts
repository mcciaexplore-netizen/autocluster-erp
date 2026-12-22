/**
 * Purchase, item master import (Module 8, part B), against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_purchase npx vitest run --project db tests/purchase-items.db.test.ts
 *
 * Every file here is made in the test from made-up rows ("Demo ..."): no real item list is in the repository.
 * - preview saves nothing; the preview shows Add, Fill in, Skipped and Problem rows with the reasons;
 * - what is ticked is imported: services only when ticked; the group's department and category, the store name as where it is kept;
 * - the tariff number stays text of any length (leading zeros kept);
 * - an item number that is already there is skipped; nothing typed in the ERP is overwritten, only empty fields are filled;
 * - Excel and CSV both work; files that are too big or have too many rows are refused; permission and the module switch on every action.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import "@/lib/activity"; // makes the record histories also go to the Activity log (for a signed-in person)
import { setActorResolver } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { MAX_MASTER_ROWS, type MasterMapping } from "@/lib/purchase/item-master";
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
let cat = "";
let cat2 = "";
let unit = "";
beforeEach(() => setActorResolver(async () => c.logReader));
afterEach(() => setActorResolver(async () => null));

type Cells = (string | number)[];
const HEADER: Cells = ["ItemNo", "ItemDesc", "Item_Group", "StoreName", "TariffHeadNo"];
async function xlsx(rows: Cells[], name = "demo-items.xlsx"): Promise<File> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Items");
  ws.addRow(HEADER);
  for (const r of rows) ws.addRow(r);
  return new File([new Uint8Array(await wb.xlsx.writeBuffer())], name);
}
const csv = (rows: Cells[], name = "demo-items.csv") => new File([[HEADER, ...rows].map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(",")).join("\r\n")], name);
const MAP = (over: Partial<MasterMapping> = {}): MasterMapping => ({ categoryId: cat, unitId: unit, groups: {}, ...over });
const form = (file: File, mapping: MasterMapping, ticked?: number[]) => {
  const f = new FormData();
  f.set("file", file);
  f.set("mapping", JSON.stringify(mapping));
  if (ticked) f.set("ticked", JSON.stringify(ticked));
  return f;
};
const itemOf = async (code: string) => (await db.select().from(s.invItems).where(eq(s.invItems.code, code)))[0];
const deptsOf = async (id: string) => (await db.select().from(s.invItemDepartments).where(eq(s.invItemDepartments.itemId, id))).map((d) => d.deptCode);
const count = async () => Number((await db.execute<{ n: string }>(sql`select count(*) as n from inv_items`)).rows[0].n);

const ROWS: Cells[] = [
  ["DEMO-A1", "Demo bearing, 6204", "Demo Spares", "Demo Main Store", "0123"],
  ["DEMO-A2", "Demo grease, 500 g", "Demo Consumables", "Demo Main Store", "99"],
  ["DEMO-A3", "Demo gauge calibration", "Demo Services", "", "998399"],
  ["DEMO-A4", "Demo filter", "Demo Spares", "Demo Cabinet 2", "123456789"],
  ["DEMO-A5", "Demo sensor", "", "", ""],
];

describe.skipIf(skip)("Purchase: item master import", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    cat = (await db.select().from(s.invCategories))[0].id;
    cat2 = (await db.select().from(s.invCategories))[1].id;
    unit = (await db.select().from(s.invUnits))[0].id;
  }, 240_000);
  afterAll(() => pool.end());

  const as = (role = "Level 8: Store") => {
    current = userAs(role, c.store);
  };

  describe("the preview", () => {
    it("saves nothing, and shows every row as Add, Fill in, Skipped or Problem with its reason", async () => {
      const { previewItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      const before = await count();
      const r = await previewItemMasterAction(form(await xlsx([...ROWS, ["", "Demo no number", "", "", ""], ["DEMO-A1", "Demo bearing, again", "", "", ""]]), MAP()));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(await count()).toBe(before);
      const { check, choices } = r.data;
      // Two tariff numbers start with 99 (a SAC code): 99 and 998399, so two rows are services.
      expect(check.counts).toEqual({ add: 5, fill: 0, skip: 1, problem: 1, services: 2 });
      expect(check.rows.map((x) => x.status)).toEqual(["ADD", "ADD", "ADD", "ADD", "ADD", "PROBLEM", "SKIP"]);
      expect(check.rows[6].reason).toMatch(/also on row 2/);
      expect(check.groups.map((g) => g.name)).toEqual(["Demo Consumables", "Demo Services", "Demo Spares"]);
      expect(choices.categories.length).toBeGreaterThan(1);
      expect(choices.units.length).toBeGreaterThan(0);
      current = null;
    });

    it("the preview asks for the unit and a category first, and an import is refused until they are chosen", async () => {
      const { previewItemMasterAction, importItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      const p = await previewItemMasterAction(form(await xlsx(ROWS), { categoryId: "", unitId: "", groups: {} }));
      expect(p.ok && p.data.check.mappingProblem).toMatch(/unit/);
      const i = await importItemMasterAction(form(await xlsx(ROWS), { categoryId: "", unitId: "", groups: {} }, [2, 3]));
      expect(i).toMatchObject({ ok: false });
      expect((i as { message: string }).message).toMatch(/unit/);
      expect(await itemOf("DEMO-A1")).toBeUndefined();
      current = null;
    });
  });

  describe("importing", () => {
    it("imports what is ticked: the group's department and category, the store name as where it is kept, the tariff number as text", async () => {
      const { importItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      const dept = (await db.select().from(s.departments).where(eq(s.departments.isLab, true)))[0].code;
      const mapping = MAP({ groups: { "Demo Spares": { deptCode: dept, categoryId: cat2 } } });
      // rows 2 to 6; the service on row 4 is left unticked
      const r = await importItemMasterAction(form(await xlsx(ROWS), mapping, [2, 3, 5, 6]));
      expect(r).toMatchObject({ ok: true, data: { added: 4, filled: 0, skipped: 0 } });
      const a1 = await itemOf("DEMO-A1");
      expect(a1).toMatchObject({ name: "Demo bearing, 6204", categoryId: cat2, unitId: unit, storagePlace: "Demo Main Store", hsnCode: "0123", isActive: true, reorderLevel: "0.000", qtyOnHand: "0.000" });
      expect(await deptsOf(a1.id)).toEqual([dept]);
      expect(await itemOf("DEMO-A2")).toMatchObject({ categoryId: cat, hsnCode: "99" });
      expect(await deptsOf((await itemOf("DEMO-A2")).id)).toEqual([]);
      expect(await itemOf("DEMO-A4")).toMatchObject({ hsnCode: "123456789", storagePlace: "Demo Cabinet 2" });
      expect(await itemOf("DEMO-A5")).toMatchObject({ hsnCode: null, storagePlace: null });
      expect(await itemOf("DEMO-A3")).toBeUndefined(); // the service was not ticked
      const log = await db.select().from(s.activityLog).where(eq(s.activityLog.action, "item import"));
      expect(log.at(-1)!.summary).toMatch(/4 items added/);
      current = null;
    });

    it("a service is imported only when it is ticked", async () => {
      const { importItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      const r = await importItemMasterAction(form(await xlsx(ROWS), MAP(), [4]));
      expect(r).toMatchObject({ ok: true, data: { added: 1 } });
      expect(await itemOf("DEMO-A3")).toMatchObject({ hsnCode: "998399" });
      current = null;
    });

    it("the same file again adds nothing: every item number is already there, and the preview lists each as skipped", async () => {
      const { importItemMasterAction, previewItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      const before = await count();
      const p = await previewItemMasterAction(form(await xlsx(ROWS), MAP()));
      expect(p.ok && p.data.check.rows.map((x) => x.status)).toEqual(["SKIP", "SKIP", "SKIP", "SKIP", "SKIP"]);
      expect(p.ok && p.data.check.rows[0].reason).toMatch(/Already in the item list/);
      // A tick on a skipped row changes nothing.
      expect(await importItemMasterAction(form(await xlsx(ROWS), MAP(), [2, 3, 4, 5, 6]))).toMatchObject({ ok: false });
      expect(await count()).toBe(before);
      current = null;
    });

    it("nothing typed in the ERP is overwritten: only empty fields are filled", async () => {
      const { importItemMasterAction, previewItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      const typed = (await db.insert(s.invItems).values({ code: "DEMO-T1", name: "Demo typed item", categoryId: cat, unitId: unit, hsnCode: "7777", storagePlace: null }).returning())[0];
      const dept = (await db.select().from(s.departments).where(eq(s.departments.isLab, true)))[0].code;
      const file = await xlsx([["DEMO-T1", "Demo a different name", "Demo Spares", "Demo Shelf 9", "8888"]]);
      const mapping = MAP({ groups: { "Demo Spares": { deptCode: dept, categoryId: null } } });
      const p = await previewItemMasterAction(form(file, mapping));
      expect(p.ok && p.data.check.rows[0]).toMatchObject({ status: "FILL", fills: ["where it is kept", "department"], kept: ["HSN or SAC code", "description"] });
      const r = await importItemMasterAction(form(file, mapping, [2]));
      expect(r).toMatchObject({ ok: true, data: { added: 0, filled: 1 } });
      const after = await itemOf("DEMO-T1");
      expect(after).toMatchObject({ name: "Demo typed item", hsnCode: "7777", storagePlace: "Demo Shelf 9", categoryId: cat });
      expect(await deptsOf(typed.id)).toEqual([dept]);
      // Run again: nothing is left to fill.
      const again = await previewItemMasterAction(form(file, mapping));
      expect(again.ok && again.data.check.rows[0].status).toBe("SKIP");
      current = null;
    });

    it("a field filled in meanwhile is never overwritten at import time either", async () => {
      const { previewItemMasterAction, importItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      await db.insert(s.invItems).values({ code: "DEMO-R1", name: "Demo race item", categoryId: cat, unitId: unit });
      const file = await xlsx([["DEMO-R1", "Demo race item", "", "Demo Late Shelf", "4444"]]);
      const p = await previewItemMasterAction(form(file, MAP()));
      expect(p.ok && p.data.check.rows[0].fills).toEqual(["HSN or SAC code", "where it is kept"]);
      await db.update(s.invItems).set({ hsnCode: "5555" }).where(eq(s.invItems.code, "DEMO-R1")); // someone types it after the preview
      expect(await importItemMasterAction(form(file, MAP(), [2]))).toMatchObject({ ok: true }); // the check at import time sees it is now filled
      expect(await itemOf("DEMO-R1")).toMatchObject({ hsnCode: "5555", storagePlace: "Demo Late Shelf" });
      current = null;
    });

    it("a description another item already has is skipped, and an item number in capitals or small letters is the same item", async () => {
      const { previewItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      const p = await previewItemMasterAction(form(await xlsx([["DEMO-N1", "demo BEARING, 6204", "", "", ""], ["demo-a2", "Demo grease, 500 g", "", "", ""]]), MAP()));
      expect(p.ok && p.data.check.rows.map((x) => x.status)).toEqual(["SKIP", "SKIP"]);
      expect(p.ok && p.data.check.rows[0].reason).toMatch(/DEMO-A1/);
      current = null;
    });

    it("works with a CSV file as well", async () => {
      const { importItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      const r = await importItemMasterAction(form(csv([["DEMO-C1", "Demo csv item, with a comma", "Demo Spares", "Demo Store \"A\"", "0456"]]), MAP(), [2]));
      expect(r).toMatchObject({ ok: true, data: { added: 1 } });
      expect(await itemOf("DEMO-C1")).toMatchObject({ name: "Demo csv item, with a comma", storagePlace: 'Demo Store "A"', hsnCode: "0456" });
      current = null;
    });

    it("a tariff number typed as a number in Excel keeps its digits", async () => {
      const { importItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      const r = await importItemMasterAction(form(await xlsx([["DEMO-X1", "Demo numeric tariff", "", "", 8471]]), MAP(), [2]));
      expect(r).toMatchObject({ ok: true, data: { added: 1 } });
      expect(await itemOf("DEMO-X1")).toMatchObject({ hsnCode: "8471" });
      current = null;
    });
  });

  describe("limits and who may do it", () => {
    it("refuses a file that is too big, has too many rows, is not Excel or CSV, or has no columns it needs", async () => {
      const { previewItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      const big = await previewItemMasterAction(form(new File(["x".repeat(901 * 1024)], "big.csv"), MAP()));
      expect(big).toMatchObject({ ok: false });
      expect((big as { message: string }).message).toMatch(/larger than 900 KB/);
      const many = Array.from({ length: MAX_MASTER_ROWS + 1 }, (_, i) => [`M${i}`, `Demo many ${i}`, "", "", ""]);
      const m = await previewItemMasterAction(form(csv(many), MAP()));
      expect((m as { message: string }).message).toMatch(/at most 5000/);
      const pdf = await previewItemMasterAction(form(new File(["x"], "list.pdf"), MAP()));
      expect((pdf as { message: string }).message).toMatch(/Excel file \(\.xlsx\) or a CSV/);
      const nocols = await previewItemMasterAction(form(new File(["Name,Qty\r\nx,1"], "n.csv"), MAP()));
      expect((nocols as { message: string }).message).toMatch(/ItemNo and ItemDesc/);
      const empty = await previewItemMasterAction(new FormData());
      expect((empty as { message: string }).message).toMatch(/choose the file/);
      current = null;
    });

    it("only people with the import right can preview or import; everyone else is refused in plain words", async () => {
      const { previewItemMasterAction, importItemMasterAction } = await import("@/lib/actions/purchase-import");
      for (const role of ["Viewer", "Level 4: HOD", "Level 11: Finance", "Level 12: AGM"]) {
        current = userAs(role, c.hod);
        for (const r of [await previewItemMasterAction(form(await xlsx(ROWS), MAP())), await importItemMasterAction(form(await xlsx(ROWS), MAP(), [2]))]) {
          expect(r, role).toMatchObject({ ok: false });
          expect((r as { message: string }).message).toMatch(/permission/);
        }
      }
      for (const role of ["Level 8: Store", "Manager", "Admin"]) {
        current = userAs(role, c.store);
        expect(await previewItemMasterAction(form(await xlsx(ROWS), MAP())), role).toMatchObject({ ok: true });
      }
      current = null;
    });

    it("with Purchase switched off in Settings > Modules, the import refuses and saves nothing", async () => {
      const { importItemMasterAction } = await import("@/lib/actions/purchase-import");
      as();
      await db.update(s.settings).set({ disabledModules: ["purchase"] }).where(eq(s.settings.id, 1));
      try {
        const r = await importItemMasterAction(form(await xlsx([["DEMO-OFF", "Demo while off", "", "", ""]]), MAP(), [2]));
        expect(r).toMatchObject({ ok: false });
        expect((r as { message: string }).message).toMatch(/switched off|permission/);
        expect(await itemOf("DEMO-OFF")).toBeUndefined();
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      current = null;
    });
  });

  describe("it never runs by itself, and the repository holds no item list", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        if (["node_modules", ".next", ".git", "tests"].includes(n)) return [];
        const p = path.join(dir, n);
        return statSync(p).isDirectory() ? walk(p) : [p];
      });

    it("the import is called only from the action a person triggers", () => {
      const root = path.resolve(__dirname, "..");
      const callers = walk(root)
        .filter((f) => /\.(ts|tsx|mjs|cjs|js)$/.test(f) && !f.endsWith(".test.ts"))
        .filter((f) => /importItemMaster\(/.test(readFileSync(f, "utf8")))
        .map((f) => path.relative(root, f).replace(/\\/g, "/"))
        .sort();
      expect(callers).toEqual(["db/purchase-item-writer.ts", "lib/actions/purchase-import.ts"]);
    });

    it("no spreadsheet or CSV of items is kept in the repository's code, scripts or demo data", () => {
      const root = path.resolve(__dirname, "..");
      const kept = walk(root).filter((f) => /\.(xlsx|xls|csv)$/i.test(f) && !/(node_modules|public)/.test(f)).map((f) => path.relative(root, f).replace(/\\/g, "/"));
      expect(kept.filter((f) => /item|master|hsn|sac/i.test(f))).toEqual([]);
    });
  });
});
