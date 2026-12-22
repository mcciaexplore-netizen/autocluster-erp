/**
 * Purchase, Purchase orders (Module 8, part E), against a real database. Run it on its OWN test database (database tests drop and rebuild
 * the one they use, and other sessions share the default one):
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_purchase npx vitest run --project db tests/purchase-orders.db.test.ts
 *
 * - numbering: the PO number comes from Settings > Purchase (blocked until set);
 * - making an order: only from an approved request, only to an approved and active vendor, an approved PCS fixes the vendor, the "PCS
 *   needed above" amount, the lines and their totals, the dates;
 * - row 14: the head of department or Accounts, then the AGM; the request becomes Converted when the order is approved; rejection, withdrawal;
 * - row 15: an approved order changes only through an amendment, the old version is kept, receipts limit what may change;
 * - close, cancel, the outbox, the loaders, the printed order, the module switch and the permission on every action.
 */
import { createElement } from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@/db/flow-hooks";
import { cancelFlow, decideFlow } from "@/db/flow-writer";
import { createItem } from "@/db/inv-master-writer";
import { askAmendment, askOrder, cancelOrder, closeOrder, createOrder, queueOrderEmail, saveOrder } from "@/db/purchase-order-writer";
import { askPcs, savePcs, saveQuote } from "@/db/purchase-pcs-writer";
import { askRequest, saveRequest } from "@/db/purchase-request-writer";
import { saveLimits, saveSeries } from "@/db/purchase-settings-writer";
import { askVendorApproval, saveVendorProfile, setVendorActive } from "@/db/purchase-vendor-writer";
import * as s from "@/db/schema";
import { purGrnLines, purGrns, purOrderLines, purOrderVersions, purOrders, purOutbox, purRequests } from "@/db/schema-purchase";
import "@/lib/activity"; // makes the record histories also go to the Activity log (for a signed-in person)
import { setActorResolver } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { OrderPdf } from "@/lib/pdf/purchase-order-pdf";
import { emptyOrderInput, type OrderInput, type OrderLineInput } from "@/lib/purchase/orders";
import { emptyPcsInput, emptyQuoteInput } from "@/lib/purchase/pcs";
import { emptyRequestInput } from "@/lib/purchase/requests";
import { emptyVendorInput } from "@/lib/purchase/vendors";
import { EMPTY_ITEM_FORM } from "@/lib/validation/inventory";
import { testDb } from "./helpers";
import { clearNumbering, historyOf, NEEDS_REASON, setupPurchase, userAs, type PurchaseCast } from "./purchase-helpers";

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

const SERIES = { prefix: "PR", pattern: "{prefix}/{fy}/{seq4}", scope: "INSTITUTE", reset: "YEAR" };
const FUTURE = "2035-06-30";
const LATER = "2035-07-31";
const UNSET = "00000000-0000-4000-8000-000000000000";

const flowOf = async (subjectId: string, kind: string, status = "WAITING") => (await db.select().from(s.flowRequests).where(sql`${s.flowRequests.subjectKind} = ${kind} and ${s.flowRequests.subjectId} = ${subjectId} and ${s.flowRequests.status} = ${status}`))[0];
const orderOf = async (id: string) => (await db.select().from(purOrders).where(eq(purOrders.id, id)))[0];
const linesOf = (orderId: string) => db.select().from(purOrderLines).where(eq(purOrderLines.orderId, orderId)).orderBy(purOrderLines.lineNo);
const requestRow = async (id: string) => (await db.select().from(purRequests).where(eq(purRequests.id, id)))[0];

const oneLine = (over: Partial<OrderLineInput> = {}): OrderLineInput => ({ id: null, itemId: null, description: "Demo bolt M8", quantity: "10", unit: "nos", rate: "12.5", taxPct: "18", deliveryDate: "", ...over });
const orderForm = (vendorId: string, over: Partial<OrderInput> = {}): Partial<OrderInput> => ({
  ...emptyOrderInput(),
  vendorId,
  deliveryDate: FUTURE,
  paymentTerms: "30 days",
  lines: [oneLine(), oneLine({ description: "Demo nut M8", quantity: "5", unit: "nos", rate: "2", taxPct: "5" })],
  ...over,
});

/** A vendor whose registration is approved (the AGM, then Accounts: row 16). */
let vendorNo = 0;
async function approvedVendor(name = `Demo Vendor ${++vendorNo}`) {
  const { id } = await saveVendorProfile(db, null, { ...emptyVendorInput(), name, phone: "90001 03001", email: `sales${vendorNo}@demo-vendor.example` }, [{ label: "Demo supplies", categoryId: null }], c.purchase);
  await askVendorApproval(db, id, c.purchase, "Needed for demo supplies.");
  const r = await flowOf(id, "purchase_vendor");
  await decideFlow(db, r.id, c.agm, "APPROVE", "The vendor is needed for demo supplies.");
  await decideFlow(db, r.id, c.accounts, "APPROVE", "Fine from the accounts side.");
  return id;
}

/** An approved purchase request of ENV (Accounts, then the AGM: row 12). */
let requestNo = 0;
async function approvedRequest(over: { deptCode?: string; by?: string; title?: string } = {}) {
  const by = over.by ?? c.hod;
  const { id } = await saveRequest(db, null, { ...emptyRequestInput(), deptCode: over.deptCode ?? "ENV", title: over.title ?? `Demo order purchase ${++requestNo}`, reason: "Needed for the lab work.", estimated: "50000", lines: [{ itemId: null, description: "Demo item", quantity: "2", unit: "nos" }, { itemId: null, description: "Demo second item", quantity: "1", unit: "set" }] }, by);
  await askRequest(db, id, by, "Needed for the lab work.");
  const r = await flowOf(id, "purchase_request");
  await decideFlow(db, r.id, c.accounts, "APPROVE", "Within the budget.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead.");
  return id;
}

/** Row 14: the head of the department (or Accounts), then the AGM. */
async function approveOrder(orderId: string, first: string = c.hod) {
  const r = await flowOf(orderId, "purchase_order");
  await decideFlow(db, r.id, first, "APPROVE", "The order looks right.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with this order.");
}

/** A draft order, sent for approval and approved. */
async function approvedOrder(vendorId: string, over: Partial<OrderInput> = {}, requestId?: string) {
  const req = requestId ?? (await approvedRequest());
  const { id } = await createOrder(db, req, orderForm(vendorId, over), c.purchase);
  await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
  await approveOrder(id);
  return { id, req };
}

/** Row 15: Accounts, then the AGM. */
async function approveAmendment(amendmentId: string) {
  const r = await flowOf(amendmentId, "purchase_order_amendment");
  await decideFlow(db, r.id, c.accounts, "APPROVE", "The change is fine.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with the change.");
}

/** A receipt that stands, put straight into the tables (the receipt screens are a later part of the module). */
let grnNo = 0;
async function receive(orderId: string, vendorId: string, lineId: string, description: string, accepted: string) {
  const [g] = await db.insert(purGrns).values({ grnNo: `T-GRN-${++grnNo}`, orderId, vendorId, deptCode: "ENV", status: "ACCEPTED", receivedOn: "2030-01-01", receivedBy: c.store, receivedByName: "Sana Store-Purchase" }).returning({ id: purGrns.id });
  await db.insert(purGrnLines).values({ grnId: g.id, lineNo: 1, orderLineId: lineId, description, receivedQty: accepted, acceptedQty: accepted });
  return g.id;
}

let v1 = "";
let v2 = "";

describe.skipIf(skip)("Purchase: purchase orders", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    await saveSeries(db, "REQUEST", SERIES, c.admin);
    await saveSeries(db, "PO", { ...SERIES, prefix: "PO" }, c.admin); // the other tests make orders; the numbering test below clears it and sets it again
    v1 = await approvedVendor("Demo Order Supplies");
    v2 = await approvedVendor("Demo Order Traders");
  }, 240_000);
  afterAll(() => pool.end());

  describe("numbering", () => {
    it("an order is not numbered until Settings > Purchase has the PO number, and the notice says where", async () => {
      const req = await approvedRequest();
      await clearNumbering(db, "PO"); // this test sets up its own Settings > Purchase value: the PO number is not set, and its running number starts at 1
      await expect(createOrder(db, req, orderForm(v1), c.purchase)).rejects.toThrow(/purchase order number is not set up yet.*Settings > Purchase/);
      expect(await db.select().from(purOrders)).toHaveLength(0);
      await saveSeries(db, "PO", { ...SERIES, prefix: "PO" }, c.admin);
      expect((await createOrder(db, req, orderForm(v1), c.purchase)).poNo).toMatch(/^PO\/\d{4}-\d{2}\/0001$/);
    });
  });

  describe("making an order", () => {
    it("is made from an approved request only (not a draft, not one waiting)", async () => {
      const draft = (await saveRequest(db, null, { ...emptyRequestInput(), deptCode: "ENV", title: "Demo order draft", reason: "Needed.", estimated: "100", lines: [{ itemId: null, description: "Demo item", quantity: "1", unit: "" }] }, c.hod)).id;
      await expect(createOrder(db, draft, orderForm(v1), c.purchase)).rejects.toThrow(/approved request/);
      await askRequest(db, draft, c.hod, "Needed for the lab work.");
      await expect(createOrder(db, draft, orderForm(v1), c.purchase)).rejects.toThrow(/approved request/);
      await expect(createOrder(db, UNSET, orderForm(v1), c.purchase)).rejects.toThrow(/could not be found/);
    });

    it("keeps the lines, the whole-paise totals and a History line; the request stays Approved until the order is", async () => {
      const req = await approvedRequest();
      const made = await createOrder(db, req, orderForm(v1), c.purchase);
      const o = await orderOf(made.id);
      // 10 x 12.5 = 125.00 + 18% = 22.50; 5 x 2 = 10.00 + 5% = 0.50 -> 135.00 + 23.00 = 158.00
      expect(o).toMatchObject({ status: "DRAFT", vendorId: v1, deptCode: "ENV", requestId: req, version: 1, totalPaise: 15800, deliveryDate: FUTURE, paymentTerms: "30 days", createdBy: c.purchase, createdByName: "Priya Purchase-Test", pcsId: null });
      const lines = await linesOf(made.id);
      expect(lines.map((l) => [l.lineNo, l.description, Number(l.quantity), Number(l.rate), Number(l.taxPct), l.deliveryDate])).toEqual([[1, "Demo bolt M8", 10, 12.5, 18, FUTURE], [2, "Demo nut M8", 5, 2, 5, FUTURE]]);
      expect((await requestRow(req)).status).toBe("APPROVED");
      const log = await historyOf(db, "pur_order", made.id);
      expect(log.map((h) => h.action)).toEqual(["created"]);
      expect(log[0].summary).toMatch(/Demo Order Supplies/);
    });

    it("the vendor must be approved and active", async () => {
      const req = await approvedRequest();
      const unregistered = (await saveVendorProfile(db, null, { ...emptyVendorInput(), name: "Demo Not Registered" }, [{ label: "Demo", categoryId: null }], c.purchase)).id;
      await expect(createOrder(db, req, orderForm(unregistered), c.purchase)).rejects.toThrow(/not an approved vendor yet/);
      const inactive = await approvedVendor("Demo Gone Traders");
      await setVendorActive(db, inactive, false, c.purchase, "They closed their business.");
      await expect(createOrder(db, req, orderForm(inactive), c.purchase)).rejects.toThrow(/inactive/);
      await expect(createOrder(db, req, orderForm(UNSET), c.purchase)).rejects.toThrow(/could not be found/);
    });

    it("checks what is typed in plain words and saves nothing when something is wrong", async () => {
      const req = await approvedRequest();
      const before = (await db.select().from(purOrders)).length;
      const bad = (over: Partial<OrderInput>, re: RegExp) => expect(createOrder(db, req, orderForm(v1, over), c.purchase)).rejects.toThrow(re);
      await bad({ vendorId: "" }, /choose the vendor/);
      await bad({ lines: [oneLine({ quantity: "0" })] }, /quantity on line 1/);
      await bad({ lines: [oneLine({ rate: "abc" })] }, /rate on line 1/);
      await bad({ lines: [oneLine({ taxPct: "120" })] }, /tax on line 1/);
      await bad({ lines: [oneLine({ itemId: UNSET })] }, /item could not be found/);
      await bad({ paymentTerms: "p".repeat(5000) }, /under|too long|characters/i);
      await bad({ deliveryDate: "2020-01-01", lines: [oneLine()] }, /in the past/);
      await bad({ lines: [oneLine({ deliveryDate: "2020-01-01" })] }, /in the past/);
      expect(await db.select().from(purOrders)).toHaveLength(before);
    });

    it("an item chosen from the item list fills its name and unit", async () => {
      const [cat] = await db.select({ id: s.invCategories.id }).from(s.invCategories).limit(1);
      const [unit] = await db.select({ id: s.invUnits.id, name: s.invUnits.name }).from(s.invUnits).limit(1);
      const item = await createItem(db, { ...EMPTY_ITEM_FORM, name: "Demo Order Item", categoryId: cat.id, unitId: unit.id });
      const req = await approvedRequest();
      const made = await createOrder(db, req, orderForm(v1, { lines: [oneLine({ itemId: item.id, description: "", unit: "" })] }), c.purchase);
      expect(await linesOf(made.id)).toMatchObject([{ description: "Demo Order Item", unit: unit.name }]);
    });

    it("a draft or rejected order can be changed; an order waiting for approval or approved cannot", async () => {
      const req = await approvedRequest();
      const { id } = await createOrder(db, req, orderForm(v1), c.purchase);
      await saveOrder(db, id, orderForm(v1, { notes: "Deliver to the stores.", lines: [oneLine({ quantity: "4" })] }), c.purchase);
      expect(await orderOf(id)).toMatchObject({ notes: "Deliver to the stores.", totalPaise: 5900 });
      expect(await linesOf(id)).toHaveLength(1);
      await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
      await expect(saveOrder(db, id, orderForm(v1), c.purchase)).rejects.toThrow(/waiting for approval/);
      await approveOrder(id);
      await expect(saveOrder(db, id, orderForm(v1), c.purchase)).rejects.toThrow(/ask for an amendment/);
      await expect(saveOrder(db, UNSET, orderForm(v1), c.purchase)).rejects.toThrow(/could not be found/);
    });
  });

  describe("the PCS and the vendor", () => {
    async function approvedPcsFor(req: string, vendorId: string) {
      await saveSeries(db, "PCS", { ...SERIES, prefix: "PCS" }, c.admin);
      await saveLimits(db, { minSuppliers: 1, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
      const q = await saveQuote(db, req, null, { ...emptyQuoteInput(), vendorId, base: "10000", paymentDays: "45", leadWeeks: "2" }, c.purchase);
      const pcs = await savePcs(db, req, { ...emptyPcsInput(), chosenQuoteId: q.id }, c.purchase);
      await askPcs(db, req, c.purchase, "The only supplier.");
      const r = await flowOf(pcs.id, "purchase_pcs");
      await decideFlow(db, r.id, c.hod, "APPROVE", "The comparison looks right.");
      await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with this supplier.");
      return pcs;
    }

    it("an approved PCS fixes the vendor; the order links to it", async () => {
      const req = await approvedRequest();
      const pcs = await approvedPcsFor(req, v1);
      await expect(createOrder(db, req, orderForm(v2), c.purchase)).rejects.toThrow(/PCS .* chose Demo Order Supplies/);
      const made = await createOrder(db, req, orderForm(v1), c.purchase);
      expect((await orderOf(made.id)).pcsId).toBe(pcs.id);
      await expect(saveOrder(db, made.id, orderForm(v2), c.purchase)).rejects.toThrow(/chose Demo Order Supplies/);
    });

    it("a PCS that is not approved yet stops an order", async () => {
      const req = await approvedRequest();
      await saveQuote(db, req, null, { ...emptyQuoteInput(), vendorId: v1, base: "10000" }, c.purchase);
      await savePcs(db, req, { ...emptyPcsInput() }, c.purchase);
      await expect(createOrder(db, req, orderForm(v1), c.purchase)).rejects.toThrow(/PCS that is not approved yet/);
    });

    it("the amount above which a PCS is needed is enforced when the order is sent for approval (empty means none)", async () => {
      await saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
      const req = await approvedRequest();
      const { id } = await createOrder(db, req, orderForm(v1), c.purchase);
      await saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "100", waitDays: 7 }, c.admin);
      // Saving as a draft is fine; sending for approval without an approved PCS is refused (the order is 158.00, above 100).
      await saveOrder(db, id, orderForm(v1), c.purchase);
      await expect(askOrder(db, id, c.purchase, "The goods are needed for the lab work.")).rejects.toThrow(/above .*100.* needs an approved PCS/);
      expect((await orderOf(id)).status).toBe("DRAFT");
      await saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "158", waitDays: 7 }, c.admin);
      await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
      expect((await orderOf(id)).status).toBe("ASKED");
      await saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
    });
  });

  describe("approval (row 14)", () => {
    it("cannot be sent without a rate and a date on every line, or without a reason; only Purchase asks", async () => {
      const req = await approvedRequest();
      const { id } = await createOrder(db, req, orderForm(v1, { deliveryDate: "", lines: [oneLine({ rate: "" })] }), c.purchase);
      await expect(askOrder(db, id, c.purchase, "The goods are needed.")).rejects.toThrow(/rate on line 1/);
      await saveOrder(db, id, orderForm(v1, { deliveryDate: "", lines: [oneLine()] }), c.purchase);
      await expect(askOrder(db, id, c.purchase, "The goods are needed.")).rejects.toThrow(/delivery date/);
      await saveOrder(db, id, orderForm(v1), c.purchase);
      await expect(askOrder(db, id, c.purchase, "")).rejects.toThrow(NEEDS_REASON);
      await expect(askOrder(db, id, c.hod, "I would like it.")).rejects.toThrow();
      await expect(askOrder(db, id, c.store, "I would like it.")).rejects.toThrow();
      expect((await orderOf(id)).status).toBe("DRAFT");
      await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
      await expect(askOrder(db, id, c.purchase, "Again, please.")).rejects.toThrow(/already waiting/);
    });

    it("the head of the department approves first, then the AGM; the request becomes Converted", async () => {
      const req = await approvedRequest();
      const { id } = await createOrder(db, req, orderForm(v1), c.purchase);
      await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
      const r = await flowOf(id, "purchase_order");
      expect(r).toMatchObject({ status: "WAITING" });
      await expect(decideFlow(db, r.id, c.agm, "APPROVE", "Skipping the first step.")).rejects.toThrow();
      await expect(decideFlow(db, r.id, c.hodOther, "APPROVE", "Another department's head.")).rejects.toThrow();
      await decideFlow(db, r.id, c.hod, "APPROVE", "The order looks right.");
      expect((await orderOf(id)).status).toBe("ASKED");
      expect((await requestRow(req)).status).toBe("APPROVED");
      await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with this order.");
      expect(await orderOf(id)).toMatchObject({ status: "APPROVED" });
      expect((await orderOf(id)).approvedAt).toBeTruthy();
      expect((await requestRow(req)).status).toBe("CONVERTED");
      expect((await historyOf(db, "pur_order", id)).map((h) => h.action)).toEqual(["created", "asked", "approved"]);
      expect((await historyOf(db, "pur_request", req)).at(-1)?.action).toBe("converted");
    });

    it("Accounts can be the first approver instead of the head of the department", async () => {
      const req = await approvedRequest();
      const { id } = await createOrder(db, req, orderForm(v1), c.purchase);
      await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
      const r = await flowOf(id, "purchase_order");
      await decideFlow(db, r.id, c.accounts, "APPROVE", "Within the budget.");
      await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with this order.");
      expect((await orderOf(id)).status).toBe("APPROVED");
    });

    it("a rejection goes back with the reason and the order can be changed and sent again; a withdrawal makes it a draft", async () => {
      const req = await approvedRequest();
      const { id } = await createOrder(db, req, orderForm(v1), c.purchase);
      await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
      const r = await flowOf(id, "purchase_order");
      await expect(decideFlow(db, r.id, c.hod, "REJECT", "")).rejects.toThrow(NEEDS_REASON);
      await decideFlow(db, r.id, c.hod, "REJECT", "The rate is too high, please negotiate.");
      expect((await orderOf(id)).status).toBe("REJECTED");
      expect((await historyOf(db, "pur_order", id)).at(-1)?.summary).toMatch(/was rejected.*negotiate/);
      await saveOrder(db, id, orderForm(v1, { lines: [oneLine({ rate: "11" })] }), c.purchase);
      expect((await orderOf(id)).status).toBe("DRAFT");
      await askOrder(db, id, c.purchase, "The rate is lower now.");
      await cancelFlow(db, (await flowOf(id, "purchase_order")).id, c.purchase, "I want to change the quantity first.");
      expect((await orderOf(id)).status).toBe("DRAFT");
      expect((await requestRow(req)).status).toBe("APPROVED");
    });

    it("an approval is stopped when the vendor is no longer approved and active", async () => {
      const req = await approvedRequest();
      const vendor = await approvedVendor("Demo Soon Inactive");
      const { id } = await createOrder(db, req, orderForm(vendor), c.purchase);
      await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
      // Making a vendor inactive is refused while they have open orders, so the change is made straight in the table.
      await expect(setVendorActive(db, vendor, false, c.purchase, "They closed their business.")).rejects.toThrow(/open purchase orders/);
      await db.update(s.vendors).set({ isActive: false }).where(eq(s.vendors.id, vendor));
      const r = await flowOf(id, "purchase_order");
      await decideFlow(db, r.id, c.hod, "APPROVE", "The order looks right.");
      await expect(decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with this order.")).rejects.toThrow(/inactive.*cannot be approved/);
      expect((await orderOf(id)).status).toBe("ASKED");
    });
  });

  describe("cancel and close", () => {
    it("a draft or rejected order is cancelled with a reason and kept; an approved one is closed instead", async () => {
      const req = await approvedRequest();
      const { id } = await createOrder(db, req, orderForm(v1), c.purchase);
      await expect(cancelOrder(db, id, "", c.purchase)).rejects.toThrow(NEEDS_REASON);
      await cancelOrder(db, id, "The request was changed.", c.purchase);
      expect(await orderOf(id)).toMatchObject({ status: "CANCELLED", closedReason: "The request was changed." });
      expect((await historyOf(db, "pur_order", id)).at(-1)?.action).toBe("cancelled");
      await expect(cancelOrder(db, id, "Once more, please.", c.purchase)).rejects.toThrow(/already closed/);
      await expect(saveOrder(db, id, orderForm(v1), c.purchase)).rejects.toThrow(/closed/);
      // A cancelled order frees the request for another order.
      const { id: again } = await createOrder(db, req, orderForm(v1), c.purchase);
      expect((await orderOf(again)).status).toBe("DRAFT");
      const approved = await approvedOrder(v1);
      await expect(cancelOrder(db, approved.id, "Not needed any more.", c.purchase)).rejects.toThrow(/closed with a reason, not cancelled/);
    });

    it("an approved order is closed with a reason, and not while a change or a receipt is open", async () => {
      const { id } = await approvedOrder(v1);
      await expect(closeOrder(db, id, "", c.purchase)).rejects.toThrow(NEEDS_REASON);
      const lines = await linesOf(id);
      const am = await askAmendment(db, id, orderForm(v1, { lines: [{ ...oneLine({ id: lines[0].id }), quantity: "11" }, oneLine({ id: lines[1].id, description: "Demo nut M8", quantity: "5", rate: "2", taxPct: "5" })] }), "The lab needs one more.", c.hod);
      await expect(closeOrder(db, id, "The rest will not come.", c.purchase)).rejects.toThrow(/change to this order is waiting/);
      await cancelFlow(db, (await flowOf(am.id, "purchase_order_amendment")).id, c.hod, "I changed my mind.");
      const [g] = await db.insert(purGrns).values({ grnNo: `T-GRN-${++grnNo}`, orderId: id, vendorId: v1, deptCode: "ENV", status: "DRAFT", receivedOn: "2030-01-01" }).returning({ id: purGrns.id });
      await expect(closeOrder(db, id, "The rest will not come.", c.purchase)).rejects.toThrow(/goods receipt of this order is not finished/);
      await db.update(purGrns).set({ status: "REJECTED" }).where(eq(purGrns.id, g.id));
      await closeOrder(db, id, "The rest will not come.", c.purchase);
      expect(await orderOf(id)).toMatchObject({ status: "CLOSED", closedReason: "The rest will not come." });
      expect((await historyOf(db, "pur_order", id)).at(-1)?.action).toBe("closed");
      await expect(closeOrder(db, id, "Once more, please.", c.purchase)).rejects.toThrow(/already closed/);
    });
  });

  describe("changing an approved order (row 15)", () => {
    const changed = (lines: { id: string }[], over: Partial<OrderInput> = {}): Partial<OrderInput> =>
      orderForm(v1, { lines: [oneLine({ id: lines[0].id, quantity: "12" }), oneLine({ id: lines[1].id, description: "Demo nut M8", quantity: "5", rate: "2", taxPct: "5" })], ...over });

    it("only an approved order is changed through an amendment; only the head of a department asks; the order stays as it is meanwhile", async () => {
      const draft = await createOrder(db, await approvedRequest(), orderForm(v1), c.purchase);
      await expect(askAmendment(db, draft.id, orderForm(v1), "Please change it.", c.hod)).rejects.toThrow(/edited directly/);
      const { id } = await approvedOrder(v1);
      const lines = await linesOf(id);
      await expect(askAmendment(db, id, changed(lines), "", c.hod)).rejects.toThrow(NEEDS_REASON);
      await expect(askAmendment(db, id, changed(lines), "The lab needs more.", c.purchase)).rejects.toThrow();
      await expect(askAmendment(db, id, orderForm(v1, { lines: [oneLine({ id: lines[0].id }), oneLine({ id: lines[1].id, description: "Demo nut M8", quantity: "5", rate: "2", taxPct: "5" })] }), "No change at all.", c.hod)).rejects.toThrow(/Nothing was changed/);
      await expect(askAmendment(db, id, changed([{ id: UNSET }, lines[1]]), "The lab needs more.", c.hod)).rejects.toThrow(/could not be found/);
      const am = await askAmendment(db, id, changed(lines), "The lab needs more.", c.hod);
      await expect(askAmendment(db, id, changed(lines, { notes: "Second try." }), "Another change.", c.hod)).rejects.toThrow(/already waiting/);
      expect(await orderOf(id)).toMatchObject({ version: 1, totalPaise: 15800 });
      expect(Number((await linesOf(id))[0].quantity)).toBe(10);
      expect((await historyOf(db, "pur_order", id)).at(-1)?.action).toBe("amendment asked");
      expect(am.id).toBeTruthy();
    });

    it("Accounts approve first, then the AGM; the old version is kept and the lines keep their numbers", async () => {
      const { id } = await approvedOrder(v1);
      const lines = await linesOf(id);
      const am = await askAmendment(db, id, orderForm(v1, { deliveryDate: LATER, lines: [oneLine({ id: lines[0].id, quantity: "12", rate: "13" }), oneLine({ description: "Demo washer M8", quantity: "4", unit: "nos", rate: "1", taxPct: "0" })] }), "The lab needs more, and a washer.", c.hod);
      const r = await flowOf(am.id, "purchase_order_amendment");
      await expect(decideFlow(db, r.id, c.hod, "APPROVE", "I asked for it myself.")).rejects.toThrow();
      await decideFlow(db, r.id, c.accounts, "APPROVE", "The change is fine.");
      expect(await orderOf(id)).toMatchObject({ version: 1 });
      await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with the change.");
      const o = await orderOf(id);
      // 12 x 13 = 156.00 + 18% = 28.08; washer 4.00 + 0 -> 156 + 4 = 160.00 + 28.08 = 188.08 (the removed nut line is gone)
      expect(o).toMatchObject({ version: 2, status: "APPROVED", deliveryDate: LATER, totalPaise: 18808 });
      const now = await linesOf(id);
      expect(now.map((l) => [l.lineNo, l.description, Number(l.quantity)])).toEqual([[1, "Demo bolt M8", 12], [3, "Demo washer M8", 4]]);
      expect(now[0].id).toBe(lines[0].id);
      const [kept] = await db.select().from(purOrderVersions).where(eq(purOrderVersions.orderId, id));
      expect(kept).toMatchObject({ version: 1, reason: "The lab needs more, and a washer.", changedBy: c.hod });
      const snap = kept.snapshot as { totalPaise: number; lines: { description: string; quantity: string }[] };
      expect(snap.totalPaise).toBe(15800);
      expect(snap.lines.map((l) => l.description)).toEqual(["Demo bolt M8", "Demo nut M8"]);
      const log = await historyOf(db, "pur_order", id);
      expect(log.at(-1)?.action).toBe("amended");
      expect(log.at(-1)?.summary).toMatch(/version 2.*Line removed: Demo nut M8/);
    });

    it("a rejected or withdrawn change leaves the order as it was and frees the next one", async () => {
      const { id } = await approvedOrder(v1);
      const lines = await linesOf(id);
      const am = await askAmendment(db, id, changed(lines), "The lab needs more.", c.hod);
      await decideFlow(db, (await flowOf(am.id, "purchase_order_amendment")).id, c.accounts, "REJECT", "Not within the budget.");
      expect(await orderOf(id)).toMatchObject({ version: 1, totalPaise: 15800 });
      expect((await historyOf(db, "pur_order", id)).at(-1)?.summary).toMatch(/was rejected.*stays as it was/);
      const again = await askAmendment(db, id, changed(lines), "Asking once more.", c.hod);
      await cancelFlow(db, (await flowOf(again.id, "purchase_order_amendment")).id, c.hod, "Not needed after all.");
      expect((await db.select().from(s.flowRequests).where(eq(s.flowRequests.subjectId, again.id)))[0].status).toBe("CANCELLED");
      const third = await askAmendment(db, id, changed(lines), "One more try.", c.hod);
      expect(third.id).not.toBe(again.id);
    });

    it("the vendor cannot be changed by an amendment", async () => {
      const { id } = await approvedOrder(v1);
      const lines = await linesOf(id);
      const am = await askAmendment(db, id, changed(lines, { vendorId: v2 }), "Another vendor, please.", c.hod);
      await approveAmendment(am.id);
      expect((await orderOf(id)).vendorId).toBe(v1);
    });

    it("what has been received limits the change: no removing a received line, no quantity below what is accepted", async () => {
      const { id } = await approvedOrder(v1);
      const lines = await linesOf(id);
      await receive(id, v1, lines[0].id, lines[0].description, "6");
      await expect(askAmendment(db, id, orderForm(v1, { lines: [oneLine({ id: lines[1].id, description: "Demo nut M8", quantity: "5", rate: "2", taxPct: "5" })] }), "Drop the bolts.", c.hod)).rejects.toThrow(/goods received against it.*cannot be removed/);
      await expect(askAmendment(db, id, orderForm(v1, { lines: [oneLine({ id: lines[0].id, quantity: "5" }), oneLine({ id: lines[1].id, description: "Demo nut M8", quantity: "5", rate: "2", taxPct: "5" })] }), "Fewer bolts.", c.hod)).rejects.toThrow(/6 are already received/);
      const ok = await askAmendment(db, id, orderForm(v1, { lines: [oneLine({ id: lines[0].id, quantity: "6" }), oneLine({ id: lines[1].id, description: "Demo nut M8", quantity: "5", rate: "2", taxPct: "5" })] }), "Take only what came.", c.hod);
      await approveAmendment(ok.id);
      expect(Number((await linesOf(id))[0].quantity)).toBe(6);
    });
  });

  describe("the outbox (email is not connected)", () => {
    it("an approved order's email waits in the outbox, with History; a draft's does not", async () => {
      const draft = await createOrder(db, await approvedRequest(), orderForm(v1), c.purchase);
      const mail = { toEmail: "sales@demo-vendor.example", subject: "Purchase order", body: "Please find the order attached." };
      await expect(queueOrderEmail(db, draft.id, c.purchase, mail)).rejects.toThrow(/Only an approved order/);
      const { id } = await approvedOrder(v1);
      await expect(queueOrderEmail(db, id, c.purchase, { ...mail, toEmail: "not an email" })).rejects.toThrow(/correct email address/);
      await expect(queueOrderEmail(db, id, c.purchase, { ...mail, subject: "" })).rejects.toThrow(/subject/);
      await expect(queueOrderEmail(db, id, c.purchase, { ...mail, body: "b".repeat(2001) })).rejects.toThrow(/under 2,000/);
      await queueOrderEmail(db, id, c.purchase, mail);
      const rows = await db.select().from(purOutbox).where(eq(purOutbox.orderId, id));
      expect(rows).toMatchObject([{ status: "WAITING", toEmail: "sales@demo-vendor.example", sentAt: null, createdBy: c.purchase }]);
      expect((await historyOf(db, "pur_order", id)).at(-1)?.action).toBe("email queued");
    });
  });

  describe("actions, loaders, History and the printed order", () => {
    it("the actions need purchase.po (a change needs purchase.request for the department) and the module on", async () => {
      const actions = await import("@/lib/actions/purchase-orders");
      const req = await approvedRequest();
      for (const role of ["HOD", "Level 8: Store", "Viewer"]) {
        current = userAs(role, c.hod);
        expect(await actions.createOrderAction(req, orderForm(v1) as never)).toMatchObject({ ok: false });
        expect(await actions.saveOrderAction(UNSET, orderForm(v1) as never)).toMatchObject({ ok: false });
        expect(await actions.askOrderAction(UNSET, "Please approve.")).toMatchObject({ ok: false });
        expect(await actions.cancelOrderAction(UNSET, "Not needed any more.")).toMatchObject({ ok: false });
        expect(await actions.closeOrderAction(UNSET, "The rest will not come.")).toMatchObject({ ok: false });
        expect(await actions.queueOrderEmailAction(UNSET, { toEmail: "a@b.example", subject: "s", body: "b" })).toMatchObject({ ok: false });
      }
      expect(await db.select().from(purOrders).where(eq(purOrders.requestId, req))).toHaveLength(0);
      current = userAs("Level 9: Purchase", c.purchase);
      const made = await actions.createOrderAction(req, orderForm(v1) as never);
      expect(made).toMatchObject({ ok: true });
      const id = (made as { data: { id: string } }).data.id;
      expect(await actions.saveOrderAction(id, orderForm(v1, { notes: "Saved by the action." }) as never)).toMatchObject({ ok: true });
      expect(await actions.askOrderAction(id, "The goods are needed for the lab work.")).toMatchObject({ ok: true });
      await db.update(s.settings).set({ disabledModules: ["purchase"] }).where(eq(s.settings.id, 1));
      try {
        const off = await actions.createOrderAction(req, orderForm(v1) as never);
        expect(off).toMatchObject({ ok: false });
        expect((off as { message: string }).message).toMatch(/switched off|permission/);
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      // Length limits on every save path.
      expect(await actions.createOrderAction(req, { ...orderForm(v1), notes: "n".repeat(9000) } as never)).toMatchObject({ ok: false });
      expect(await actions.askOrderAction(id, "r".repeat(3000))).toMatchObject({ ok: false });
      await approveOrder(id);
      // A change: the head of ENV may ask for ENV's order, not for another department's; Purchase cannot ask.
      const lines = await linesOf(id);
      const form = orderForm(v1, { lines: [oneLine({ id: lines[0].id, quantity: "20" }), oneLine({ id: lines[1].id, description: "Demo nut M8", quantity: "5", rate: "2", taxPct: "5" })] });
      current = userAs("Level 9: Purchase", c.purchase);
      expect(await actions.askAmendmentAction(id, form as never, "The lab needs more.")).toMatchObject({ ok: false });
      current = userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] });
      expect(await actions.askAmendmentAction(id, form as never, "The lab needs more.")).toMatchObject({ ok: false });
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      expect(await actions.askAmendmentAction(id, form as never, "The lab needs more.")).toMatchObject({ ok: true });
      current = null;
    });

    it("the order list shows the approved requests still waiting for an order, and only the orders a person may see", async () => {
      const { getOrderList } = await import("@/lib/purchase-data");
      await approvedRequest({ title: "Demo ready for order" });
      const ppfReq = await approvedRequest({ deptCode: "PPF", by: c.hodOther, title: "Demo ppf order request" });
      const ppfOrder = await createOrder(db, ppfReq, orderForm(v1), c.purchase);
      current = userAs("Level 9: Purchase", c.purchase);
      const list = await getOrderList();
      expect(list.can.create).toBe(true);
      expect(list.ready.map((r) => r.title)).toContain("Demo ready for order");
      expect(list.ready.map((r) => r.title)).not.toContain("Demo ppf order request"); // it has a (draft) order already
      expect(list.rows.map((r) => r.id)).toContain(ppfOrder.id);
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      const mine = await getOrderList();
      expect(mine.can.create).toBe(false);
      expect(mine.ready).toEqual([]);
      expect(mine.rows.map((r) => r.id)).not.toContain(ppfOrder.id);
      current = userAs("Marketing", c.hod); // no Purchase access at all
      await expect(getOrderList()).rejects.toThrow();
      current = null;
    });

    it("the order page: a new order starts from the request and its approved PCS; an existing order says what can be done", async () => {
      const { getOrderPage } = await import("@/lib/purchase-data");
      current = userAs("Level 9: Purchase", c.purchase);
      expect(await getOrderPage("new")).toBeNull();
      expect(await getOrderPage("new", UNSET)).toBeNull();
      const req = await approvedRequest();
      const fresh = await getOrderPage("new", req);
      expect(fresh).toMatchObject({ id: "new", status: "DRAFT", pcs: null, request: { id: req }, can: { edit: true, ask: false } });
      expect(fresh?.values.lines.map((l) => [l.description, l.quantity, l.rate])).toEqual([["Demo item", "2", ""], ["Demo second item", "1", ""]]);
      expect(fresh?.vendors.map((v) => v.name)).toEqual(expect.arrayContaining(["Demo Order Supplies", "Demo Order Traders"]));

      const { id } = await createOrder(db, req, orderForm(v1), c.purchase);
      const draft = await getOrderPage(id);
      expect(draft).toMatchObject({ poNo: expect.any(String), status: "DRAFT", version: 1, totals: { totalPaise: 15800 }, can: { edit: true, ask: true, cancel: true, close: false, amend: false, email: false } });
      await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
      const waiting = await getOrderPage(id);
      expect(waiting).toMatchObject({ status: "ASKED", can: { edit: false, ask: false } });
      expect(waiting?.waiting?.line).toBeTruthy();
      await approveOrder(id);
      const approved = await getOrderPage(id);
      expect(approved).toMatchObject({ status: "APPROVED", can: { edit: false, close: true, amend: false, email: true } });
      expect(approved?.can.amendNote).toMatch(/head of the department/);
      expect(approved?.lines.map((l) => l.acceptedQty)).toEqual(["0", "0"]);

      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      const asHead = await getOrderPage(id);
      expect(asHead).toMatchObject({ can: { edit: false, close: false, email: false, amend: true, amendNote: null } });
      current = userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] });
      expect(await getOrderPage(id)).toBeNull();
      expect(await getOrderPage("new", req)).toBeNull();
      current = null;
    });

    it("the order page shows the earlier versions, the changes asked and the outbox", async () => {
      const { getOrderPage } = await import("@/lib/purchase-data");
      const { id } = await approvedOrder(v1);
      const lines = await linesOf(id);
      const am = await askAmendment(db, id, orderForm(v1, { lines: [oneLine({ id: lines[0].id, quantity: "15" }), oneLine({ id: lines[1].id, description: "Demo nut M8", quantity: "5", rate: "2", taxPct: "5" })] }), "The lab needs more.", c.hod);
      current = userAs("Level 9: Purchase", c.purchase);
      const open = await getOrderPage(id);
      expect(open?.amendments).toMatchObject([{ id: am.id, status: "ASKED", reason: "The lab needs more." }]);
      expect(open?.amendments[0].changes.join(" ")).toMatch(/Demo bolt M8: quantity 10 to 15/);
      expect(open?.can).toMatchObject({ amend: false, close: false });
      current = null;
      await approveAmendment(am.id);
      await queueOrderEmail(db, id, c.purchase, { toEmail: "sales@demo-vendor.example", subject: "Purchase order", body: "Please find the order attached." });
      current = userAs("Level 9: Purchase", c.purchase);
      const after = await getOrderPage(id);
      expect(after).toMatchObject({ version: 2, versions: [{ version: 1, reason: "The lab needs more." }], outbox: [{ status: "WAITING" }], mailConnected: false });
      expect(after?.versions[0].snapshot.totalPaise).toBe(15800);
      expect(after?.amendments).toMatchObject([{ status: "APPROVED", changes: [] }]);
      expect(after?.defaultMail.subject).toMatch(/Purchase order PO\//);
      current = null;
    });

    it("the order's History follows the request: a head of department sees only their own", async () => {
      const { historyAction } = await import("@/lib/actions/history");
      const { id } = await approvedOrder(v1);
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      expect(await historyAction("pur_order", id)).toMatchObject({ ok: true });
      current = userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] });
      expect(await historyAction("pur_order", id)).toMatchObject({ ok: false });
      current = null;
    });

    it("the printed order has the vendor, the lines, the totals and who approved; it is not shown to those who may not see the order", async () => {
      const { getOrderSheet } = await import("@/lib/purchase-data");
      const draft = await createOrder(db, await approvedRequest(), orderForm(v1), c.purchase);
      const { id } = await approvedOrder(v1);
      current = userAs("Level 9: Purchase", c.purchase);
      const before = await getOrderSheet(draft.id);
      expect(before).toMatchObject({ status: "DRAFT", firstApproval: null, finalApproval: null, preparedBy: "Priya Purchase-Test" });
      const sheet = await getOrderSheet(id);
      expect(sheet).toMatchObject({ status: "APPROVED", version: 1, deptName: expect.any(String), vendor: { name: "Demo Order Supplies" }, totals: { netPaise: 13500, taxPaise: 2300, totalPaise: 15800 }, firstApproval: { name: "Hari HOD-Purchase" }, finalApproval: { name: "Asha AGM-Purchase" } });
      expect(sheet?.lines.map((l) => [l.lineNo, l.netPaise, l.taxPaise])).toEqual([[1, 12500, 2250], [2, 1000, 50]]);
      for (const sh of [before!, sheet!]) {
        const pdf = await renderToBuffer(createElement(OrderPdf, { o: sh }) as unknown as Parameters<typeof renderToBuffer>[0]);
        expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
        expect(pdf.length).toBeGreaterThan(2000);
      }
      current = userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] });
      expect(await getOrderSheet(id)).toBeNull();
      current = userAs("Marketing", c.hod);
      await expect(getOrderSheet(id)).rejects.toThrow();
      current = null;
    });

    it("every order has a vendor and lines of its own, and numbers are never repeated", async () => {
      const all = await db.select().from(purOrders);
      expect(new Set(all.map((o) => o.poNo)).size).toBe(all.length);
      expect(all.every((o) => o.vendorId)).toBe(true);
      expect(all.length).toBeGreaterThan(8);
    });
  });
});
