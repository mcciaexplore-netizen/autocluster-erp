/**
 * Pratham's list, item 7: the amounts on Orders & Billing have their own right, `orders.amounts`. Store keeps the sale prices it holds
 * (Issues #67, #68) but sees no billing amounts; everyone else who sees sale prices still sees them. The SQL file only adds. Run it on its OWN
 * test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_orders_amounts npx vitest run --project db tests/orders-amounts.db.test.ts
 */
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { mayOpenFile } from "@/lib/file-access";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, person, userFor } from "./maintenance-helpers";
import { clearWipeLeftovers, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const FILE = readFileSync("db/manual/2026-12-orders-amounts.sql", "utf8");

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

const people: Record<string, CurrentUser> = {};
const holders = async (perm: string) =>
  (await db.select({ name: s.roles.name, level: s.roles.authorityLevel }).from(s.rolePermissions).innerJoin(s.roles, eq(s.roles.id, s.rolePermissions.roleId)).where(eq(s.rolePermissions.permission, perm))).map((r) => r.name).sort();
const everything = async () => (await db.select({ r: s.rolePermissions.roleId, p: s.rolePermissions.permission }).from(s.rolePermissions)).map((x) => `${x.r}|${x.p}`).sort();

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Orders & Billing amounts follow orders.amounts (item 7)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, inventory: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    for (const [name, level] of [["Store Role Tester", 8], ["Sales Order Role Tester", 3], ["Accounts Role Tester", 11], ["Agm Role Tester", 12], ["Head Role Tester", 4]] as const) {
      const id = await person(db, name);
      await giveLevel(db, id, level);
      people[`L${level}`] = await userFor(db, id);
    }
  }, 300_000);

  it("Store holds the sale prices and stock costs but not orders.amounts; every other level and default role that sees prices holds it", async () => {
    expect(can(people.L8, "money.sale_prices")).toBe(true);
    expect(can(people.L8, "money.stock_costs")).toBe(true);
    expect(can(people.L8, "orders.amounts")).toBe(false);
    for (const level of ["L3", "L4", "L11", "L12"]) expect(can(people[level], "orders.amounts"), level).toBe(true);
    const withPrices = await holders("money.sale_prices");
    const withAmounts = await holders("orders.amounts");
    expect(withAmounts).toEqual(withPrices.filter((n) => n !== "Level 8: Store" && n !== "Store"));
    expect(withAmounts).toEqual(expect.arrayContaining(["Admin", "Manager", "Sales", "Accounts", "Viewer", "Level 3: ERP / Sales Order", "Level 11: Finance", "Level 12: AGM"]));
    expect(withAmounts).not.toContain("Level 8: Store");
    expect(withAmounts).not.toContain("Store");
  });

  it("the Orders board shows no billing amounts to Store and the numbers to everyone else; the stock costs stay as they were", async () => {
    const { getBoardTickets } = await import("@/lib/orders-data");
    current = people.L11;
    const full = await getBoardTickets();
    expect(full.length).toBeGreaterThan(0);
    expect(full.some((t) => t.totalPaise !== null && t.totalPaise > 0)).toBe(true);
    expect(full.some((t) => t.po && t.po.amountPaise !== null)).toBe(true);
    current = people.L8;
    const store = await getBoardTickets();
    expect(store.map((t) => t.id).sort()).toEqual(full.map((t) => t.id).sort());
    for (const t of store) {
      expect([t.listPaise, t.discountPaise, t.taxablePaise, t.gstPaise, t.totalPaise], t.ticketNo).toEqual([null, null, null, null, null]);
      if (t.po) expect(t.po.amountPaise).toBeNull();
      if (t.invoice) expect([t.invoice.amountPaise, t.invoice.leftPaise, t.invoice.paidPaise, t.invoice.tdsPaise]).toEqual([null, null, null, null]);
    }
    // Stock costs follow money.stock_costs, which Store holds: the material cost of a ticket is still shown.
    expect(store.some((t) => t.materialCostPaise !== null)).toBe(true);
  });

  it("a ticket's own page and the Home card also show no amounts to Store", async () => {
    const { getTicketDetail, getOrdersStats, getBoardTickets } = await import("@/lib/orders-data");
    current = people.L11;
    const all = await getBoardTickets();
    const billed = all.find((t) => t.invoice) ?? all[0];
    const asAccounts = await getTicketDetail(billed.id);
    expect(Number(asAccounts!.ticket.totalAmount)).toBeGreaterThan(0);
    expect((await getOrdersStats()).outstandingPaise).not.toBeNull();
    current = people.L8;
    const asStore = await getTicketDetail(billed.id);
    expect(asStore!.ticket.totalAmount).toBeNull();
    expect(asStore!.ticket.taxableValue).toBeNull();
    if (asStore!.po) expect(asStore!.po.amount).toBeNull();
    for (const p of asStore!.payments) expect(p.amount).toBeNull();
    for (const e of asStore!.events) expect(e.message).not.toMatch(/₹|Rs\.?\s?\d/);
    const stats = await getOrdersStats();
    expect([stats.outstandingPaise, stats.overduePaise]).toEqual([null, null]);
    expect(stats.waitingPo).toBeGreaterThanOrEqual(0); // the counts are not money
  });

  it("a PO copy or a tax invoice file (it shows the amounts) opens for orders.amounts, not for Store", async () => {
    for (const kind of ["PO", "INVOICE"] as const) {
      const [f] = await db.select({ id: s.files.id, kind: s.files.kind }).from(s.files).where(eq(s.files.kind, kind)).limit(1);
      expect(f, kind).toBeTruthy();
      expect(await mayOpenFile(db, people.L8, f), `${kind} as Store`).toBe(false);
      expect(await mayOpenFile(db, people.L11, f), `${kind} as Accounts`).toBe(true);
    }
  });

  it("the SQL file only adds orders.amounts, to every role that holds sale prices except Store, and is safe to run twice", async () => {
    // An older database: no role holds orders.amounts yet, and an admin has made a role of their own that sees prices.
    await db.delete(s.rolePermissions).where(eq(s.rolePermissions.permission, "orders.amounts"));
    const [mine] = await db.insert(s.roles).values({ name: "Hand Made Prices", description: "x", isSystem: false }).returning({ id: s.roles.id });
    await db.insert(s.rolePermissions).values([{ roleId: mine.id, permission: "money.sale_prices" }, { roleId: mine.id, permission: "orders.view" }]);
    const before = await everything();
    expect(await holders("orders.amounts")).toEqual([]);
    await pool.query(FILE);
    const after = await everything();
    // Nothing removed: every row there before is still there.
    expect(before.filter((x) => !after.includes(x))).toEqual([]);
    const added = after.filter((x) => !before.includes(x));
    expect(added.every((x) => x.endsWith("|orders.amounts"))).toBe(true);
    const withPrices = await holders("money.sale_prices");
    expect(await holders("orders.amounts")).toEqual(withPrices.filter((n) => n !== "Level 8: Store" && n !== "Store"));
    expect(await holders("orders.amounts")).toContain("Hand Made Prices");
    expect(await holders("orders.amounts")).not.toContain("Level 8: Store");
    // The same list the app itself gives its roles, so a fresh database and an updated one agree.
    expect(added.length).toBe(withPrices.length - withPrices.filter((n) => n === "Level 8: Store" || n === "Store").length);
    await pool.query(FILE);
    expect(await everything()).toEqual(after);
    // No other permission of any role changed.
    const [cnt] = (await db.execute<{ n: number }>(sql`select count(*)::int n from role_permissions where permission <> 'orders.amounts'`)).rows;
    expect(cnt.n).toBe(before.filter((x) => !x.endsWith("|orders.amounts")).length);
  });
});
