/**
 * Stock rules, part (a) of the stock list: completing a stock count that CHANGES quantities, and reversing a stock record, are for the AGM
 * (authority level 12) or the MD (level 13) only, each with a note that says why, and the note goes to History. This is the same rule as
 * "Adjust stock" (tests/stock-adjust-agm-md.db.test.ts). A count with no differences changes nothing, so whoever runs counts still completes it.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_stock_count_reverse npx vitest run --project db tests/stock-count-reverse-agm-md.db.test.ts
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startCount, saveCountLine } from "@/db/count-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { adjustStock } from "@/db/stock-writer";
import { setActivityHook, type WriterActivity } from "@/lib/auth/actor";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { COUNT_NEEDS_NARRATION, ONLY_AGM_OR_MD_COMPLETES_COUNT, ONLY_AGM_OR_MD_REVERSES } from "@/lib/inventory/adjust-rule";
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

const docs = async () => (await db.select().from(s.invDocuments)).length;
const qtyOf = async () => Number((await db.select({ q: s.invItems.qtyOnHand }).from(s.invItems).where(eq(s.invItems.id, itemId)))[0].q);
const countRow = async (id: string) => (await db.select().from(s.invCounts).where(eq(s.invCounts.id, id)))[0];
/** A new count of every item with this item counted at `qty` (the stock now, or a different number). */
async function openCount(counted: number) {
  const c = await startCount(db, {});
  const [line] = await db.select().from(s.invCountLines).where(eq(s.invCountLines.countId, c.id)).then((ls) => ls.filter((l) => l.itemId === itemId));
  await saveCountLine(db, line.id, counted.toFixed(3)); // fixed decimals: 8.2 - 1 is 7.199999999999999 in a computer
  return c.id;
}
/** An adjustment to reverse (made by the writer, not by an action). */
const makeAdjustment = async () => await adjustStock(db, { note: "Made for the reversal test", lines: [{ itemId, direction: "REMOVE", qty: "1", reasonId }] });
const nobodyBut = ["L1", "L2", "L3", "L4", "L5", "L6", "L7", "L8", "L9", "L10", "L11"];

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("completing a count that changes stock, and reversing a record: AGM or MD only", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, inventory: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    for (const level of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
      const id = await person(db, `Stock Role Tester ${level}`);
      await giveLevel(db, id, level);
      people[`L${level}`] = await userFor(db, id);
    }
    const [item] = await db.select({ id: s.invItems.id }).from(s.invItems).where(sql`${s.invItems.qtyOnHand}::numeric > 20 and not ${s.invItems.trackBatches}`).orderBy(sql`${s.invItems.qtyOnHand}::numeric desc`).limit(1); // plenty: the tests use a few units
    itemId = item.id;
    reasonId = (await db.select({ id: s.invAdjustReasons.id }).from(s.invAdjustReasons).limit(1))[0].id;
    await import("@/lib/actions/stock");
    await import("@/lib/actions/counts");
    setActivityHook(async (_conn, e) => void reported.push(e));
  }, 300_000);

  it("Store keeps its rights (nothing is taken away), and the AGM and MD roles never had them", () => {
    for (const p of ["inventory.adjust", "inventory.count"] as const) {
      expect(can(people.L8, p), p).toBe(true);
      expect(can(people.L12, p), p).toBe(false);
      expect(can(people.L13, p), p).toBe(false);
    }
  });

  describe("reversing a stock record", () => {
    it("everyone but the AGM and the MD is refused with one plain sentence, Store with its adjust right included, and nothing is written", async () => {
      const { reverseDocumentAction } = await import("@/lib/actions/stock");
      const doc = await makeAdjustment();
      const before = { docs: await docs(), qty: await qtyOf() };
      for (const level of nobodyBut) {
        current = people[level];
        expect(await reverseDocumentAction(doc.id, "A reason that explains why.", null), level).toEqual({ ok: false, message: ONLY_AGM_OR_MD_REVERSES });
      }
      current = null;
      expect(await reverseDocumentAction(doc.id, "Signed out.", null)).toMatchObject({ ok: false });
      expect({ docs: await docs(), qty: await qtyOf() }).toEqual(before);
    });

    it("an AGM or MD still on a temporary password gets the usual answer, and nothing is written", async () => {
      const { reverseDocumentAction } = await import("@/lib/actions/stock");
      const { CHANGE_PASSWORD_FIRST } = await import("@/lib/auth/guard");
      const doc = await makeAdjustment();
      const before = { docs: await docs(), qty: await qtyOf() };
      for (const level of ["L12", "L13"]) {
        current = { ...people[level], mustChangePassword: true };
        expect(await reverseDocumentAction(doc.id, "A reason that explains why.", null), level).toEqual({ ok: false, message: CHANGE_PASSWORD_FIRST });
      }
      expect({ docs: await docs(), qty: await qtyOf() }).toEqual(before);
    });

    it("the AGM and the MD each reverse a record with a reason; the stock goes back and the reason is in History", async () => {
      const { reverseDocumentAction } = await import("@/lib/actions/stock");
      for (const [level, reason] of [["L12", "Entered against the wrong item"], ["L13", "Duplicate entry"]] as const) {
        const doc = await makeAdjustment();
        current = people[level];
        const before = { docs: await docs(), qty: await qtyOf() };
        const r = await reverseDocumentAction(doc.id, reason, null);
        expect(r.ok, level).toBe(true);
        expect(await docs(), level).toBe(before.docs + 1);
        expect(await qtyOf(), level).toBeCloseTo(before.qty + 1, 6);
        const rev = (await db.select().from(s.invDocuments).where(eq(s.invDocuments.reversesDocId, doc.id)))[0];
        expect(rev.note, level).toBe(`Reversal of ${doc.docNo}: ${reason}`);
        const entry = reported.find((e) => e.entityType === "inv_document" && e.entityId === rev.id);
        expect(entry?.summary, level).toContain("(reversal)");
        expect(entry?.summary, level).toContain(`Note: Reversal of ${doc.docNo}: ${reason}`);
      }
    });

    it("a reason is needed every time: without one nothing changes, even for the AGM or the MD", async () => {
      const { reverseDocumentAction } = await import("@/lib/actions/stock");
      const doc = await makeAdjustment();
      const before = { docs: await docs(), qty: await qtyOf() };
      for (const level of ["L12", "L13"]) {
        current = people[level];
        for (const reason of ["", "  ", "ab"]) {
          const r = await reverseDocumentAction(doc.id, reason, null);
          expect(r.ok, `${level} ${reason}`).toBe(false);
          expect(r.ok ? "" : r.message).toMatch(/short reason/);
        }
      }
      expect({ docs: await docs(), qty: await qtyOf() }).toEqual(before);
    });
  });

  describe("completing a stock count", () => {
    it("a count with no differences changes nothing, so whoever may run counts (Store) still completes it, with no note", async () => {
      const { completeCountAction } = await import("@/lib/actions/counts");
      const countId = await openCount(await qtyOf());
      const before = { docs: await docs(), qty: await qtyOf() };
      current = people.L2; // no counting right: refused as before
      expect(await completeCountAction(countId, null, "")).toMatchObject({ ok: false });
      expect((await countRow(countId)).status).toBe("IN_PROGRESS");
      current = people.L8;
      const r = await completeCountAction(countId, null, "");
      expect(r).toMatchObject({ ok: true, data: { changes: 0, adjustment: null } });
      expect((await countRow(countId)).status).toBe("COMPLETED");
      expect({ docs: await docs(), qty: await qtyOf() }).toEqual(before);
    });

    it("a count that changes quantities is refused for everyone but the AGM and the MD, Store with its counting right included; the count stays open and nothing changes", async () => {
      const { completeCountAction } = await import("@/lib/actions/counts");
      const countId = await openCount((await qtyOf()) - 1);
      const before = { docs: await docs(), qty: await qtyOf() };
      for (const level of nobodyBut.filter((l) => l !== "L2")) {
        current = people[level];
        const r = await completeCountAction(countId, null, "A note that explains why.");
        if (can(people[level], "inventory.count")) expect(r, level).toEqual({ ok: false, message: ONLY_AGM_OR_MD_COMPLETES_COUNT });
        else expect(r.ok, level).toBe(false);
      }
      current = null;
      expect(await completeCountAction(countId, null, "Signed out.")).toMatchObject({ ok: false });
      expect((await countRow(countId)).status).toBe("IN_PROGRESS");
      expect({ docs: await docs(), qty: await qtyOf() }).toEqual(before);
      (globalThis as { __openCount?: string }).__openCount = countId;
    });

    it("an AGM or MD still on a temporary password gets the usual answer; and the AGM or MD needs a note before the stock changes", async () => {
      const { completeCountAction } = await import("@/lib/actions/counts");
      const { CHANGE_PASSWORD_FIRST } = await import("@/lib/auth/guard");
      const countId = (globalThis as { __openCount?: string }).__openCount!;
      const before = { docs: await docs(), qty: await qtyOf() };
      for (const level of ["L12", "L13"]) {
        current = { ...people[level], mustChangePassword: true };
        expect(await completeCountAction(countId, null, "A note that explains why."), level).toEqual({ ok: false, message: CHANGE_PASSWORD_FIRST });
        current = people[level];
        for (const note of ["", "  ", "ab"]) expect(await completeCountAction(countId, null, note), `${level} "${note}"`).toEqual({ ok: false, message: COUNT_NEEDS_NARRATION });
      }
      expect((await countRow(countId)).status).toBe("IN_PROGRESS");
      expect({ docs: await docs(), qty: await qtyOf() }).toEqual(before);
    });

    it("the AGM and the MD each complete a count that changes quantities, with a note: the stock matches the count and the note is in the stock record and History", async () => {
      const { completeCountAction } = await import("@/lib/actions/counts");
      const openOne = (globalThis as { __openCount?: string }).__openCount!;
      const rounds: [string, string, string][] = [["L12", openOne, "Two found short at the recount"], ["L13", "", "One cracked bottle written off"]];
      for (const [level, existing, note] of rounds) {
        const countId = existing || (await openCount((await qtyOf()) - 1));
        const wanted = (await db.select().from(s.invCountLines).where(eq(s.invCountLines.countId, countId))).find((l) => l.itemId === itemId)!.countedQty;
        const before = await docs();
        current = people[level];
        const r = await completeCountAction(countId, null, note);
        expect(r, level).toMatchObject({ ok: true, data: { changes: 1 } });
        expect((await countRow(countId)).status, level).toBe("COMPLETED");
        expect(await docs(), level).toBe(before + 1);
        expect(await qtyOf(), level).toBeCloseTo(Number(wanted), 6);
        const doc = (await db.select().from(s.invDocuments).where(eq(s.invDocuments.type, "ADJ"))).find((d) => d.note?.includes(note))!;
        expect(doc.note, level).toMatch(new RegExp(`^Stock count \\d{2}/\\d{2}/\\d{4} \\(.+\\): ${note}$`));
        const entry = reported.find((e) => e.entityType === "inv_document" && e.entityId === doc.id);
        expect(entry?.summary, level).toContain("Stock adjusted");
        expect(entry?.summary, level).toContain(note);
      }
    });

    it("the AGM and the MD are refused while Inventory is switched off", async () => {
      const { completeCountAction } = await import("@/lib/actions/counts");
      const { reverseDocumentAction } = await import("@/lib/actions/stock");
      const countId = await openCount((await qtyOf()) - 1);
      const doc = await makeAdjustment();
      const [row] = await db.select({ off: s.settings.disabledModules }).from(s.settings).where(eq(s.settings.id, 1));
      await db.update(s.settings).set({ disabledModules: [...(row.off ?? []), "inventory"] }).where(eq(s.settings.id, 1));
      try {
        for (const level of ["L12", "L13"]) {
          current = people[level];
          expect((await completeCountAction(countId, null, "While it is switched off")).ok, level).toBe(false);
          expect((await reverseDocumentAction(doc.id, "While it is switched off", null)).ok, level).toBe(false);
        }
      } finally {
        await db.update(s.settings).set({ disabledModules: row.off ?? [] }).where(eq(s.settings.id, 1));
      }
      expect((await countRow(countId)).status).toBe("IN_PROGRESS");
    });
  });

  it("the screens read the same rule: the buttons are hidden for anyone else and the rule is exactly levels 12 and 13", async () => {
    const { readFileSync } = await import("node:fs");
    const read = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");
    expect(read("app/(app)/inventory/(view)/movements/[id]/page.tsx")).toContain("const canReverse = reversible && mayReverse");
    expect(read("app/(app)/inventory/(view)/counts/[id]/page.tsx")).toContain("mayChangeStock={mayChangeStock}");
    expect(read("components/inventory/counts.tsx")).toContain("if (changes > 0 && !mayChangeStock)");
    for (const f of ["app/(app)/inventory/(view)/movements/[id]/page.tsx", "app/(app)/inventory/(view)/counts/[id]/page.tsx"]) expect(read(f), f).toContain("mayAdjustStock");
    const { STOCK_ADJUST_LEVELS } = await import("@/lib/inventory/adjust-rule");
    expect([...STOCK_ADJUST_LEVELS]).toEqual([12, 13]);
  });
});
