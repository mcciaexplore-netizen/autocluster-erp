/**
 * Purchase (Module 8), Pratik's answers, against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_purchase_answers npx vitest run --project db tests/purchase-answers.db.test.ts
 *
 * - margin of each department for outsourced work (Settings > Purchase), saved, cleared and kept in History;
 * - fixed-rate vendor contracts: asked through row 17, active once approved; an order to that vendor needs no PCS while one covers it;
 *   it does again once the contract ends; another vendor still needs one;
 * - negotiation rounds on a quotation: the price offered, the quotation follows it when asked;
 * - a Payment Desk advice linked to an approved order, shown with where the payment is, taken off with a reason;
 * - a vendor's history; only a head of department writes a request (tests/purchase-requests.db.test.ts).
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@/db/flow-hooks";
import { decideFlow } from "@/db/flow-writer";
import { addContract, endContract, saveMargins } from "@/db/purchase-contract-writer";
import { addNegotiationRound } from "@/db/purchase-negotiation-writer";
import { askOrder, createOrder } from "@/db/purchase-order-writer";
import { linkPayment, unlinkPayment } from "@/db/purchase-payment-link-writer";
import { saveQuote } from "@/db/purchase-pcs-writer";
import { askRequest, saveRequest } from "@/db/purchase-request-writer";
import { saveLimits, saveSeries } from "@/db/purchase-settings-writer";
import { askVendorApproval, saveVendorProfile } from "@/db/purchase-vendor-writer";
import * as s from "@/db/schema";
import { paAuthorities, paOrganizations, paRequests } from "@/db/schema-payadv";
import { purDeptMargins, purNegotiations, purOrders, purPaymentLinks, purQuotes, purVendorContracts } from "@/db/schema-purchase";
import "@/lib/activity";
import { setActorResolver } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { emptyContractInput } from "@/lib/purchase/contracts";
import { emptyOrderInput, type OrderInput } from "@/lib/purchase/orders";
import { emptyQuoteInput } from "@/lib/purchase/pcs";
import { emptyRequestInput } from "@/lib/purchase/requests";
import { emptyVendorInput } from "@/lib/purchase/vendors";
import { testDb } from "./helpers";
import { historyOf, NEEDS_REASON, setupPurchase, userAs, type PurchaseCast } from "./purchase-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

let c: PurchaseCast;
beforeEach(() => setActorResolver(async () => c.logReader));
afterEach(() => setActorResolver(async () => null));

const SERIES = { prefix: "PR", pattern: "{prefix}/{fy}/{seq4}", scope: "INSTITUTE", reset: "YEAR" };
const FUTURE = "2035-06-30";
const flowOf = async (subjectId: string, kind: string) => (await db.select().from(s.flowRequests).where(sql`${s.flowRequests.subjectKind} = ${kind} and ${s.flowRequests.subjectId} = ${subjectId} and ${s.flowRequests.status} = 'WAITING'`))[0];

let vendorNo = 0;
async function approvedVendor(name: string) {
  const { id } = await saveVendorProfile(db, null, { ...emptyVendorInput(), name, phone: "90001 03001", email: `sales${++vendorNo}@answers-vendor.example` }, [{ label: "Demo supplies", categoryId: null }], c.purchase);
  await askVendorApproval(db, id, c.purchase, "Needed for demo supplies.");
  const r = await flowOf(id, "purchase_vendor");
  await decideFlow(db, r.id, c.agm, "APPROVE", "The vendor is needed for demo supplies.");
  await decideFlow(db, r.id, c.accounts, "APPROVE", "Fine from the accounts side.");
  return id;
}
let requestNo = 0;
async function approvedRequest() {
  const { id } = await saveRequest(db, null, { ...emptyRequestInput(), deptCode: "ENV", title: `Demo answers purchase ${++requestNo}`, reason: "Needed for the lab work.", estimated: "50000", lines: [{ itemId: null, description: "Demo bolt", quantity: "10", unit: "nos" }] }, c.hod);
  await askRequest(db, id, c.hod, "Needed for the lab work.");
  const r = await flowOf(id, "purchase_request");
  await decideFlow(db, r.id, c.accounts, "APPROVE", "Within the budget.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead.");
  return id;
}
const orderForm = (vendorId: string): Partial<OrderInput> => ({
  ...emptyOrderInput(),
  vendorId,
  deliveryDate: FUTURE,
  paymentTerms: "30 days",
  lines: [{ id: null, itemId: null, description: "Demo bolt M8", quantity: "10", unit: "nos", rate: "12.5", taxPct: "18", deliveryDate: "" }],
});
const orderOf = async (id: string) => (await db.select().from(purOrders).where(eq(purOrders.id, id)))[0];

let v1 = "";
let v2 = "";

describe.skipIf(skip)("Purchase: Pratik's answers", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    for (const [k, p] of [["REQUEST", "PR"], ["PCS", "PC"], ["PO", "PO"], ["GRN", "GR"]] as const) await saveSeries(db, k, { ...SERIES, prefix: p }, c.admin);
    await saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "100", waitDays: 7 }, c.admin);
    v1 = await approvedVendor("Demo Contract Works");
    v2 = await approvedVendor("Demo Other Works");
  }, 240_000);
  afterAll(() => pool.end());

  describe("the margin of each department (answer 2)", () => {
    it("sets, changes and clears a department's margin; a wrong value is refused; every change is in History", async () => {
      expect(await saveMargins(db, [{ deptCode: "ENV", margin: "15" }, { deptCode: "PPF", margin: "12.5%" }, { deptCode: "RPT", margin: "" }], c.admin)).toEqual({ changed: 2 });
      expect((await db.select().from(purDeptMargins).where(eq(purDeptMargins.deptCode, "ENV")))[0].marginPct).toBe("15.00");
      expect((await db.select().from(purDeptMargins).where(eq(purDeptMargins.deptCode, "PPF")))[0].marginPct).toBe("12.50");
      expect(await saveMargins(db, [{ deptCode: "ENV", margin: "15.00" }], c.admin)).toEqual({ changed: 0 });
      expect(await saveMargins(db, [{ deptCode: "ENV", margin: "" }], c.admin)).toEqual({ changed: 1 });
      expect(await db.select().from(purDeptMargins).where(eq(purDeptMargins.deptCode, "ENV"))).toHaveLength(0);
      await expect(saveMargins(db, [{ deptCode: "ENV", margin: "abc" }], c.admin)).rejects.toThrow(/percentage from 0 to 1000/);
      await expect(saveMargins(db, [{ deptCode: "ENV", margin: "1001" }], c.admin)).rejects.toThrow(/percentage from 0 to 1000/);
      await expect(saveMargins(db, [{ deptCode: "NOPE", margin: "5" }], c.admin)).rejects.toThrow(/could not be found/);
      expect((await historyOf(db, "pur_setting", "margin:ENV")).map((h) => h.action)).toEqual(["changed", "changed"]);
    });
  });

  describe("fixed-rate vendor contracts (answer 2)", () => {
    const form = (vendorId: string) => ({ ...emptyContractInput(), vendorId, title: "CNC job work 2035", scope: "5-axis job work", rate: "850", unit: "hour", validFrom: "2020-01-01", validTo: "2099-12-31" });

    it("is asked through row 17, active once approved; a bad period or missing rate is refused", async () => {
      await expect(addContract(db, { ...form(v1), validTo: "2019-01-01" }, c.purchase, "The vendor gives a fixed rate.")).rejects.toThrow(/cannot end before it starts/);
      await expect(addContract(db, { ...form(v1), rate: "", scope: "" }, c.purchase, "The vendor gives a fixed rate.")).rejects.toThrow(/fixed rate/);
      await expect(addContract(db, form(v1), c.purchase, "")).rejects.toThrow(NEEDS_REASON);
      const made = await addContract(db, form(v1), c.purchase, "The vendor gives a fixed rate for the year.");
      expect((await db.select().from(purVendorContracts).where(eq(purVendorContracts.id, made.id)))[0]).toMatchObject({ status: "WAITING", rate: "850.0000", unit: "hour" });
      const r = await flowOf(made.id, "purchase_vendor_contract");
      await decideFlow(db, r.id, c.agm, "APPROVE", "Good rate.");
      await decideFlow(db, r.id, c.md, "APPROVE", "Approved.");
      expect((await db.select().from(purVendorContracts).where(eq(purVendorContracts.id, made.id)))[0].status).toBe("ACTIVE");
    });

    it("an order to that vendor needs no PCS while the contract covers it; another vendor does; once it ends the PCS is needed again", async () => {
      const [contract] = await db.select().from(purVendorContracts).where(eq(purVendorContracts.vendorId, v1));
      const under = await createOrder(db, await approvedRequest(), orderForm(v1), c.purchase);
      expect((await orderOf(under.id)).contractId).toBe(contract.id);
      await askOrder(db, under.id, c.purchase, "The goods are needed for the lab work.");
      expect((await orderOf(under.id)).status).toBe("ASKED");
      const other = await createOrder(db, await approvedRequest(), orderForm(v2), c.purchase);
      expect((await orderOf(other.id)).contractId).toBeNull();
      await expect(askOrder(db, other.id, c.purchase, "The goods are needed for the lab work.")).rejects.toThrow(/needs an approved PCS/);
      await endContract(db, contract.id, "The vendor's rates changed.", c.admin);
      expect((await db.select().from(purVendorContracts).where(eq(purVendorContracts.id, contract.id)))[0]).toMatchObject({ status: "ENDED", endedReason: "The vendor's rates changed." });
      const after = await createOrder(db, await approvedRequest(), orderForm(v1), c.purchase);
      expect((await orderOf(after.id)).contractId).toBeNull();
      await expect(askOrder(db, after.id, c.purchase, "The goods are needed for the lab work.")).rejects.toThrow(/needs an approved PCS/);
      await expect(endContract(db, contract.id, "Again please.", c.admin)).rejects.toThrow(/already ended/);
    });
  });

  describe("negotiating a quotation (Module 9 answer 6)", () => {
    it("keeps each round, and the quotation follows the offer when asked", async () => {
      const req = await approvedRequest();
      const q = await saveQuote(db, req, null, { ...emptyQuoteInput(), vendorId: v2, base: "1000" }, c.purchase);
      expect(await addNegotiationRound(db, q.id, { offered: "900", note: "First talk on the phone.", applyToQuote: true }, c.purchase)).toEqual({ roundNo: 1 });
      expect((await db.select().from(purQuotes).where(eq(purQuotes.id, q.id)))[0].basePaise).toBe(90_000);
      expect(await addNegotiationRound(db, q.id, { offered: "850", note: "", applyToQuote: false }, c.purchase)).toEqual({ roundNo: 2 });
      expect((await db.select().from(purQuotes).where(eq(purQuotes.id, q.id)))[0].basePaise).toBe(90_000);
      const rounds = await db.select().from(purNegotiations).where(eq(purNegotiations.quoteId, q.id)).orderBy(purNegotiations.roundNo);
      expect(rounds.map((r) => [r.roundNo, r.wasPaise, r.offeredPaise])).toEqual([[1, 100_000, 90_000], [2, 90_000, 85_000]]);
      await expect(addNegotiationRound(db, q.id, { offered: "abc", note: "", applyToQuote: true }, c.purchase)).rejects.toThrow(/price the vendor now offers/);
      expect((await historyOf(db, "pur_request", req)).map((h) => h.action)).toEqual(expect.arrayContaining(["negotiated"]));
    });
  });

  describe("Payment Desk links (answer 3)", () => {
    let orderId = "";
    let poNo = "";
    let adviceId = "";
    beforeAll(async () => {
      await saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
      const req = await approvedRequest();
      const made = await createOrder(db, req, orderForm(v1), c.purchase);
      poNo = made.poNo;
      orderId = made.id;
      const [org] = await db.insert(paOrganizations).values({ name: "Demo Org", code: "DEMOORG" }).returning({ id: paOrganizations.id });
      const [auth] = await db.insert(paAuthorities).values({ orgId: org.id, name: "Demo Authority" }).returning({ id: paAuthorities.id });
      const [adv] = await db
        .insert(paRequests)
        .values({
          orgId: org.id, requestType: "PAYMENT_ADVICE", serialNo: "DEMO/2026-27/0001", financialYear: "2026-27", status: "APPROVED", formDate: "2026-12-01", payeeName: "Demo Contract Works", payeeAddress: "Pune",
          poNumber: poNo, billNo: "B-100", billDate: "2026-12-01", amount: "1062.50", natureOfExpenditure: "Goods", paymentMode: "NEFT", submittedByName: "Demo", submittedByEmail: "demo@example.test",
          submittedByDepartment: "Purchase", recommendingAuthorityId: auth.id, submittedAt: new Date(),
        })
        .returning({ id: paRequests.id });
      adviceId = adv.id;
    });

    it("is linked to an approved order only, once; the order shows it with where the payment is; it can be taken off with a reason", async () => {
      // Approve it the way the approval table does (row 14): the head of the department, then the AGM.
      await askOrder(db, orderId, c.purchase, "The goods are needed for the lab work.");
      await expect(linkPayment(db, { orderId }, "DEMO/2026-27/0001", c.purchase)).rejects.toThrow(/approved purchase order/);
      const f = await flowOf(orderId, "purchase_order");
      await decideFlow(db, f.id, c.hod, "APPROVE", "The order looks right.");
      await decideFlow(db, f.id, c.agm, "APPROVE", "Go ahead with this order.");
      const { getPaymentLinks } = await import("@/lib/purchase-extras-data");
      current = userAs("Level 9: Purchase", c.purchase);
      const before = await getPaymentLinks("order", orderId);
      expect(before?.rows.map((x) => [x.serialNo, x.via, x.state])).toEqual([["DEMO/2026-27/0001", "matched", "APPROVED"]]);
      expect(before).toMatchObject({ canLink: true });
      await expect(linkPayment(db, { orderId }, "NO/SUCH/9999", c.purchase)).rejects.toThrow(/No payment advice with that number/);
      await expect(linkPayment(db, { orderId }, "", c.purchase)).rejects.toThrow(/payment advice number/);
      expect(await linkPayment(db, { orderId }, "demo/2026-27/0001", c.purchase)).toEqual({ serialNo: "DEMO/2026-27/0001" });
      await expect(linkPayment(db, { orderId }, "DEMO/2026-27/0001", c.purchase)).rejects.toThrow(/already linked/);
      const after = await getPaymentLinks("order", orderId);
      expect(after?.rows.map((x) => [x.serialNo, x.via])).toEqual([["DEMO/2026-27/0001", "linked"]]);
      const [link] = await db.select().from(purPaymentLinks).where(eq(purPaymentLinks.paymentRequestId, adviceId));
      await expect(unlinkPayment(db, link.id, "", c.purchase)).rejects.toThrow(NEEDS_REASON);
      await unlinkPayment(db, link.id, "Linked to the wrong order.", c.purchase);
      expect(await db.select().from(purPaymentLinks)).toHaveLength(0);
      expect((await historyOf(db, "pur_order", orderId)).map((h) => h.action)).toEqual(expect.arrayContaining(["payment linked", "payment unlinked"]));
      current = userAs("Viewer", c.store);
      expect(await getPaymentLinks("order", orderId)).toBeNull(); // a viewer does not see payments
      current = null;
    });

    it("a staff reimbursement is not a payment to a vendor", async () => {
      await db.update(paRequests).set({ requestType: "REIMBURSEMENT" }).where(eq(paRequests.id, adviceId));
      await expect(linkPayment(db, { orderId }, "DEMO/2026-27/0001", c.purchase)).rejects.toThrow(/staff reimbursement/);
      await db.update(paRequests).set({ requestType: "PAYMENT_ADVICE" }).where(eq(paRequests.id, adviceId));
    });
  });

  describe("a vendor's history (answer 5)", () => {
    it("counts orders and receipts and has no flag for a vendor with nothing wrong", async () => {
      const { getVendorHistory } = await import("@/lib/purchase-extras-data");
      current = userAs("Level 9: Purchase", c.purchase);
      const h = await getVendorHistory(v1);
      expect(h?.orders).toBeGreaterThanOrEqual(2);
      expect(h?.flags.map((f) => f.key)).not.toContain("late");
      expect(typeof h?.orderedPaise).toBe("number");
      // Purchase and Store are one department at ACDRI: Store sees the amounts too. The others (a Viewer, a head of department) do not.
      current = userAs("Level 8: Store", c.store);
      expect(typeof (await getVendorHistory(v1))?.orderedPaise).toBe("number");
      for (const role of ["Viewer", "Level 4: HOD"]) {
        current = userAs(role, c.store);
        expect((await getVendorHistory(v1))?.orderedPaise, role).toBeNull();
      }
      current = null;
    });
  });
});
