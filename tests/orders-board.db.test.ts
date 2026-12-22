/**
 * The Orders & Billing board: a ticket card shows the company's name as it is now, not the name from the day the ticket was made
 * (Pratham's list, item 10: old demo names on ticket cards). The ticket keeps its frozen copy for the documents it already made.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_orders_board npx vitest run --project db tests/orders-board.db.test.ts
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/current-user";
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

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("the Orders & Billing board", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" } });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const admin = await person(db, "Admin Role Tester");
    await giveLevel(db, admin, 12); // the AGM level sees every board
    current = await userFor(db, admin);
  }, 300_000);

  it("shows a company's new name on its ticket cards, and keeps the old name on the ticket itself for its documents", async () => {
    const { getBoardTickets } = await import("@/lib/orders-data");
    const before = await getBoardTickets();
    expect(before.length).toBeGreaterThan(0);
    const one = before[0];
    const [t] = await db.select().from(s.tickets).where(eq(s.tickets.id, one.id));
    expect(one.companyName).toBe(t.snapshot.companyName); // untouched company: the same name either way

    await db.update(s.customers).set({ companyName: "Demo Renamed Works Pvt Ltd" }).where(eq(s.customers.id, one.customerId));
    const after = await getBoardTickets();
    const mine = after.filter((x) => x.customerId === one.customerId);
    expect(mine.length).toBeGreaterThan(0);
    for (const x of mine) expect(x.companyName).toBe("Demo Renamed Works Pvt Ltd");
    // Other companies' cards did not change.
    for (const x of after.filter((y) => y.customerId !== one.customerId)) expect(x.companyName).toBe(before.find((b) => b.id === x.id)!.companyName);
    // The ticket's own frozen copy is still the name from the day it was made.
    const [t2] = await db.select().from(s.tickets).where(eq(s.tickets.id, one.id));
    expect(t2.snapshot.companyName).toBe(t.snapshot.companyName);
  });
});
