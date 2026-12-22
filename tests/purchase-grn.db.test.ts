/**
 * Purchase, Goods receipt (Module 8, part F), against a real database. Run it on its OWN test database (database tests drop and rebuild
 * the one they use, and other sessions share the default one):
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_purchase npx vitest run --project db tests/purchase-grn.db.test.ts
 *
 * - numbering: the receipt number comes from Settings > Purchase (blocked until set);
 * - a receipt against an approved order: lines from the order, accepted never above what is still to come, files, changes;
 * - accepting: the inspection and challan rules, stock updated once through the existing "stock received" record, partial and short
 *   deliveries keep the order open until it is received in full (then it closes) or closed with a reason;
 * - reversal only through a stock adjustment approved on row 10, never a deletion; Inventory's own "reverse" refuses a receipt's record;
 * - an emergency receipt without an order: an active, approved vendor, the Settings limit, row 11, stock only when approved;
 * - the loaders, the files, History, the module switch and the permission on every action.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@/db/flow-hooks";
import { cancelFlow, decideFlow } from "@/db/flow-writer";
import { createItem } from "@/db/inv-master-writer";
import { saveEmergencyLimit } from "@/db/org-writer";
import { acceptGrn, askEmergencyGrn, askReversal, cancelGrn, createGrn, saveGrn } from "@/db/purchase-grn-writer";
import { askOrder, closeOrder, createOrder } from "@/db/purchase-order-writer";
import { askRequest, saveRequest } from "@/db/purchase-request-writer";
import { saveSeries } from "@/db/purchase-settings-writer";
import { askVendorApproval, saveVendorProfile, setVendorActive } from "@/db/purchase-vendor-writer";
import * as s from "@/db/schema";
import { purGrnLines, purGrns, purOrderLines, purOrders, purVendorProfiles } from "@/db/schema-purchase";
import { issueStock, reverseDocument } from "@/db/stock-writer";
import "@/lib/activity"; // makes the record histories also go to the Activity log (for a signed-in person)
import { setActorResolver } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { mayOpenFile } from "@/lib/file-access";
import { emptyGrnInput, FULLY_RECEIVED, type GrnInput, type GrnLineInput } from "@/lib/purchase/grn";
import { emptyOrderInput, type OrderInput, type OrderLineInput } from "@/lib/purchase/orders";
import { emptyRequestInput } from "@/lib/purchase/requests";
import { emptyVendorInput } from "@/lib/purchase/vendors";
import { todayInIndia } from "@/lib/tickets";
import { EMPTY_ITEM_FORM } from "@/lib/validation/inventory";
import { testDb } from "./helpers";
import { clearNumbering, crmFile, historyOf, NEEDS_REASON, setupPurchase, userAs, type PurchaseCast } from "./purchase-helpers";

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
const UNSET = "00000000-0000-4000-8000-000000000000";
const TODAY = todayInIndia();

const flowOf = async (subjectId: string, kind: string, status = "WAITING") => (await db.select().from(s.flowRequests).where(sql`${s.flowRequests.subjectKind} = ${kind} and ${s.flowRequests.subjectId} = ${subjectId} and ${s.flowRequests.status} = ${status}`))[0];
const grnOf = async (id: string) => (await db.select().from(purGrns).where(eq(purGrns.id, id)))[0];
const orderOf = async (id: string) => (await db.select().from(purOrders).where(eq(purOrders.id, id)))[0];
const orderLines = (orderId: string) => db.select().from(purOrderLines).where(eq(purOrderLines.orderId, orderId)).orderBy(purOrderLines.lineNo);
const grnLines = (grnId: string) => db.select().from(purGrnLines).where(eq(purGrnLines.grnId, grnId)).orderBy(purGrnLines.lineNo);
const stockOf = async (itemId: string) => Number((await db.select({ q: s.invItems.qtyOnHand }).from(s.invItems).where(eq(s.invItems.id, itemId)))[0].q);

/** A vendor whose registration is approved (the AGM, then Accounts: row 16). */
let vendorNo = 0;
async function approvedVendor(name = `Demo Vendor ${++vendorNo}`) {
  const { id } = await saveVendorProfile(db, null, { ...emptyVendorInput(), name, phone: "90001 04001", email: `sales${vendorNo}@demo-vendor.example` }, [{ label: "Demo supplies", categoryId: null }], c.purchase);
  await askVendorApproval(db, id, c.purchase, "Needed for demo supplies.");
  const r = await flowOf(id, "purchase_vendor");
  await decideFlow(db, r.id, c.agm, "APPROVE", "The vendor is needed for demo supplies.");
  await decideFlow(db, r.id, c.accounts, "APPROVE", "Fine from the accounts side.");
  return id;
}

let itemA = "";
let itemB = "";
let itemBatch = "";
let v1 = "";
let v2 = "";

/** An approved purchase request of ENV (Accounts, then the AGM: row 12). */
let requestNo = 0;
async function approvedRequest(over: { deptCode?: string; by?: string } = {}) {
  const by = over.by ?? c.hod;
  const { id } = await saveRequest(db, null, { ...emptyRequestInput(), deptCode: over.deptCode ?? "ENV", title: `Demo receipt purchase ${++requestNo}`, reason: "Needed for the lab work.", estimated: "50000", lines: [{ itemId: null, description: "Demo item", quantity: "2", unit: "nos" }] }, by);
  await askRequest(db, id, by, "Needed for the lab work.");
  const r = await flowOf(id, "purchase_request");
  await decideFlow(db, r.id, c.accounts, "APPROVE", "Within the budget.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead.");
  return id;
}

const ol = (o: Partial<OrderLineInput> = {}): OrderLineInput => ({ id: null, itemId: null, description: "", quantity: "10", unit: "", rate: "12.5", taxPct: "18", deliveryDate: "", ...o });
/** An approved order (row 14: the head of department, then the AGM) with two item lines (10 and 5). */
async function approvedOrder(vendorId = v1, lines: OrderLineInput[] = [ol({ itemId: itemA }), ol({ itemId: itemB, quantity: "5", rate: "2", taxPct: "5" })], deptCode = "ENV") {
  const req = await approvedRequest(deptCode === "ENV" ? {} : { deptCode, by: c.hodOther });
  const form: Partial<OrderInput> = { ...emptyOrderInput(), vendorId, deliveryDate: FUTURE, paymentTerms: "30 days", lines };
  const { id } = await createOrder(db, req, form, c.purchase);
  await askOrder(db, id, c.purchase, "The goods are needed for the lab work.");
  const r = await flowOf(id, "purchase_order");
  await decideFlow(db, r.id, deptCode === "ENV" ? c.hod : c.hodOther, "APPROVE", "The order looks right.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with this order.");
  return id;
}

/** A receipt against an order: `got` gives received, rejected (accepted follows) for each order line, in order. */
const line = (o: Partial<GrnLineInput> = {}): GrnLineInput => ({ orderLineId: null, itemId: null, description: "", unit: "", receivedQty: "", acceptedQty: "", rejectedQty: "", rate: "", batchNo: "", expiryDate: "", ...o });
const grnForm = (orderId: string | null, lines: GrnLineInput[], over: Partial<GrnInput> = {}): Partial<GrnInput> => ({
  ...emptyGrnInput(TODAY), orderId, vendorId: v1, deptCode: "ENV", challanNo: "CH-1", challanDate: TODAY, inspectionResult: "PASSED", lines, ...over,
});
async function receiptFor(orderId: string, got: { received: string; rejected?: string; acceptedQty?: string }[], over: Partial<GrnInput> = {}) {
  const ols = await orderLines(orderId);
  const lines = got.map((g, i) => line({ orderLineId: ols[i].id, receivedQty: g.received, rejectedQty: g.rejected ?? "", acceptedQty: g.acceptedQty ?? "" })).filter((l) => l.receivedQty !== "");
  return createGrn(db, grnForm(orderId, lines, over), c.store);
}

/** An emergency receipt (no order). */
const emergencyLine = (itemId: string, qty = "10", rate = "100", o: Partial<GrnLineInput> = {}) => line({ itemId, receivedQty: qty, rate, ...o });
const emergencyForm = (lines: GrnLineInput[], over: Partial<GrnInput> = {}) => grnForm(null, lines, { vendorId: v2, deptCode: "ENV", ...over });
async function approveEmergency(grnId: string, finalBy = c.accounts) {
  const r = await flowOf(grnId, "purchase_grn");
  await decideFlow(db, r.id, c.hod, "APPROVE", "It was needed at once.");
  await decideFlow(db, r.id, finalBy, "APPROVE", "Approved.");
}

describe.skipIf(skip)("Purchase: goods receipt", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    await saveSeries(db, "REQUEST", SERIES, c.admin);
    await saveSeries(db, "PO", { ...SERIES, prefix: "PO" }, c.admin);
    await saveSeries(db, "GRN", { ...SERIES, prefix: "GRN" }, c.admin); // the other tests receive goods; the numbering test below clears it and sets it again
    const [cat] = await db.select().from(s.invCategories).limit(1);
    const [unit] = await db.select().from(s.invUnits).limit(1);
    const make = async (name: string, over: Partial<typeof EMPTY_ITEM_FORM> = {}) => (await createItem(db, { ...EMPTY_ITEM_FORM, name, categoryId: cat.id, unitId: unit.id, ...over })).id;
    itemA = await make("Demo Receipt Bolt");
    itemB = await make("Demo Receipt Nut");
    itemBatch = await make("Demo Receipt Resin", { trackBatches: true });
    v1 = await approvedVendor("Demo Receipt Supplies");
    v2 = await approvedVendor("Demo Receipt Traders");
  }, 240_000);
  afterAll(() => pool.end());

  describe("numbering", () => {
    it("a receipt is not numbered until Settings > Purchase has the goods receipt number, and the notice says where", async () => {
      const order = await approvedOrder();
      const ols = await orderLines(order);
      await clearNumbering(db, "GRN"); // this test sets up its own Settings > Purchase value: the receipt number is not set, and its running number starts at 1
      await expect(createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "4" })]), c.store)).rejects.toThrow(/goods receipt number is not set up yet.*Settings > Purchase/);
      expect(await db.select().from(purGrns)).toHaveLength(0);
      await saveSeries(db, "GRN", { ...SERIES, prefix: "GRN" }, c.admin);
      expect((await createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "4" })]), c.store)).grnNo).toMatch(/^GRN\/\d{4}-\d{2}\/0001$/);
    });
  });

  describe("a receipt against an order", () => {
    it("takes what and at what rate from the order, the vendor and department from the order, and keeps a History line", async () => {
      const order = await approvedOrder();
      const ols = await orderLines(order);
      const made = await createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "6", description: "Typed over", rate: "999" })], { vendorId: v2, deptCode: "PPF" }), c.store);
      expect(await grnOf(made.id)).toMatchObject({ status: "DRAFT", emergency: false, orderId: order, vendorId: v1, deptCode: "ENV", receivedBy: c.store, receivedByName: "Sana Store-Purchase", invDocumentId: null, totalPaise: 7500 });
      const [l] = await grnLines(made.id);
      expect(l).toMatchObject({ orderLineId: ols[0].id, itemId: itemA, description: "Demo Receipt Bolt", rate: "12.5000" });
      expect([Number(l.receivedQty), Number(l.acceptedQty), Number(l.rejectedQty)]).toEqual([6, 6, 0]);
      expect((await historyOf(db, "pur_grn", made.id)).map((h) => h.action)).toEqual(["created"]);
    });

    it("only against an approved order that is open", async () => {
      const req = await approvedRequest();
      const draft = (await createOrder(db, req, { ...emptyOrderInput(), vendorId: v1, deliveryDate: FUTURE, lines: [ol({ itemId: itemA })] }, c.purchase)).id;
      const dl = await orderLines(draft);
      await expect(createGrn(db, grnForm(draft, [line({ orderLineId: dl[0].id, receivedQty: "1" })]), c.store)).rejects.toThrow(/not approved/);
      await expect(createGrn(db, grnForm(UNSET, [line({ orderLineId: dl[0].id, receivedQty: "1" })]), c.store)).rejects.toThrow(/could not be found/);
    });

    it("checks the lines: one per order line, only this order's, nothing accepted above what is still to come, at least one", async () => {
      const order = await approvedOrder();
      const other = await approvedOrder();
      const ols = await orderLines(order);
      const foreign = await orderLines(other);
      await expect(createGrn(db, grnForm(order, [line({ orderLineId: foreign[0].id, receivedQty: "1" })]), c.store)).rejects.toThrow(/Line 1 is not a line of this order/);
      await expect(createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "1" }), line({ orderLineId: ols[0].id, receivedQty: "2" })]), c.store)).rejects.toThrow(/Line 1 and line 2 are against the same line/);
      await expect(createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "11" })]), c.store)).rejects.toThrow(/Line 1 \(Demo Receipt Bolt\): 11 is more than is still to come \(10 of 10 ordered\)/);
      // The extra can be written as rejected.
      await createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "11", rejectedQty: "1" })]), c.store);
      await expect(createGrn(db, grnForm(order, []), c.store)).rejects.toThrow(/at least one line/);
      await expect(createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "0" })]), c.store)).rejects.toThrow(/more than 0/);
    });

    it("keeps a challan and an inspection file that are drag-and-drop uploads, not another kind", async () => {
      const order = await approvedOrder();
      const ols = await orderLines(order);
      const bill = (await db.insert(s.files).values({ kind: "BILL", blobPath: "local/b.pdf", fileName: "b.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id }))[0].id;
      const l = [line({ orderLineId: ols[0].id, receivedQty: "2" })];
      await expect(createGrn(db, grnForm(order, l, { challanFileId: bill }), c.store)).rejects.toThrow(/file could not be found/);
      await expect(createGrn(db, grnForm(order, l, { inspectionFileId: UNSET }), c.store)).rejects.toThrow(/file could not be found/);
      const ch = await crmFile(db, "challan.pdf");
      const insp = await crmFile(db, "inspection.pdf");
      const made = await createGrn(db, grnForm(order, l, { challanFileId: ch, inspectionFileId: insp }), c.store);
      expect(await grnOf(made.id)).toMatchObject({ challanFileId: ch, inspectionFileId: insp });
    });

    it("a draft can be changed; a cancelled or accepted receipt cannot", async () => {
      const order = await approvedOrder();
      const ols = await orderLines(order);
      const made = await createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "2" })]), c.store);
      await saveGrn(db, made.id, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "3", rejectedQty: "1" }), line({ orderLineId: ols[1].id, receivedQty: "5" })], { note: "Two boxes." }), c.store);
      expect(await grnLines(made.id)).toHaveLength(2);
      expect(await grnOf(made.id)).toMatchObject({ note: "Two boxes.", totalPaise: 2500 + 1000 });
      expect((await historyOf(db, "pur_grn", made.id)).map((h) => h.action)).toEqual(["created", "changed"]);
      await expect(cancelGrn(db, made.id, "", c.store)).rejects.toThrow(NEEDS_REASON);
      await cancelGrn(db, made.id, "Entered against the wrong order.", c.store);
      expect((await grnOf(made.id)).status).toBe("CANCELLED");
      expect((await historyOf(db, "pur_grn", made.id)).at(-1)?.summary).toMatch(/wrong order/);
      await expect(saveGrn(db, made.id, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "3" })]), c.store)).rejects.toThrow(/closed/);
      await expect(cancelGrn(db, made.id, "Once more, please.", c.store)).rejects.toThrow(/already closed/);
      await expect(saveGrn(db, UNSET, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "3" })]), c.store)).rejects.toThrow(/could not be found/);
    });
  });

  describe("accepting into stock", () => {
    it("needs a challan or invoice with its date, an inspection result, every quantity settled and a remark when something is wrong", async () => {
      const order = await approvedOrder();
      const ols = await orderLines(order);
      const mk = async (l: GrnLineInput[], over: Partial<GrnInput> = {}) => (await createGrn(db, grnForm(order, l, over), c.store)).id;
      const one = [line({ orderLineId: ols[0].id, receivedQty: "4" })];
      await expect(acceptGrn(db, await mk(one, { challanNo: "", challanDate: "" }), c.store)).rejects.toThrow(/challan number and date, or the invoice/);
      await expect(acceptGrn(db, await mk(one, { challanDate: "" }), c.store)).rejects.toThrow(/challan number and date, or the invoice/);
      await expect(acceptGrn(db, await mk(one, { inspectionResult: "NOT_DONE" }), c.store)).rejects.toThrow(/inspection result/);
      await expect(acceptGrn(db, await mk([line({ orderLineId: ols[0].id, receivedQty: "4", acceptedQty: "3" })]), c.store)).rejects.toThrow(/Line 1: write what happened/);
      await expect(acceptGrn(db, await mk([line({ orderLineId: ols[0].id, receivedQty: "4", rejectedQty: "1" })]), c.store)).rejects.toThrow(/remark about the inspection/);
      await expect(acceptGrn(db, await mk(one, { inspectionResult: "PARTLY" }), c.store)).rejects.toThrow(/remark about the inspection/);
      await expect(acceptGrn(db, await mk(one, { inspectionResult: "FAILED", inspectionRemark: "Cracked." }), c.store)).rejects.toThrow(/failed inspection/);
      expect(await stockOf(itemA)).toBe(0);
    });

    it("puts the accepted goods into Inventory once: one record, the vendor's challan, the order's rate, the supplier linked to the vendor", async () => {
      const order = await approvedOrder();
      const made = await receiptFor(order, [{ received: "6" }, { received: "5", rejected: "1" }], { inspectionRemark: "One nut was bent.", challanNo: "CH-77" });
      expect(await stockOf(itemA)).toBe(0);
      const done = await acceptGrn(db, made.id, c.store);
      expect(done.docNo).toBeTruthy();
      expect(await stockOf(itemA)).toBe(6);
      expect(await stockOf(itemB)).toBe(4);
      const g = await grnOf(made.id);
      expect(g).toMatchObject({ status: "ACCEPTED", totalPaise: 7500 + 800 });
      expect(g.acceptedAt).toBeTruthy();
      const [doc] = await db.select().from(s.invDocuments).where(eq(s.invDocuments.id, g.invDocumentId!));
      expect(doc).toMatchObject({ type: "IN", supplierBillNo: "CH-77", docDate: TODAY });
      expect(doc.note).toMatch(/Goods receipt GRN\/.* against purchase order PO\//);
      const moves = await db.select().from(s.invMovements).where(eq(s.invMovements.documentId, doc.id));
      expect(moves.map((m) => [m.itemId, Number(m.qtyIn), Number(m.unitCost)]).sort()).toEqual([[itemA, 6, 12.5], [itemB, 4, 2]].sort());
      const [sup] = await db.select().from(s.invSuppliers).where(eq(s.invSuppliers.id, doc.supplierId!));
      expect(sup).toMatchObject({ name: "Demo Receipt Supplies", vendorId: v1 });
      const log = await historyOf(db, "pur_grn", made.id);
      expect(log.at(-1)?.action).toBe("accepted");
      expect(log.at(-1)?.summary).toMatch(/into stock \(Inventory record .*\/IN\//);
      await expect(acceptGrn(db, made.id, c.store)).rejects.toThrow(/already accepted/);
      await expect(saveGrn(db, made.id, grnForm(order, [line({ orderLineId: (await orderLines(order))[0].id, receivedQty: "1" })]), c.store)).rejects.toThrow(/Goods that were accepted are taken out only by a reversal/);
      // The same vendor keeps the one supplier.
      const again = await receiptFor(order, [{ received: "2" }]);
      await acceptGrn(db, again.id, c.store);
      expect((await db.select().from(s.invSuppliers).where(eq(s.invSuppliers.vendorId, v1))).length).toBe(1);
    });

    it("a short delivery leaves the order open; the rest closes it as received in full; a closed order takes no more", async () => {
      const order = await approvedOrder();
      const stockBefore = await stockOf(itemA);
      const first = await receiptFor(order, [{ received: "6" }, { received: "5" }]);
      await acceptGrn(db, first.id, c.store);
      expect((await orderOf(order)).status).toBe("APPROVED");
      // 3 of the 10 bolts were bent: rejected, so the order still waits for 3 more.
      const second = await receiptFor(order, [{ received: "4", rejected: "1" }], { inspectionRemark: "One bolt was bent.", inspectionResult: "PARTLY" });
      await acceptGrn(db, second.id, c.store);
      expect((await orderOf(order)).status).toBe("APPROVED");
      const third = await receiptFor(order, [{ received: "1" }]);
      await expect(receiptFor(order, [{ received: "2" }])).rejects.toThrow(/Line 1 .*2 is more than is still to come \(1 of 10 ordered\)/);
      await acceptGrn(db, third.id, c.store);
      expect(await orderOf(order)).toMatchObject({ status: "CLOSED", closedReason: FULLY_RECEIVED });
      expect((await orderOf(order)).closedAt).toBeTruthy();
      expect((await historyOf(db, "pur_order", order)).at(-1)?.action).toBe("closed");
      await expect(receiptFor(order, [{ received: "1" }])).rejects.toThrow(/closed/);
      // 6, then 3 (one of the 4 was bent), then 1: ten bolts in all.
      expect(await stockOf(itemA)).toBe(stockBefore + 10);
    });

    it("an order that will not come in full is closed with a reason, and not while a receipt is open", async () => {
      const order = await approvedOrder();
      const made = await receiptFor(order, [{ received: "2" }]);
      await expect(closeOrder(db, order, "The rest will not come.", c.purchase)).rejects.toThrow(/goods receipt of this order is not finished/);
      await acceptGrn(db, made.id, c.store);
      await closeOrder(db, order, "The vendor cannot supply the rest.", c.purchase);
      expect(await orderOf(order)).toMatchObject({ status: "CLOSED", closedReason: "The vendor cannot supply the rest." });
    });

    it("a failed inspection accepts nothing: the receipt is kept, nothing goes into stock", async () => {
      const order = await approvedOrder();
      const before = await stockOf(itemB);
      const made = await receiptFor(order, [{ received: "", acceptedQty: "" }, { received: "5", rejected: "5" }], { inspectionResult: "FAILED", inspectionRemark: "All of them were rusted." });
      await acceptGrn(db, made.id, c.store);
      expect(await grnOf(made.id)).toMatchObject({ status: "ACCEPTED", invDocumentId: null, totalPaise: 0 });
      expect(await stockOf(itemB)).toBe(before);
      expect((await orderOf(order)).status).toBe("APPROVED");
      expect((await historyOf(db, "pur_grn", made.id)).at(-1)?.summary).toMatch(/nothing was accepted into stock/);
      await expect(askReversal(db, made.id, "Please reverse it.", c.store)).rejects.toThrow(/nothing to reverse/);
    });

    it("a batch item needs its batch number and expiry date, and arrives as a batch", async () => {
      const order = await approvedOrder(v1, [ol({ itemId: itemBatch, quantity: "20", rate: "100", taxPct: "0" })]);
      const ols = await orderLines(order);
      const noBatch = await createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "20" })]), c.store);
      await expect(acceptGrn(db, noBatch.id, c.store)).rejects.toThrow(/kept by batch.*batch number and the expiry date/);
      await saveGrn(db, noBatch.id, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "20", batchNo: "B-100", expiryDate: "2032-01-31" })]), c.store);
      await acceptGrn(db, noBatch.id, c.store);
      const batches = await db.select().from(s.invBatches).where(eq(s.invBatches.itemId, itemBatch));
      expect(batches).toMatchObject([{ batchNo: "B-100", expiryDate: "2032-01-31" }]);
      expect(Number(batches[0].qtyOnHand)).toBe(20);
    });

    it("a line without an item from the item list is recorded but not added to stock", async () => {
      const order = await approvedOrder(v1, [ol({ description: "Demo service charge", unit: "job", quantity: "1", rate: "500" })]);
      const ols = await orderLines(order);
      const made = await createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "1" })]), c.store);
      await acceptGrn(db, made.id, c.store);
      expect(await grnOf(made.id)).toMatchObject({ status: "ACCEPTED", invDocumentId: null, totalPaise: 50000 });
      expect((await historyOf(db, "pur_grn", made.id)).at(-1)?.summary).toMatch(/no item in the item list/);
      expect((await orderOf(order)).status).toBe("CLOSED");
    });
  });

  describe("reversal (row 10, a stock adjustment)", () => {
    async function acceptedReceipt() {
      const order = await approvedOrder();
      const made = await receiptFor(order, [{ received: "10" }, { received: "5" }]);
      await acceptGrn(db, made.id, c.store);
      return { order, id: made.id };
    }

    it("only Store asks, with a reason; the head of the department approves first, then the AGM; the goods leave stock by a stock adjustment", async () => {
      const { order, id } = await acceptedReceipt();
      const before = [await stockOf(itemA), await stockOf(itemB)];
      expect((await orderOf(order)).status).toBe("CLOSED");
      await expect(askReversal(db, id, "", c.store)).rejects.toThrow(NEEDS_REASON);
      await expect(askReversal(db, id, "The goods were the wrong ones.", c.purchase)).rejects.toThrow();
      await expect(askReversal(db, id, "The goods were the wrong ones.", c.admin)).rejects.toThrow();
      await expect(askReversal(db, id, "The goods were the wrong ones.", c.hod)).rejects.toThrow();
      await askReversal(db, id, "The goods were the wrong ones.", c.store);
      expect(await grnOf(id)).toMatchObject({ status: "REVERSAL_ASKED", reversalReason: "The goods were the wrong ones." });
      await expect(askReversal(db, id, "Once more, please.", c.store)).rejects.toThrow(/already waiting/);
      await expect(cancelGrn(db, id, "No longer needed.", c.store)).rejects.toThrow(/ask to reverse it/);
      const r = await flowOf(id, "purchase_grn_reversal");
      expect(r).toMatchObject({ ruleKey: "stock_adjustment", deptCode: "ENV" });
      await expect(decideFlow(db, r.id, c.agm, "APPROVE", "Skipping the first step.")).rejects.toThrow();
      await expect(decideFlow(db, r.id, c.hodOther, "APPROVE", "Another department's head.")).rejects.toThrow();
      await decideFlow(db, r.id, c.hod, "APPROVE", "Yes, the goods are to go back.");
      expect(await stockOf(itemA)).toBe(before[0]);
      await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with the reversal.");
      const g = await grnOf(id);
      expect(g.status).toBe("REVERSED");
      expect(await stockOf(itemA)).toBe(before[0] - 10);
      expect(await stockOf(itemB)).toBe(before[1] - 5);
      const [adj] = await db.select().from(s.invDocuments).where(eq(s.invDocuments.id, g.reversalDocumentId!));
      expect(adj).toMatchObject({ type: "ADJ" });
      expect(adj.note).toMatch(/Reversal of goods receipt .*: The goods were the wrong ones/);
      const [reason] = await db.select().from(s.invAdjustReasons).where(eq(s.invAdjustReasons.name, "Goods receipt reversed"));
      expect(reason).toBeTruthy();
      expect((await db.select().from(purGrns).where(eq(purGrns.id, id))).length).toBe(1);
      // The order that was closed only because it was received in full is open again.
      expect(await orderOf(order)).toMatchObject({ status: "APPROVED", closedReason: null, closedAt: null });
      expect((await historyOf(db, "pur_order", order)).at(-1)?.action).toBe("reopened");
      const log = await historyOf(db, "pur_grn", id);
      expect(log.map((h) => h.action)).toEqual(["created", "accepted", "reversal asked", "reversed"]);
      await expect(askReversal(db, id, "Once more, please.", c.store)).rejects.toThrow(/already been reversed/);
      await expect(saveGrn(db, id, grnForm(order, [line({ orderLineId: (await orderLines(order))[0].id, receivedQty: "1" })]), c.store)).rejects.toThrow(/closed/);
    });

    it("Inventory's own reverse refuses a record that came from a goods receipt", async () => {
      const { id } = await acceptedReceipt();
      const g = await grnOf(id);
      await expect(reverseDocument(db, g.invDocumentId!, "Wrong quantity entered")).rejects.toThrow(/came from goods receipt GRN\/.*reversed from Purchase > Goods receipt/);
      expect((await db.select().from(s.invDocuments).where(eq(s.invDocuments.id, g.invDocumentId!)))[0].reversedByDocId).toBeNull();
    });

    it("a rejected or withdrawn reversal leaves the receipt and the stock as they were", async () => {
      const { id } = await acceptedReceipt();
      const stock = await stockOf(itemA);
      await askReversal(db, id, "The goods were the wrong ones.", c.store);
      await decideFlow(db, (await flowOf(id, "purchase_grn_reversal")).id, c.hod, "REJECT", "They are the right goods.");
      expect(await grnOf(id)).toMatchObject({ status: "ACCEPTED", reversalReason: null });
      expect((await historyOf(db, "pur_grn", id)).at(-1)?.summary).toMatch(/was rejected.*goods stay in stock/);
      await askReversal(db, id, "I want to count them again.", c.store);
      await cancelFlow(db, (await flowOf(id, "purchase_grn_reversal")).id, c.store, "Counted, they are right.");
      expect((await grnOf(id)).status).toBe("ACCEPTED");
      expect(await stockOf(itemA)).toBe(stock);
    });

    it("cannot be approved when the goods have been used: the receipt stays and the approval waits", async () => {
      const { id } = await acceptedReceipt();
      const [purpose] = await db.select().from(s.invPurposes).limit(1);
      await issueStock(db, { purposeId: purpose.id, lines: [{ itemId: itemA, qty: String(await stockOf(itemA)) }] });
      await askReversal(db, id, "The goods were the wrong ones.", c.store);
      const r = await flowOf(id, "purchase_grn_reversal");
      await decideFlow(db, r.id, c.hod, "APPROVE", "Yes, the goods are to go back.");
      await expect(decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with the reversal.")).rejects.toThrow(/in stock.*cannot be reversed while the goods are not in stock/);
      expect((await grnOf(id)).status).toBe("REVERSAL_ASKED");
      expect((await flowOf(id, "purchase_grn_reversal"))?.id).toBe(r.id);
      await cancelFlow(db, r.id, c.store, "The goods were used already.");
      expect((await grnOf(id)).status).toBe("ACCEPTED");
    });
  });

  describe("an emergency receipt (row 11)", () => {
    it("is for items from the item list with a rate, from an active vendor, up to the limit in Settings", async () => {
      await saveSeries(db, "GRN", { ...SERIES, prefix: "GRN" }, c.admin);
      const bad = (l: GrnLineInput[], re: RegExp, over: Partial<GrnInput> = {}) => expect(createGrn(db, emergencyForm(l, over), c.purchase)).rejects.toThrow(re);
      await bad([line({ receivedQty: "2", rate: "100", description: "Loose item" })], /choose the item on line 1 from the item list/);
      await bad([emergencyLine(itemA, "2", "")], /rate on line 1/);
      await bad([emergencyLine(itemA, "2")], /vendor could not be found/, { vendorId: UNSET });
      await bad([emergencyLine(itemA, "2")], /department could not be found/, { deptCode: "ZZZ" });
      const inactive = await approvedVendor("Demo Closed Shop");
      await setVendorActive(db, inactive, false, c.purchase, "They closed their business.");
      await bad([emergencyLine(itemA, "2")], /inactive/, { vendorId: inactive });
      // A vendor that is not registered, or whose registration is not approved, is refused too: the same standard as an order.
      const notApproved = /is not an approved vendor yet, so an emergency receipt cannot be made out to them.*Purchase > Vendors/;
      const unregistered = (await db.insert(s.vendors).values({ name: "Demo Plain Shop" }).returning({ id: s.vendors.id }))[0].id;
      const profile = async (name: string) =>
        (await saveVendorProfile(db, null, { ...emptyVendorInput(), name, phone: "90001 04002", email: `${name.toLowerCase().replace(/\s+/g, "")}@demo-vendor.example` }, [{ label: "Demo", categoryId: null }], c.purchase)).id;
      const drafted = await profile("Demo Draft Shop");
      const waiting = await profile("Demo Waiting Shop");
      await askVendorApproval(db, waiting, c.purchase, "Needed for demo supplies.");
      const turnedDown = await profile("Demo Turned Down Shop");
      await askVendorApproval(db, turnedDown, c.purchase, "Needed for demo supplies.");
      await decideFlow(db, (await flowOf(turnedDown, "purchase_vendor")).id, c.agm, "REJECT", "We already have two suppliers for this.");
      for (const vendorId of [unregistered, drafted, waiting, turnedDown]) await bad([emergencyLine(itemA, "2")], notApproved, { vendorId });
      // The default limit is Rs 5,000: 60 x 100 = Rs 6,000 is refused, 50 x 100 = Rs 5,000 is allowed.
      await bad([emergencyLine(itemA, "60", "100")], /emergency receipt can be up to .*5,000.*this one is .*6,000.*purchase request and an order instead/);
      const ok = await createGrn(db, emergencyForm([emergencyLine(itemA, "50", "100")]), c.purchase);
      expect(await grnOf(ok.id)).toMatchObject({ status: "DRAFT", emergency: true, orderId: null, vendorId: v2, deptCode: "ENV", totalPaise: 500000 });
      // Rejected goods do not count towards the limit (only what is accepted).
      await createGrn(db, emergencyForm([emergencyLine(itemA, "60", "100", { rejectedQty: "20" })]), c.purchase);
      await expect(saveGrn(db, ok.id, emergencyForm([emergencyLine(itemA, "51", "100")]), c.purchase)).rejects.toThrow(/up to .*5,000/);
      // Changing a saved receipt over to a vendor that is not approved is refused as well.
      await expect(saveGrn(db, ok.id, emergencyForm([emergencyLine(itemA, "50", "100")], { vendorId: unregistered }), c.purchase)).rejects.toThrow(notApproved);
      expect(await grnOf(ok.id)).toMatchObject({ vendorId: v2 });
    });

    it("a registered shop can be the vendor; the head of the department approves first, then Accounts or the AGM; stock only when approved", async () => {
      const shop = await approvedVendor("Demo Corner Shop");
      const made = await createGrn(db, emergencyForm([emergencyLine(itemB, "10", "100")], { vendorId: shop, deptCode: "ENV" }), c.store);
      const stock = await stockOf(itemB);
      await expect(acceptGrn(db, made.id, c.store)).rejects.toThrow(/sent for approval first/);
      await expect(askEmergencyGrn(db, made.id, c.store, "")).rejects.toThrow(NEEDS_REASON);
      await expect(askEmergencyGrn(db, made.id, c.hod, "The machine was down.")).rejects.toThrow();
      await expect(askEmergencyGrn(db, made.id, c.admin, "The machine was down.")).rejects.toThrow();
      await saveGrn(db, made.id, emergencyForm([emergencyLine(itemB, "10", "100")], { vendorId: shop, deptCode: "ENV" }), c.store);
      await askEmergencyGrn(db, made.id, c.store, "The machine was down and the part was needed at once.");
      expect(await grnOf(made.id)).toMatchObject({ status: "ASKED" });
      await expect(saveGrn(db, made.id, emergencyForm([emergencyLine(itemB, "9", "100")]), c.store)).rejects.toThrow(/waiting for approval/);
      const r = await flowOf(made.id, "purchase_grn");
      expect(r).toMatchObject({ ruleKey: "emergency_goods_receipt", deptCode: "ENV" });
      await expect(decideFlow(db, r.id, c.agm, "APPROVE", "Skipping the first step.")).rejects.toThrow();
      await expect(decideFlow(db, r.id, c.hodOther, "APPROVE", "Another department's head.")).rejects.toThrow();
      await decideFlow(db, r.id, c.hod, "APPROVE", "It was needed at once.");
      expect(await stockOf(itemB)).toBe(stock);
      await decideFlow(db, r.id, c.accounts, "APPROVE", "Approved.");
      expect(await grnOf(made.id)).toMatchObject({ status: "ACCEPTED", totalPaise: 100000 });
      expect(await stockOf(itemB)).toBe(stock + 10);
      expect((await historyOf(db, "pur_grn", made.id)).map((h) => h.action)).toEqual(["created", "changed", "asked", "accepted"]);
      const [sup] = await db.select().from(s.invSuppliers).where(eq(s.invSuppliers.vendorId, shop));
      expect(sup.name).toBe("Demo Corner Shop");
    });

    it("the AGM may give the last approval instead of Accounts", async () => {
      const made = await createGrn(db, emergencyForm([emergencyLine(itemA, "5", "100")]), c.purchase);
      await askEmergencyGrn(db, made.id, c.purchase, "The part was needed at once.");
      await approveEmergency(made.id, c.agm);
      expect((await grnOf(made.id)).status).toBe("ACCEPTED");
    });

    it("a rejection goes back with the reason and nothing goes into stock; changing it makes a draft to send again; a withdrawal makes it a draft", async () => {
      const made = await createGrn(db, emergencyForm([emergencyLine(itemA, "5", "100")]), c.purchase);
      const stock = await stockOf(itemA);
      await askEmergencyGrn(db, made.id, c.purchase, "The part was needed at once.");
      const r = await flowOf(made.id, "purchase_grn");
      await expect(decideFlow(db, r.id, c.hod, "REJECT", "")).rejects.toThrow(NEEDS_REASON);
      await decideFlow(db, r.id, c.hod, "REJECT", "Use the stock in the other store first.");
      expect((await grnOf(made.id)).status).toBe("REJECTED");
      expect(await stockOf(itemA)).toBe(stock);
      expect((await historyOf(db, "pur_grn", made.id)).at(-1)?.summary).toMatch(/was rejected.*Nothing went into stock.*other store/);
      await saveGrn(db, made.id, emergencyForm([emergencyLine(itemA, "4", "100")]), c.purchase);
      expect((await grnOf(made.id)).status).toBe("DRAFT");
      await askEmergencyGrn(db, made.id, c.purchase, "The part is still needed at once.");
      await cancelFlow(db, (await flowOf(made.id, "purchase_grn")).id, c.purchase, "I want to count them again.");
      expect((await grnOf(made.id)).status).toBe("DRAFT");
      await cancelGrn(db, made.id, "The goods were returned to the shop.", c.purchase);
      expect((await grnOf(made.id)).status).toBe("CANCELLED");
    });

    it("an approval is stopped when the limit was lowered, or the vendor became inactive, after it was sent", async () => {
      const made = await createGrn(db, emergencyForm([emergencyLine(itemA, "30", "100")]), c.purchase);
      await askEmergencyGrn(db, made.id, c.purchase, "The part was needed at once.");
      const r = await flowOf(made.id, "purchase_grn");
      await decideFlow(db, r.id, c.hod, "APPROVE", "It was needed at once.");
      await saveEmergencyLimit(db, 1000);
      try {
        await expect(decideFlow(db, r.id, c.accounts, "APPROVE", "Approved.")).rejects.toThrow(/emergency receipt can be up to .*1,000/);
      } finally {
        await saveEmergencyLimit(db, 5000);
      }
      expect((await grnOf(made.id)).status).toBe("ASKED");
      await db.update(s.vendors).set({ isActive: false }).where(eq(s.vendors.id, v2));
      try {
        await expect(decideFlow(db, r.id, c.accounts, "APPROVE", "Approved.")).rejects.toThrow(/inactive/);
      } finally {
        await db.update(s.vendors).set({ isActive: true }).where(eq(s.vendors.id, v2));
      }
      // The registration is checked again at the last approval too (it was approved when the receipt was asked for).
      await db.update(purVendorProfiles).set({ status: "REJECTED" }).where(eq(purVendorProfiles.vendorId, v2));
      try {
        await expect(decideFlow(db, r.id, c.accounts, "APPROVE", "Approved.")).rejects.toThrow(/not an approved vendor yet/);
      } finally {
        await db.update(purVendorProfiles).set({ status: "APPROVED" }).where(eq(purVendorProfiles.vendorId, v2));
      }
      expect((await grnOf(made.id)).status).toBe("ASKED");
      await decideFlow(db, r.id, c.accounts, "APPROVE", "Approved.");
      expect((await grnOf(made.id)).status).toBe("ACCEPTED");
    });

    it("only an emergency receipt goes for approval; a receipt against an order is accepted by Store", async () => {
      const order = await approvedOrder();
      const made = await receiptFor(order, [{ received: "2" }]);
      await expect(askEmergencyGrn(db, made.id, c.store, "The part was needed at once.")).rejects.toThrow(/Only an emergency receipt/);
    });
  });

  describe("actions, loaders, files and History", () => {
    it("the actions check the person and the kind of receipt, the module switch and the length of what is sent", async () => {
      const a = await import("@/lib/actions/purchase-grn");
      const order = await approvedOrder();
      const ols = await orderLines(order);
      const lines = [line({ orderLineId: ols[0].id, receivedQty: "3" })];
      for (const role of ["HOD", "Viewer", "Marketing"]) {
        current = userAs(role, c.hod);
        expect(await a.createGrnAction(grnForm(order, lines) as never)).toMatchObject({ ok: false });
        expect(await a.createGrnAction(emergencyForm([emergencyLine(itemA, "1", "10")]) as never)).toMatchObject({ ok: false });
        expect(await a.saveGrnAction(UNSET, grnForm(order, lines) as never)).toMatchObject({ ok: false });
        expect(await a.acceptGrnAction(UNSET)).toMatchObject({ ok: false });
        expect(await a.askEmergencyGrnAction(UNSET, "Please approve.")).toMatchObject({ ok: false });
        expect(await a.cancelGrnAction(UNSET, "Not needed any more.")).toMatchObject({ ok: false });
        expect(await a.askGrnReversalAction(UNSET, "Please reverse it.")).toMatchObject({ ok: false });
      }
      expect(await db.select().from(purGrns).where(eq(purGrns.orderId, order))).toHaveLength(0);
      // Purchase may record an emergency receipt but not goods against an order; Store may do both.
      current = userAs("Level 9: Purchase", c.purchase);
      const refused = await a.createGrnAction(grnForm(order, lines) as never);
      expect(refused).toMatchObject({ ok: false });
      expect((refused as { message: string }).message).toMatch(/permission to record goods received against an order/);
      const em = await a.createGrnAction(emergencyForm([emergencyLine(itemA, "1", "10")]) as never);
      expect(em).toMatchObject({ ok: true });
      const emId = (em as { data: { id: string } }).data.id;
      expect(await a.acceptGrnAction(emId)).toMatchObject({ ok: false });
      expect(await a.saveGrnAction(emId, emergencyForm([emergencyLine(itemA, "2", "10")]) as never)).toMatchObject({ ok: true });
      current = userAs("Level 8: Store", c.store);
      const made = await a.createGrnAction(grnForm(order, lines) as never);
      expect(made).toMatchObject({ ok: true });
      const id = (made as { data: { id: string } }).data.id;
      expect(await a.saveGrnAction(id, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "4" })]) as never)).toMatchObject({ ok: true });
      expect(await a.acceptGrnAction(id)).toMatchObject({ ok: true });
      expect(await a.askGrnReversalAction(id, "The goods were the wrong ones.")).toMatchObject({ ok: true });
      await db.update(s.settings).set({ disabledModules: ["purchase"] }).where(eq(s.settings.id, 1));
      try {
        const off = await a.createGrnAction(grnForm(order, lines) as never);
        expect(off).toMatchObject({ ok: false });
        expect((off as { message: string }).message).toMatch(/switched off|permission/);
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      expect(await a.createGrnAction({ ...grnForm(order, lines), inspectionRemark: "r".repeat(9000) } as never)).toMatchObject({ ok: false });
      expect(await a.askGrnReversalAction(id, "r".repeat(3000))).toMatchObject({ ok: false });
      current = null;
    });

    it("the list shows the orders with goods still to come only to Store, and each person's own receipts", async () => {
      const { getGrnList } = await import("@/lib/purchase-data");
      const open = await approvedOrder();
      const ppf = await approvedOrder(v1, undefined, "PPF");
      const ppfGrn = await receiptFor(ppf, [{ received: "1" }], { deptCode: "PPF" });
      current = userAs("Level 8: Store", c.store);
      const list = await getGrnList();
      expect(list.can).toEqual({ receive: true, emergency: true });
      expect(list.open.map((o) => o.orderId)).toContain(open);
      expect(list.open.find((o) => o.orderId === open)).toMatchObject({ linesOpen: 2, linesTotal: 2 });
      expect(list.rows.map((r) => r.id)).toContain(ppfGrn.id);
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      const mine = await getGrnList();
      expect(mine.can).toEqual({ receive: false, emergency: false });
      expect(mine.open).toEqual([]);
      expect(mine.rows.map((r) => r.id)).not.toContain(ppfGrn.id);
      current = userAs("Marketing", c.hod);
      await expect(getGrnList()).rejects.toThrow();
      current = null;
    });

    it("the receipt page: new starts from what is still to come on an approved order; an emergency receipt needs its own right; an existing one says what can be done", async () => {
      const { getGrnPage } = await import("@/lib/purchase-data");
      const order = await approvedOrder();
      current = userAs("Level 8: Store", c.store);
      expect(await getGrnPage("new")).toBeNull();
      expect(await getGrnPage("new", { orderId: UNSET })).toBeNull();
      const fresh = await getGrnPage("new", { orderId: order });
      expect(fresh).toMatchObject({ id: "new", emergency: false, status: "DRAFT", order: { id: order }, vendor: { id: v1 }, can: { edit: true } });
      expect(fresh?.lines.map((l) => [l.description, l.ordered, l.alreadyAccepted, l.remaining, l.rate])).toEqual([["Demo Receipt Bolt", "10", "0", "10", "12.5"], ["Demo Receipt Nut", "5", "0", "5", "2"]]);
      const em = await getGrnPage("new", { emergency: true });
      expect(em).toMatchObject({ emergency: true, limitPaise: 500000 });
      const pickable = em?.vendors.map((v) => v.name) ?? [];
      expect(pickable).toEqual(expect.arrayContaining(["Demo Receipt Supplies"]));
      // Only approved, active vendors are offered: not a name-only vendor, a draft, one waiting for approval, a turned-down one, or a closed one.
      for (const no of ["Demo Plain Shop", "Demo Draft Shop", "Demo Waiting Shop", "Demo Turned Down Shop", "Demo Closed Shop"]) expect(pickable).not.toContain(no);
      expect(em?.items.map((i) => i.name)).toEqual(expect.arrayContaining(["Demo Receipt Resin"]));
      expect(em?.items.find((i) => i.name === "Demo Receipt Resin")?.trackBatches).toBe(true);

      const made = await receiptFor(order, [{ received: "4" }]);
      const draft = await getGrnPage(made.id);
      expect(draft).toMatchObject({ grnNo: made.grnNo, status: "DRAFT", can: { edit: true, accept: true, ask: false, cancel: true, reverse: false } });
      expect(draft?.lines).toMatchObject([{ ordered: "10", remaining: "10", receivedQty: "4", acceptedQty: "4", rate: "12.5" }]);
      await acceptGrn(db, made.id, c.store);
      const accepted = await getGrnPage(made.id);
      expect(accepted).toMatchObject({ status: "ACCEPTED", can: { edit: false, accept: false, reverse: true }, totalPaise: 5000 });
      expect(accepted?.stockRecord).toMatch(/\/IN\//);
      expect(accepted?.lines[0]).toMatchObject({ alreadyAccepted: "4", remaining: "6" });
      expect((await getGrnPage("new", { orderId: order }))?.lines[0]).toMatchObject({ remaining: "6" });
      await askReversal(db, made.id, "The goods were the wrong ones.", c.store);
      const asked = await getGrnPage(made.id);
      expect(asked).toMatchObject({ status: "REVERSAL_ASKED", can: { reverse: false } });
      expect(asked?.waiting?.line).toBeTruthy();
      // Purchase can record an emergency receipt but not goods against an order; a head of department only reads their own.
      current = userAs("Level 9: Purchase", c.purchase);
      expect(await getGrnPage("new", { orderId: order })).toBeNull();
      expect(await getGrnPage("new", { emergency: true })).toMatchObject({ emergency: true });
      expect(await getGrnPage(made.id)).toMatchObject({ can: { accept: false, reverse: false, reverseNote: null } });
      current = userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] });
      expect(await getGrnPage(made.id)).toBeNull();
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      expect(await getGrnPage(made.id)).toMatchObject({ can: { edit: false, accept: false, reverse: false } });
      current = null;
    });

    it("an order with nothing still to come has no new receipt page", async () => {
      const { getGrnPage } = await import("@/lib/purchase-data");
      const order = await approvedOrder(v1, [ol({ itemId: itemA, quantity: "2" })]);
      const made = await receiptFor(order, [{ received: "2" }]);
      await acceptGrn(db, made.id, c.store);
      current = userAs("Level 8: Store", c.store);
      expect(await getGrnPage("new", { orderId: order })).toBeNull();
      current = null;
    });

    it("the challan and inspection files open for whoever may see the receipt, and for nobody else", async () => {
      const order = await approvedOrder();
      const ols = await orderLines(order);
      const ch = await crmFile(db, "challan-2.pdf");
      const insp = await crmFile(db, "inspection-2.pdf");
      await createGrn(db, grnForm(order, [line({ orderLineId: ols[0].id, receivedQty: "1" })], { challanFileId: ch, inspectionFileId: insp }), c.store);
      const opens = (u: CurrentUser, id: string) => mayOpenFile(db, u, { id, kind: "CRM" });
      for (const f of [ch, insp]) {
        expect(await opens(userAs("Level 8: Store", c.store), f)).toBe(true);
        expect(await opens(userAs("Level 9: Purchase", c.purchase), f)).toBe(true);
        expect(await opens(userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] }), f)).toBe(true);
        expect(await opens(userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] }), f)).toBe(false);
      }
    });

    it("the receipt's History follows its department: a head of department sees only their own", async () => {
      const { historyAction } = await import("@/lib/actions/history");
      const order = await approvedOrder();
      const made = await receiptFor(order, [{ received: "1" }]);
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      expect(await historyAction("pur_grn", made.id)).toMatchObject({ ok: true, label: "Goods receipt" });
      current = userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] });
      expect(await historyAction("pur_grn", made.id)).toMatchObject({ ok: false });
      current = null;
    });

    it("receipts are never deleted and numbers are never repeated", async () => {
      const all = await db.select().from(purGrns);
      expect(new Set(all.map((g) => g.grnNo)).size).toBe(all.length);
      expect(all.length).toBeGreaterThan(15);
      expect(all.some((g) => g.status === "REVERSED")).toBe(true);
      expect(all.some((g) => g.status === "CANCELLED")).toBe(true);
    });
  });
});
