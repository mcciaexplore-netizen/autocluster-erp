/**
 * Pratham's list, item 13: "Send to Purchase" on the Reorder list. The ticked items become a DRAFT purchase request in the list of the head of
 * the department (Admin's when urgent). The person who pressed writes and sends nothing; the head completes the draft and sends it. Run it on its
 * OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_reorder_pur npx vitest run --project db tests/reorder-to-purchase.db.test.ts
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@/db/flow-hooks";
import { createItem } from "@/db/inv-master-writer";
import { saveSeries } from "@/db/purchase-settings-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { purRequestLines, purRequests } from "@/db/schema-purchase";
import "@/lib/activity"; // makes the record histories also go to the Activity log
import { setActorResolver } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { emptyRequestInput } from "@/lib/purchase/requests";
import { EMPTY_ITEM_FORM } from "@/lib/validation/inventory";
import { testDb } from "./helpers";
import { userFor } from "./maintenance-helpers";
import { historyOf, setupPurchase, type PurchaseCast } from "./purchase-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

let c: PurchaseCast;
const items: string[] = [];
const as = async (userId: string) => void (current = await userFor(db, userId));
const requests = () => db.select().from(purRequests).orderBy(purRequests.createdAt);
const input = (over: Partial<{ deptCode: string; urgent: boolean; lines: { itemId: string; qty: string }[] }> = {}) => ({ deptCode: "ENV", urgent: false, lines: [{ itemId: items[0], qty: "5" }, { itemId: items[1], qty: "2.5" }], ...over });
const off = async (on: boolean) => {
  const [row] = await db.select({ off: s.settings.disabledModules }).from(s.settings).where(eq(s.settings.id, 1));
  const rest = (row.off ?? []).filter((k) => k !== "purchase");
  await db.update(s.settings).set({ disabledModules: on ? [...rest, "purchase"] : rest }).where(eq(s.settings.id, 1));
};

beforeEach(() => setActorResolver(async () => c.logReader));
afterEach(() => setActorResolver(async () => null));
afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Send to Purchase on the Reorder list (item 13)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    c = await setupPurchase(db);
    // The heads work in their own departments only (a new person otherwise belongs to all of them, and then writes no request).
    await db.update(s.appUsers).set({ allDepartments: false }).where(sql`${s.appUsers.id} in (${c.hod}, ${c.hodOther})`);
    await saveSeries(db, "REQUEST", { prefix: "PR", pattern: "{prefix}/{fy}/{seq4}", scope: "INSTITUTE", reset: "YEAR" }, c.admin);
    const [cat] = await db.select().from(s.invCategories).limit(1);
    const [unit] = await db.select().from(s.invUnits).limit(1);
    for (const name of ["Demo Reorder Gauge", "Demo Reorder Oil", "Demo Reorder Wipes", "Demo Reorder Gloves", "Demo Reorder Tape", "Demo Reorder Filters", "Demo Reorder Bolts", "Demo Reorder Labels"]) items.push((await createItem(db, { ...EMPTY_ITEM_FORM, name, categoryId: cat.id, unitId: unit.id })).id);
  }, 300_000);

  it("a Store person sends the ticked items: a DRAFT in the list of the head of the department, in the head's name, nothing sent for approval", async () => {
    const { sendToPurchaseAction } = await import("@/lib/actions/reorder");
    await as(c.store);
    const r = await sendToPurchaseAction(input());
    expect(r.ok ? "" : r.message).toBe("");
    if (!r.ok) return;
    expect(r.data).toMatchObject({ ownerId: c.hod, ownerName: "Hari HOD-Purchase", urgent: false });
    const [row] = await db.select().from(purRequests).where(eq(purRequests.id, r.data.id));
    expect(row).toMatchObject({ status: "DRAFT", deptCode: "ENV", urgency: "NORMAL", requestedBy: c.hod, requestedByName: "Hari HOD-Purchase" });
    expect(row.requestNo).toBe(r.data.requestNo);
    expect(row.reason).toMatch(/sent to Purchase by Sana Store-Purchase/);
    const lines = await db.select().from(purRequestLines).where(eq(purRequestLines.requestId, row.id)).orderBy(purRequestLines.lineNo);
    expect(lines.map((l) => [l.itemId, Number(l.quantity)])).toEqual([[items[0], 5], [items[1], 2.5]]);
    expect(lines.every((l) => l.description && l.unit)).toBe(true); // the item's name and unit fill in
    // Nothing went for approval and no approval request exists.
    expect((await db.select().from(s.flowRequests).where(eq(s.flowRequests.subjectId, row.id))).length).toBe(0);
  });

  it("History says who sent it and whose list it waits in; the head gets a notice", async () => {
    const [row] = await requests();
    const log = (await historyOf(db, "pur_request", row.id)).map((h) => h.summary);
    expect(log.some((x) => /Sana Store-Purchase sent the Reorder list to Purchase/.test(x) && /waits in the list of Hari HOD-Purchase/.test(x))).toBe(true);
    const notices = await db.select().from(hrNotifications).where(eq(hrNotifications.userId, c.hod));
    expect(notices.some((n) => /Draft purchase request/.test(n.title) && n.link === `/purchase/requests/${row.id}`)).toBe(true);
    expect(await db.select().from(hrNotifications).where(eq(hrNotifications.userId, c.store))).toHaveLength(0);
  });

  it("the head completes it and sends it for approval; the person who pressed never could (they hold no right to write one)", async () => {
    const [row] = await requests();
    const { saveRequestAction, askRequestAction } = await import("@/lib/actions/purchase-requests");
    // The presser: refused outright.
    await as(c.store);
    const mine = await saveRequestAction(row.id, { ...emptyRequestInput(), deptCode: "ENV", title: "Changed by the presser", reason: "x", urgency: "NORMAL" });
    expect(mine.ok).toBe(false);
    const sentByPresser = await askRequestAction(row.id, "Please approve this.");
    expect(sentByPresser.ok).toBe(false);
    // The head: completes (required-by, reason) and sends it.
    await as(c.hod);
    const done = await saveRequestAction(row.id, { ...emptyRequestInput(), deptCode: "ENV", title: row.title, reason: "Stock is low for the next two jobs.", urgency: "NORMAL", requiredBy: "2099-01-15", estimated: "4000", lines: [{ itemId: items[0], description: "", quantity: "5", unit: "" }, { itemId: items[1], description: "", quantity: "2.5", unit: "" }] });
    expect(done.ok ? "" : done.message).toBe("");
    const sent = await askRequestAction(row.id, "Needed for the next two jobs.");
    expect(sent.ok ? "" : sent.message).toBe("");
    expect((await db.select().from(purRequests).where(eq(purRequests.id, row.id)))[0].status).toBe("ASKED");
  });

  it("an urgent draft goes to Admin, the one who writes urgent requests, and Admin can send it", async () => {
    const { sendToPurchaseAction } = await import("@/lib/actions/reorder");
    const { askRequestAction } = await import("@/lib/actions/purchase-requests");
    await as(c.purchase); // a Purchase person presses it too
    const r = await sendToPurchaseAction(input({ urgent: true, lines: [{ itemId: items[2], qty: "10" }] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({ ownerId: c.admin, urgent: true });
    const [row] = await db.select().from(purRequests).where(eq(purRequests.id, r.data.id));
    expect(row).toMatchObject({ status: "DRAFT", urgency: "URGENT", requestedBy: c.admin });
    // Admin completes it (the amount, the date) and sends it; Admin never writes the lines from nothing.
    await as(c.admin);
    const { saveRequestAction } = await import("@/lib/actions/purchase-requests");
    const done = await saveRequestAction(row.id, { ...emptyRequestInput(), deptCode: "ENV", title: row.title, reason: row.reason, urgency: "URGENT", requiredBy: "2099-01-15", estimated: "1500", lines: [{ itemId: items[2], description: "", quantity: "10", unit: "" }] });
    expect(done.ok ? "" : done.message).toBe("");
    const sent = await askRequestAction(row.id, "Needed at once for a customer's job.");
    expect(sent.ok ? "" : sent.message).toBe("");
    // The item now sits in a request that is not finished.
    await as(c.store);
    const again = await sendToPurchaseAction(input({ lines: [{ itemId: items[2], qty: "1" }] }));
    expect(again).toMatchObject({ ok: false });
    expect(again.ok ? "" : again.message).toMatch(/already in purchase request .* not finished/);
  });

  it("only people who see the Reorder list as Store or Purchase may press it; nothing is written for anyone else", async () => {
    const { sendToPurchaseAction } = await import("@/lib/actions/reorder");
    const before = (await requests()).length;
    for (const [who, id] of [["Accounts", c.accounts], ["AGM", c.agm], ["MD", c.md], ["HOD", c.hod]] as const) {
      await as(id);
      const r = await sendToPurchaseAction(input({ lines: [{ itemId: items[3], qty: "1" }] }));
      expect(r.ok, who).toBe(false);
    }
    current = null;
    expect((await sendToPurchaseAction(input({ lines: [{ itemId: items[3], qty: "1" }] }))).ok).toBe(false);
    expect((await requests()).length).toBe(before);
  });

  it("a department with no head, a switched-off department, empty ticks and bad quantities are told in plain words", async () => {
    const { sendToPurchaseAction } = await import("@/lib/actions/reorder");
    await as(c.store);
    const msg = async (over: Parameters<typeof input>[0]) => {
      const r = await sendToPurchaseAction(input({ lines: [{ itemId: items[4], qty: "1" }], ...over }));
      return r.ok ? "" : r.message;
    };
    expect(await msg({ deptCode: "RPT" })).toMatch(/No head is set for RPT/);
    expect(await msg({ deptCode: "NOPE" })).toMatch(/choose the department/);
    expect(await msg({ lines: [{ itemId: items[4], qty: "0" }] })).toMatch(/above zero/);
    expect(await msg({ lines: [{ itemId: items[4], qty: "abc" }] })).toMatch(/above zero/);
    expect(await msg({ lines: [] })).not.toBe("");
    await db.update(s.departments).set({ isActive: false }).where(eq(s.departments.code, "PPF"));
    try {
      expect(await msg({ deptCode: "PPF" })).toMatch(/PPF is switched off/);
    } finally {
      await db.update(s.departments).set({ isActive: true }).where(eq(s.departments.code, "PPF"));
    }
  });

  it("a head who may not write purchase requests is not given a draft they cannot reach", async () => {
    const { sendToPurchaseAction } = await import("@/lib/actions/reorder");
    await db.execute(sql`delete from role_permissions where permission = 'purchase.request' and role_id in (select id from roles where authority_level = 4)`);
    await as(c.store);
    const r = await sendToPurchaseAction(input({ deptCode: "ENV", lines: [{ itemId: items[5], qty: "1" }] }));
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.message).toMatch(/head of ENV cannot write purchase requests yet/);
  });

  it("while Purchase is switched off it is refused, and the loader says so (so the page shows Send to supplier)", async () => {
    const { sendToPurchaseAction } = await import("@/lib/actions/reorder");
    await off(true);
    try {
      await as(c.store);
      const r = await sendToPurchaseAction(input({ lines: [{ itemId: items[6], qty: "1" }] }));
      expect(r.ok).toBe(false);
      const { getReorderList } = await import("@/lib/inventory-data");
      const data = await getReorderList();
      expect(data.toPurchase).toMatchObject({ on: false, may: false, departments: [] });
    } finally {
      await off(false);
    }
    const { getReorderList } = await import("@/lib/inventory-data");
    await as(c.store);
    const on = await getReorderList();
    expect(on.toPurchase.on).toBe(true);
    expect(on.toPurchase.may).toBe(true);
    expect(on.toPurchase.departments.length).toBeGreaterThan(3);
    await as(c.accounts);
    expect((await getReorderList()).toPurchase.may).toBe(false);
    await as(c.purchase);
    expect((await getReorderList()).toPurchase.may).toBe(true);
  });
});
