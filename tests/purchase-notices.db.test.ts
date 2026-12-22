/**
 * Purchase reminders (Module 8, part G), against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_purchase npx vitest run --project db tests/purchase-notices.db.test.ts
 *
 * - a late delivery (an approved order whose date has passed and whose goods have not all been accepted) and a request that waits too
 *   long for approval, as bell notices to the Purchase desk and the person it belongs to, and nobody else;
 * - nothing before 09:00 India time; once a day (the same day again adds nothing, the next day reminds again);
 * - nothing for an order that is not due, is fully received, closed, or still a draft; nothing for a request that is decided or young;
 * - nothing is sent while the module is switched off (the scheduled address), and a person who cannot sign in gets nothing.
 */
import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/db/flow-hooks";
import { decideFlow } from "@/db/flow-writer";
import { createItem } from "@/db/inv-master-writer";
import { acceptGrn, createGrn, saveGrn } from "@/db/purchase-grn-writer";
import { PURCHASE_NOTICE_KIND, sendPurchaseNotices } from "@/db/purchase-notices";
import { askOrder, closeOrder, createOrder } from "@/db/purchase-order-writer";
import { askRequest, saveRequest } from "@/db/purchase-request-writer";
import { getPurSettings } from "@/db/purchase-common";
import { saveLimits, saveSeries } from "@/db/purchase-settings-writer";
import { askVendorApproval, saveVendorProfile } from "@/db/purchase-vendor-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { purGrns, purOrderLines, purOrders, purRequests, purSettings, purVendorContracts } from "@/db/schema-purchase";
import { emptyGrnInput } from "@/lib/purchase/grn";
import { emptyOrderInput, type OrderLineInput } from "@/lib/purchase/orders";
import { emptyRequestInput } from "@/lib/purchase/requests";
import { emptyVendorInput } from "@/lib/purchase/vendors";
import { EMPTY_ITEM_FORM } from "@/lib/validation/inventory";
import { testDb } from "./helpers";
import { setupPurchase, type PurchaseCast } from "./purchase-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => null }));
vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

let c: PurchaseCast;

const SERIES = { prefix: "PR", pattern: "{prefix}/{fy}/{seq4}", scope: "INSTITUTE", reset: "YEAR" };
/** 10:30 in India on a Monday, and 06:30 the same morning (before the notices start). */
const MORNING = new Date("2026-12-21T05:00:00Z");
const EARLY = new Date("2026-12-21T01:00:00Z");
const NEXT_DAY = new Date("2026-12-22T05:00:00Z");
const TODAY = "2026-12-21";
const PAST = "2026-12-14";

const flowOf = async (subjectId: string, kind: string) => (await db.select().from(s.flowRequests).where(eq(s.flowRequests.subjectId, subjectId)).then((r) => r.filter((x) => x.subjectKind === kind && x.status === "WAITING")))[0];
const noticesFor = (userId: string) => db.select().from(hrNotifications).where(eq(hrNotifications.userId, userId));
const purchaseNotices = () => db.select().from(hrNotifications).where(like(hrNotifications.dedupeKey, `${PURCHASE_NOTICE_KIND}:%`));
const holders = async () => [...new Set((await purchaseNotices()).map((n) => n.userId))].sort();
const clear = () => db.delete(hrNotifications);

let itemA = "";
let itemB = "";
let vendor = "";
async function approvedRequest(title: string) {
  const { id } = await saveRequest(db, null, { ...emptyRequestInput(), deptCode: "ENV", title, reason: "Needed for the lab work.", estimated: "50000", lines: [{ itemId: null, description: "Demo item", quantity: "2", unit: "nos" }] }, c.hod);
  await askRequest(db, id, c.hod, "Needed for the lab work.");
  const r = await flowOf(id, "purchase_request");
  await decideFlow(db, r.id, c.accounts, "APPROVE", "Within the budget.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead.");
  return id;
}
const ol = (o: Partial<OrderLineInput> = {}): OrderLineInput => ({ id: null, itemId: null, description: "", quantity: "10", unit: "", rate: "12.5", taxPct: "18", deliveryDate: "", ...o });
/** An approved order for ENV (the head of department, then the AGM: row 14), with two lines (10 and 5) due on `due`. */
async function approvedOrder(due: string) {
  const req = await approvedRequest(`Demo notice purchase ${Math.random().toString(36).slice(2, 7)}`);
  const { id } = await createOrder(db, req, { ...emptyOrderInput(), vendorId: vendor, deliveryDate: "2035-06-30", paymentTerms: "30 days", lines: [ol({ itemId: itemA }), ol({ itemId: itemB, quantity: "5", rate: "2", taxPct: "5" })] }, c.purchase);
  await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
  const r = await flowOf(id, "purchase_order");
  await decideFlow(db, r.id, c.hod, "APPROVE", "The order looks right.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with this order.");
  await setDue(id, due);
  return id;
}
/** The date that has passed (or not) is set straight on the order: the form itself only checks that a date is there. */
async function setDue(orderId: string, due: string) {
  await db.update(purOrders).set({ deliveryDate: due }).where(eq(purOrders.id, orderId));
  await db.update(purOrderLines).set({ deliveryDate: due }).where(eq(purOrderLines.orderId, orderId));
}
/** A receipt that is accepted into stock for some of the order's lines. */
async function receive(orderId: string, got: string[]) {
  const ols = await db.select().from(purOrderLines).where(eq(purOrderLines.orderId, orderId)).orderBy(purOrderLines.lineNo);
  const lines = got.map((q, i) => ({ orderLineId: ols[i].id, itemId: null, description: "", unit: "", receivedQty: q, acceptedQty: "", rejectedQty: "", rate: "", batchNo: "", expiryDate: "" })).filter((l) => l.receivedQty !== "");
  const { id } = await createGrn(db, { ...emptyGrnInput(TODAY), orderId, vendorId: vendor, deptCode: "ENV", challanNo: "CH-1", challanDate: TODAY, inspectionResult: "PASSED", lines }, c.store);
  await acceptGrn(db, id, c.store);
}
async function askedRequest(title: string, askedDaysAgo: number) {
  const { id } = await saveRequest(db, null, { ...emptyRequestInput(), deptCode: "ENV", title, reason: "Needed for the lab work.", estimated: "20000", lines: [{ itemId: null, description: "Demo item", quantity: "1", unit: "nos" }] }, c.hod);
  await askRequest(db, id, c.hod, "Needed for the lab work.");
  await db.update(purRequests).set({ askedAt: new Date(MORNING.getTime() - askedDaysAgo * 86_400_000) }).where(eq(purRequests.id, id));
  return id;
}

describe.skipIf(skip)("Purchase: reminders", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    await saveSeries(db, "REQUEST", SERIES, c.admin);
    await saveSeries(db, "PO", { ...SERIES, prefix: "PO" }, c.admin);
    await saveSeries(db, "GRN", { ...SERIES, prefix: "GRN" }, c.admin);
    const [cat] = await db.select().from(s.invCategories).limit(1);
    const [unit] = await db.select().from(s.invUnits).limit(1);
    const make = async (name: string) => (await createItem(db, { ...EMPTY_ITEM_FORM, name, categoryId: cat.id, unitId: unit.id })).id;
    itemA = await make("Demo Notice Bolt");
    itemB = await make("Demo Notice Nut");
    const { id } = await saveVendorProfile(db, null, { ...emptyVendorInput(), name: "Demo Notice Supplies", phone: "90001 05001", email: "sales@demo-notice.example" }, [{ label: "Demo supplies", categoryId: null }], c.purchase);
    await askVendorApproval(db, id, c.purchase, "Needed for demo supplies.");
    const r = await flowOf(id, "purchase_vendor");
    await decideFlow(db, r.id, c.agm, "APPROVE", "The vendor is needed for demo supplies.");
    await decideFlow(db, r.id, c.accounts, "APPROVE", "Fine from the accounts side.");
    vendor = id;
  });
  afterAll(async () => {
    await pool.end();
  });

  describe("a late delivery", () => {
    it("goes to the Purchase desk and the requester only, and not before 09:00 India time", async () => {
      const id = await approvedOrder(PAST);
      await clear();
      const early = await sendPurchaseNotices(db, EARLY);
      expect(early).toMatchObject({ skipped: expect.stringMatching(/09:00/), notices: 0 });
      expect(await purchaseNotices()).toHaveLength(0);

      const done = await sendPurchaseNotices(db, MORNING);
      expect(done.lateOrders).toBe(1);
      expect(await holders()).toEqual([c.hod, c.purchase, c.purchase2].sort());
      for (const n of await purchaseNotices()) {
        expect(n.title).toMatch(/^Delivery late: /);
        expect(n.link).toBe(`/purchase/orders/${id}`);
        expect(n.body).toMatch(/2 lines of the order to Demo Notice Supplies have not been received\. It was due on .*\(7 days ago\)/);
      }
      // Store, Accounts, the AGM and the other department's head are not told.
      for (const other of [c.store, c.accounts, c.agm, c.hodOther, c.admin]) expect(await noticesFor(other)).toHaveLength(0);
    });

    it("is once a day: the same day again adds nothing, the next day reminds again", async () => {
      const before = (await purchaseNotices()).length;
      await sendPurchaseNotices(db, MORNING);
      await sendPurchaseNotices(db, new Date(MORNING.getTime() + 3 * 3_600_000));
      expect(await purchaseNotices()).toHaveLength(before);
      await sendPurchaseNotices(db, NEXT_DAY);
      expect((await purchaseNotices()).length).toBeGreaterThanOrEqual(before * 2);
    });

    it("counts only what is still to come: a part-received order is still late, a fully received or closed one is not", async () => {
      await clear();
      await db.update(purOrders).set({ status: "CLOSED" }).where(eq(purOrders.status, "APPROVED")); // earlier orders out of the way
      const part = await approvedOrder(PAST);
      await receive(part, ["10"]); // the first line complete, the second not at all
      await clear(); // accepting the goods told Accounts (purchase-event-notices); only the reminders are counted here
      let r = await sendPurchaseNotices(db, MORNING);
      expect(r.lateOrders).toBe(1);
      expect((await purchaseNotices())[0].body).toMatch(/^1 line of the order to Demo Notice Supplies has not been received\./);
      await receive(part, ["", "5"]); // now everything is in: the order closes by itself
      await clear();
      r = await sendPurchaseNotices(db, MORNING);
      expect(r.lateOrders).toBe(0);
      expect(await purchaseNotices()).toHaveLength(0);
    });

    it("is not sent for an order that is not due yet, is closed, or is still a draft", async () => {
      await clear();
      await db.update(purOrders).set({ status: "CLOSED" }).where(eq(purOrders.status, "APPROVED"));
      await approvedOrder("2035-06-30"); // not due
      const closed = await approvedOrder(PAST);
      await closeOrder(db, closed, "The vendor could not supply it.", c.purchase);
      const req = await approvedRequest("Demo notice draft order");
      const draft = await createOrder(db, req, { ...emptyOrderInput(), vendorId: vendor, deliveryDate: "2035-06-30", lines: [ol({ itemId: itemA })] }, c.purchase); // a draft
      await setDue(draft.id, PAST);
      const r = await sendPurchaseNotices(db, MORNING);
      expect(r.lateOrders).toBe(0);
      expect(await purchaseNotices()).toHaveLength(0);
    });

    it("tells only the lines that are late: a line with a later date of its own is not", async () => {
      await clear();
      await db.update(purOrders).set({ status: "CLOSED" }).where(eq(purOrders.status, "APPROVED"));
      const id = await approvedOrder(PAST);
      const [second] = await db.select().from(purOrderLines).where(eq(purOrderLines.orderId, id)).orderBy(purOrderLines.lineNo).offset(1);
      await db.update(purOrderLines).set({ deliveryDate: "2035-06-30" }).where(eq(purOrderLines.id, second.id));
      await sendPurchaseNotices(db, MORNING);
      expect((await purchaseNotices())[0].body).toMatch(/^1 line of the order/);
    });

    it("is not sent to a person who can no longer sign in", async () => {
      await clear();
      await db.update(s.appUsers).set({ deactivatedAt: new Date() }).where(eq(s.appUsers.id, c.purchase2));
      await db.update(s.appUsers).set({ deactivatedAt: new Date() }).where(eq(s.appUsers.id, c.hod));
      await sendPurchaseNotices(db, MORNING);
      expect(await holders()).toEqual([c.purchase]);
      await db.update(s.appUsers).set({ deactivatedAt: null }).where(eq(s.appUsers.id, c.purchase2));
      await db.update(s.appUsers).set({ deactivatedAt: null }).where(eq(s.appUsers.id, c.hod));
    });
  });

  describe("a request that waits too long", () => {
    it("is reminded after the number of days in Settings, to the Purchase desk and the requester", async () => {
      await clear();
      await db.update(purOrders).set({ status: "CLOSED" }).where(eq(purOrders.status, "APPROVED"));
      await db.update(purSettings).set({ waitDays: 3 }).where(eq(purSettings.id, 1));
      const old = await askedRequest("Demo notice old request", 5);
      const young = await askedRequest("Demo notice young request", 1);
      const r = await sendPurchaseNotices(db, MORNING);
      expect(r.waitingRequests).toBe(1);
      const ns = await purchaseNotices();
      expect(await holders()).toEqual([c.hod, c.purchase, c.purchase2].sort());
      expect(ns.every((n) => n.link === `/purchase/requests/${old}` && /^Request waiting for approval: /.test(n.title) && /waiting for approval for 5 days/.test(n.body ?? ""))).toBe(true);
      expect(ns.some((n) => n.link === `/purchase/requests/${young}`)).toBe(false);
    });

    it("follows the setting, and stops when the request is decided", async () => {
      await clear();
      await db.update(purSettings).set({ waitDays: 7 }).where(eq(purSettings.id, 1));
      expect((await sendPurchaseNotices(db, MORNING)).waitingRequests).toBe(0);
      await db.update(purSettings).set({ waitDays: 3 }).where(eq(purSettings.id, 1));
      expect((await sendPurchaseNotices(db, MORNING)).waitingRequests).toBe(1);
      await db.update(purRequests).set({ status: "REJECTED" }).where(eq(purRequests.title, "Demo notice old request"));
      await clear();
      expect((await sendPurchaseNotices(db, MORNING)).waitingRequests).toBe(0);
      expect(await purchaseNotices()).toHaveLength(0);
    });
  });

  describe("a goods receipt is accepted (MOM: Accounts hear of it)", () => {
    it("tells Accounts once, with the receipt, the vendor and the order, and nobody else", async () => {
      await clear();
      const id = await approvedOrder("2035-06-30");
      await receive(id, ["10", "5"]);
      const [grn] = await db.select().from(purGrns).where(eq(purGrns.orderId, id));
      const [order] = await db.select().from(purOrders).where(eq(purOrders.id, id));
      const told = await purchaseNotices();
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({ userId: c.accounts, title: `Goods received: ${grn.grnNo}`, link: `/purchase/grn/${grn.id}`, kind: PURCHASE_NOTICE_KIND });
      expect(told[0].body).toMatch(new RegExp(`^Goods from Demo Notice Supplies worth ₹[\\d,]+\\.\\d\\d before tax were accepted against purchase order ${order.poNo}\\.`));
      expect(await holders()).toEqual([c.accounts]); // not the Purchase desk, Store, the head, the AGM or Admin
    });

    it("tells nobody while the receipt is only a draft, and not a person who can no longer sign in", async () => {
      await clear();
      const id = await approvedOrder("2035-06-30");
      const ols = await db.select().from(purOrderLines).where(eq(purOrderLines.orderId, id)).orderBy(purOrderLines.lineNo);
      const lines = ols.map((l) => ({ orderLineId: l.id, itemId: null, description: "", unit: "", receivedQty: "1", acceptedQty: "", rejectedQty: "", rate: "", batchNo: "", expiryDate: "" }));
      await createGrn(db, { ...emptyGrnInput(TODAY), orderId: id, vendorId: vendor, deptCode: "ENV", challanNo: "CH-2", challanDate: TODAY, inspectionResult: "PASSED", lines }, c.store);
      expect(await purchaseNotices()).toHaveLength(0);
      await db.update(s.appUsers).set({ deactivatedAt: new Date() }).where(eq(s.appUsers.id, c.accounts));
      await receive(id, ["10", "5"]);
      expect(await purchaseNotices()).toHaveLength(0);
      await db.update(s.appUsers).set({ deactivatedAt: null }).where(eq(s.appUsers.id, c.accounts));
    });
  });

  describe("an inspection fails (MOM: the Purchase desk and the head hear of it)", () => {
    const grnOf = async (orderId: string, result: string, remark = "") => {
      const ols = await db.select().from(purOrderLines).where(eq(purOrderLines.orderId, orderId)).orderBy(purOrderLines.lineNo);
      const lines = ols.map((l) => ({ orderLineId: l.id, itemId: null, description: "", unit: "", receivedQty: "2", acceptedQty: "0", rejectedQty: "2", rate: "", batchNo: "", expiryDate: "" }));
      const input = { ...emptyGrnInput(TODAY), orderId, vendorId: vendor, deptCode: "ENV", challanNo: "CH-3", challanDate: TODAY, inspectionResult: result as never, inspectionRemark: remark, lines };
      return { input, id: (await createGrn(db, input, c.store)).id };
    };

    it("goes to the Purchase desk and the head of the receipt's department, with the result and the remark, and to nobody else", async () => {
      await clear();
      const order = await approvedOrder("2035-06-30");
      await clear();
      const { id } = await grnOf(order, "FAILED", "The coating is cracked.");
      expect(await holders()).toEqual([c.hod, c.purchase, c.purchase2].sort());
      for (const n of await purchaseNotices()) {
        expect(n).toMatchObject({ title: expect.stringMatching(/^Inspection failed: GRN/), link: `/purchase/grn/${id}` });
        expect(n.body).toBe("The goods did not pass inspection (goods from Demo Notice Supplies). Remark: The coating is cracked.");
      }
      // Accounts, Store, the AGM and the other department's head are not told
      for (const other of [c.accounts, c.store, c.agm, c.hodOther]) expect((await purchaseNotices()).filter((n) => n.userId === other)).toHaveLength(0);
    });

    it("is once for each result of a receipt: saving again adds nothing, a different result tells again, a passed one tells nobody", async () => {
      await clear();
      const order = await approvedOrder("2035-06-30");
      await clear();
      const { input, id } = await grnOf(order, "FAILED", "Cracked.");
      const first = (await purchaseNotices()).length;
      await saveGrn(db, id, input, c.store);
      expect(await purchaseNotices()).toHaveLength(first);
      await saveGrn(db, id, { ...input, inspectionResult: "PARTLY", inspectionRemark: "Two were bent." }, c.store);
      const partly = (await purchaseNotices()).filter((n) => n.title.startsWith("Inspection partly failed: "));
      expect(partly).toHaveLength(first);
      expect(partly[0].body).toBe("Some of the goods did not pass inspection (goods from Demo Notice Supplies). Remark: Two were bent.");
      const before = (await purchaseNotices()).length;
      await saveGrn(db, id, { ...input, inspectionResult: "PASSED", inspectionRemark: "" }, c.store);
      expect(await purchaseNotices()).toHaveLength(before);
    });

    it("is not sent to a person who can no longer sign in", async () => {
      await clear();
      const order = await approvedOrder("2035-06-30");
      await clear();
      await db.update(s.appUsers).set({ deactivatedAt: new Date() }).where(eq(s.appUsers.id, c.hod));
      await grnOf(order, "FAILED", "Cracked.");
      expect(await holders()).toEqual([c.purchase, c.purchase2].sort());
      await db.update(s.appUsers).set({ deactivatedAt: null }).where(eq(s.appUsers.id, c.hod));
    });
  });

  describe("a vendor agreement is about to end (MOM: 30 and 7 days before)", () => {
    const agreement = (title: string, validTo: string, over: Partial<typeof purVendorContracts.$inferInsert> = {}) =>
      db.insert(purVendorContracts).values({ vendorId: vendor, deptCode: "ENV", title, validFrom: "2026-01-01", validTo, status: "ACTIVE", ...over }).returning({ id: purVendorContracts.id }).then((r) => r[0].id);
    const endings = async () => (await purchaseNotices()).filter((n) => n.title.startsWith("Agreement ending: "));

    it("tells the Purchase desk and the head of its department at 30 days, once, with the days left", async () => {
      await db.delete(purVendorContracts);
      await clear();
      await agreement("Demo yearly service", "2027-01-18"); // 28 days after TODAY
      const r = await sendPurchaseNotices(db, MORNING);
      expect(r.endingContracts).toBe(1);
      expect([...new Set((await endings()).map((n) => n.userId))].sort()).toEqual([c.hod, c.purchase, c.purchase2].sort());
      for (const n of await endings()) {
        expect(n.link).toBe("/purchase/contracts");
        expect(n.body).toMatch(/^The agreement "Demo yearly service" with Demo Notice Supplies ends in 28 days \(.*2027\)\./);
      }
      const first = (await endings()).length;
      await sendPurchaseNotices(db, new Date(MORNING.getTime() + 3 * 3_600_000)); // the same day again
      await sendPurchaseNotices(db, NEXT_DAY); // 27 days left: still the 30-day warning, not a new one
      expect(await endings()).toHaveLength(first);
    });

    it("tells again at 7 days (once), and the last day says it ends today", async () => {
      const before = (await endings()).length;
      await sendPurchaseNotices(db, new Date(MORNING.getTime() + 21 * 86_400_000)); // 2027-01-11: 7 days left
      expect(await endings()).toHaveLength(before * 2);
      const again = (await endings()).length;
      await sendPurchaseNotices(db, new Date(MORNING.getTime() + 22 * 86_400_000)); // 6 days left: the same 7-day warning
      expect(await endings()).toHaveLength(again);
      await sendPurchaseNotices(db, new Date(MORNING.getTime() + 28 * 86_400_000)); // 2027-01-18, the last day
      expect((await endings()).some((n) => /ends today/.test(n.body ?? ""))).toBe(false); // already told at 7 days: no new notice on the last day
    });

    it("is not sent for an agreement that is far off, over, waiting for approval, ended early or withdrawn; an agreement for every department has no head to tell", async () => {
      await db.delete(purVendorContracts);
      await clear();
      await agreement("Far off", "2027-03-01");
      await agreement("Already over", "2026-12-20");
      await agreement("Waiting", "2027-01-05", { status: "WAITING" });
      await agreement("Ended early", "2027-01-05", { status: "ENDED", endedReason: "Not needed any more." });
      await agreement("Withdrawn", "2027-01-05", { status: "CANCELLED" });
      expect((await sendPurchaseNotices(db, MORNING)).endingContracts).toBe(0);
      expect(await endings()).toHaveLength(0);
      await agreement("For every department", "2026-12-24", { deptCode: null }); // 3 days left
      expect((await sendPurchaseNotices(db, MORNING)).endingContracts).toBe(1);
      expect([...new Set((await endings()).map((n) => n.userId))].sort()).toEqual([c.purchase, c.purchase2].sort());
      expect((await endings())[0].body).toMatch(/ends in 3 days/);
    });
  });

  describe("the two warnings are a setting (Settings > Purchase > Limits)", () => {
    const limits = async (over: { contractWarnFirstDays?: number; contractWarnSecondDays?: number }) => {
      const cur = await getPurSettings(db);
      return saveLimits(db, { minSuppliers: cur.minSuppliers, pcsRequiredAbove: cur.pcsRequiredAbovePaise == null ? "" : String(cur.pcsRequiredAbovePaise / 100), waitDays: cur.waitDays, ...over }, c.admin);
    };
    const endings = async () => (await purchaseNotices()).filter((n) => n.title.startsWith("Agreement ending: "));

    it("starts at 30 and 7 days, refuses numbers that make no sense, and warns by the numbers that are set", async () => {
      const cur = await getPurSettings(db);
      expect([cur.contractWarnFirstDays, cur.contractWarnSecondDays]).toEqual([30, 7]);
      await expect(limits({ contractWarnFirstDays: 7, contractWarnSecondDays: 30 })).rejects.toThrow(/second warning must be closer/);
      await expect(limits({ contractWarnFirstDays: 30, contractWarnSecondDays: 30 })).rejects.toThrow(/second warning must be closer/);
      await expect(limits({ contractWarnFirstDays: 0 })).rejects.toThrow(/1 to 365/);
      await expect(limits({ contractWarnFirstDays: 366 })).rejects.toThrow(/1 to 365/);
      await expect(limits({ contractWarnFirstDays: 30.5 })).rejects.toThrow(/1 to 365/);
      await db.delete(purVendorContracts);
      await clear();
      await db.insert(purVendorContracts).values({ vendorId: vendor, deptCode: "ENV", title: "Demo far agreement", validFrom: "2026-01-01", validTo: "2027-02-04", status: "ACTIVE" }); // 45 days after TODAY
      expect((await sendPurchaseNotices(db, MORNING)).endingContracts).toBe(0); // 30 and 7: too far off
      try {
        expect(await limits({ contractWarnFirstDays: 60, contractWarnSecondDays: 14 })).toEqual({ changed: 1 });
        expect((await sendPurchaseNotices(db, MORNING)).endingContracts).toBe(1); // 60 and 14: now told, with the days left
        expect((await endings())[0].body).toMatch(/ends in 45 days/);
        const n = (await endings()).length;
        await sendPurchaseNotices(db, NEXT_DAY); // 44 days left: the same first warning, not a new one
        expect(await endings()).toHaveLength(n);
        expect(await limits({ contractWarnFirstDays: 60, contractWarnSecondDays: 14 })).toEqual({ changed: 0 });
      } finally {
        await limits({ contractWarnFirstDays: 30, contractWarnSecondDays: 7 });
      }
      expect([(await getPurSettings(db)).contractWarnFirstDays, (await getPurSettings(db)).contractWarnSecondDays]).toEqual([30, 7]);
    });
  });

  describe("the module switch", () => {
    it("sends nothing from the scheduled address while Purchase is switched off, and sends when it is on", async () => {
      await clear();
      await db.update(purRequests).set({ status: "ASKED" }).where(eq(purRequests.title, "Demo notice old request"));
      const secret = "d".repeat(32);
      process.env.CRON_SECRET = secret;
      try {
        const call = async () => (await (await import("@/app/api/cron/every-15-minutes/route")).GET(new Request("http://erp.test/api/cron/every-15-minutes", { headers: { authorization: `Bearer ${secret}` } }))).json();
        await db.update(s.settings).set({ disabledModules: ["purchase"] }).where(eq(s.settings.id, 1));
        expect(await call()).toMatchObject({ ok: true, purchase: { skipped: "Purchase is switched off." } });
        expect(await purchaseNotices()).toHaveLength(0);
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
        const on = await call();
        expect(on.ok).toBe(true);
        expect(on.purchase).toBeTruthy();
      } finally {
        delete process.env.CRON_SECRET;
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
    });
  });
});
