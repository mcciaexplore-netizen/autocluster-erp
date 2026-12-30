/**
 * Purchase, Quotations and the PCS (Module 8, part D), against a real database. Run it on its OWN test database (database tests drop and
 * rebuild the one they use, and other sessions share the default one):
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_purchase npx vitest run --project db tests/purchase-pcs.db.test.ts
 *
 * - quotations: only for an approved request, up to three suppliers, one per vendor, the landed cost, checks on what is typed, changes and
 *   removals with History, locked while the PCS waits or is approved;
 * - the PCS: numbered from Settings > Purchase (blocked until set), the chosen supplier, the reasons for fewer suppliers or a supplier that is
 *   not the lowest, the outsourced-work figures; sent through the approval table's row 13 (head of department, then the AGM);
 * - who sees which request's quotations, who opens the quotation files; the printed PCS;
 * - the module switch and the permission on every action.
 */
import { createElement } from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@/db/flow-hooks";
import { cancelFlow, decideFlow } from "@/db/flow-writer";
import { askPcs, removeQuote, savePcs, saveQuote } from "@/db/purchase-pcs-writer";
import { askRequest, saveRequest } from "@/db/purchase-request-writer";
import { saveLimits, saveSeries } from "@/db/purchase-settings-writer";
import { askVendorApproval, saveVendorProfile, setVendorActive } from "@/db/purchase-vendor-writer";
import * as s from "@/db/schema";
import { purPcs, purQuotes, purRequests } from "@/db/schema-purchase";
import "@/lib/activity"; // makes the record histories also go to the Activity log (for a signed-in person)
import { setActorResolver } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { mayOpenFile } from "@/lib/file-access";
import { PcsPdf } from "@/lib/pdf/pcs-pdf";
import { emptyPcsInput, emptyQuoteInput, type PcsInput, type QuoteInput } from "@/lib/purchase/pcs";
import { emptyRequestInput } from "@/lib/purchase/requests";
import { emptyVendorInput } from "@/lib/purchase/vendors";
import { buildGrants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";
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
const quoteForm = (vendorId: string, over: Partial<QuoteInput> = {}): Partial<QuoteInput> => ({ ...emptyQuoteInput(), vendorId, base: "10000", paymentDays: "30", warrantyMonths: "12", leadWeeks: "4", ...over });
const pcsForm = (over: Partial<PcsInput> = {}): Partial<PcsInput> => ({ ...emptyPcsInput(), ...over });
const pcsOf = async (requestId: string) => (await db.select().from(purPcs).where(eq(purPcs.requestId, requestId)))[0];
const quotesOf = (requestId: string) => db.select().from(purQuotes).where(eq(purQuotes.requestId, requestId));
const flowOf = async (subjectId: string, kind: string, status = "WAITING") => (await db.select().from(s.flowRequests).where(sql`${s.flowRequests.subjectKind} = ${kind} and ${s.flowRequests.subjectId} = ${subjectId} and ${s.flowRequests.status} = ${status}`))[0];

/** A vendor whose registration is approved (the AGM, then Accounts: row 16). */
let vendorNo = 0;
async function approvedVendor(name = `Demo Vendor ${++vendorNo}`) {
  const { id } = await saveVendorProfile(db, null, { ...emptyVendorInput(), name, phone: "90001 02001", email: `sales${vendorNo}@demo-vendor.example` }, [{ label: "Demo supplies", categoryId: null }], c.purchase);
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
  const { id } = await saveRequest(db, null, { ...emptyRequestInput(), deptCode: over.deptCode ?? "ENV", title: over.title ?? `Demo purchase ${++requestNo}`, reason: "Needed for the lab work.", estimated: "50000", lines: [{ itemId: null, description: "Demo item", quantity: "2", unit: "nos" }, { itemId: null, description: "Demo second item", quantity: "1", unit: "set" }] }, by);
  await askRequest(db, id, by, "Needed for the lab work.");
  const r = await flowOf(id, "purchase_request");
  await decideFlow(db, r.id, c.accounts, "APPROVE", "Within the budget.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead.");
  return id;
}
/** Row 13: the head of the department, then the AGM. */
const approvePcs = async (pcsId: string) => {
  const r = await flowOf(pcsId, "purchase_pcs");
  await decideFlow(db, r.id, c.hod, "APPROVE", "The comparison looks right.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with this supplier.");
};

let v1 = "";
let v2 = "";
let v3 = "";

describe.skipIf(skip)("Purchase: quotations and PCS", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    await saveSeries(db, "REQUEST", SERIES, c.admin);
    await saveSeries(db, "PCS", { ...SERIES, prefix: "PCS" }, c.admin); // the other tests make PCSs; the numbering test below clears it and sets it again
    v1 = await approvedVendor("Demo Alpha Supplies");
    v2 = await approvedVendor("Demo Beta Traders");
    v3 = await approvedVendor("Demo Gamma Works");
  }, 240_000);
  afterAll(() => pool.end());

  describe("numbering", () => {
    it("the PCS is not numbered until Settings > Purchase has the PCS number, and the notice says where", async () => {
      const req = await approvedRequest();
      await saveQuote(db, req, null, quoteForm(v1), c.purchase);
      await clearNumbering(db, "PCS"); // this test sets up its own Settings > Purchase value: the PCS number is not set, and its running number starts at 1
      await expect(savePcs(db, req, pcsForm(), c.purchase)).rejects.toThrow(/PCS number is not set up yet.*Settings > Purchase/);
      expect(await pcsOf(req)).toBeUndefined();
      await saveSeries(db, "PCS", { ...SERIES, prefix: "PCS" }, c.admin);
      expect((await savePcs(db, req, pcsForm(), c.purchase)).pcsNo).toMatch(/^PCS\/\d{4}-\d{2}\/0001$/);
    });
  });

  describe("quotations", () => {
    it("only an approved request takes quotations", async () => {
      const draft = (await saveRequest(db, null, { ...emptyRequestInput(), deptCode: "ENV", title: "Demo draft only", reason: "Needed.", estimated: "100", lines: [{ itemId: null, description: "Demo item", quantity: "1", unit: "" }] }, c.hod)).id;
      await expect(saveQuote(db, draft, null, quoteForm(v1), c.purchase)).rejects.toThrow(/approved request/);
      await askRequest(db, draft, c.hod, "Needed for the lab work.");
      await expect(saveQuote(db, draft, null, quoteForm(v1), c.purchase)).rejects.toThrow(/approved request/);
      expect(await db.select().from(purQuotes).where(eq(purQuotes.requestId, draft))).toHaveLength(0);
    });

    it("records a quotation with its landed cost, and keeps it in the request's History", async () => {
      const req = await approvedRequest();
      const file = await crmFile(db, "alpha-quote.pdf");
      const { id } = await saveQuote(db, req, null, quoteForm(v1, { freight: "500", tax: "1,800", packing: "200", remark: " includes delivery ", fileId: file }), c.purchase);
      const [q] = await db.select().from(purQuotes).where(eq(purQuotes.id, id));
      expect(q).toMatchObject({ vendorId: v1, basePaise: 1000000, freightPaise: 50000, taxPaise: 180000, packingPaise: 20000, paymentDays: 30, warrantyMonths: 12, leadWeeks: "4.0", remark: "includes delivery", fileId: file, createdBy: c.purchase });
      const log = await historyOf(db, "pur_request", req);
      expect(log.at(-1)?.action).toBe("quotation recorded");
      expect(log.at(-1)?.summary).toMatch(/Demo Alpha Supplies.*before GST.*with GST/);
    });

    it("checks what is typed in plain words, and saves nothing when something is wrong", async () => {
      const req = await approvedRequest();
      const bad = (over: Partial<QuoteInput>, re: RegExp) => expect(saveQuote(db, req, null, quoteForm(v1, over), c.purchase)).rejects.toThrow(re);
      await bad({ base: "" }, /base price/);
      await bad({ base: "0" }, /more than 0/);
      await bad({ freight: "-3" }, /freight/);
      await bad({ paymentDays: "x" }, /payment days/);
      await bad({ leadWeeks: "4.55" }, /lead time/);
      await bad({ remark: "r".repeat(501) }, /under/);
      await bad({ fileId: "00000000-0000-4000-8000-000000000000" }, /file could not be found/);
      await expect(saveQuote(db, req, null, quoteForm("00000000-0000-4000-8000-000000000000"), c.purchase)).rejects.toThrow(/vendor could not be found/);
      expect(await quotesOf(req)).toHaveLength(0);
    });

    it("one quotation for each vendor, at most three, and none from an inactive vendor", async () => {
      const req = await approvedRequest();
      await saveQuote(db, req, null, quoteForm(v1), c.purchase);
      await expect(saveQuote(db, req, null, quoteForm(v1, { base: "9000" }), c.purchase)).rejects.toThrow(/already a quotation from Demo Alpha Supplies/);
      await saveQuote(db, req, null, quoteForm(v2), c.purchase);
      const inactive = await approvedVendor("Demo Inactive Traders");
      await setVendorActive(db, inactive, false, c.purchase, "They closed their business.");
      await expect(saveQuote(db, req, null, quoteForm(inactive), c.purchase)).rejects.toThrow(/inactive/);
      await saveQuote(db, req, null, quoteForm(v3), c.purchase);
      const fourth = await approvedVendor("Demo Delta Parts");
      await expect(saveQuote(db, req, null, quoteForm(fourth), c.purchase)).rejects.toThrow(/up to 3 suppliers/);
      expect(await quotesOf(req)).toHaveLength(3);
    });

    it("a vendor that is not registered yet can quote, but cannot be chosen", async () => {
      const req = await approvedRequest();
      const draftVendor = (await saveVendorProfile(db, null, { ...emptyVendorInput(), name: "Demo New Vendor" }, [{ label: "Demo", categoryId: null }], c.purchase)).id;
      const { id } = await saveQuote(db, req, null, quoteForm(draftVendor), c.purchase);
      await saveLimits(db, { minSuppliers: 1, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
      await savePcs(db, req, pcsForm({ chosenQuoteId: id }), c.purchase);
      await expect(askPcs(db, req, c.purchase, "This is the only supplier.")).rejects.toThrow(/not an approved vendor yet/);
      await saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
    });

    it("changes and removals keep a History line, and removing needs a reason", async () => {
      const req = await approvedRequest();
      const a = await saveQuote(db, req, null, quoteForm(v1), c.purchase);
      await saveQuote(db, req, a.id, quoteForm(v1, { base: "9500" }), c.purchase);
      expect((await quotesOf(req))[0].basePaise).toBe(950000);
      await expect(saveQuote(db, req, "00000000-0000-4000-8000-000000000000", quoteForm(v1), c.purchase)).rejects.toThrow(/could not be found/);
      await expect(removeQuote(db, a.id, "", c.purchase)).rejects.toThrow(NEEDS_REASON);
      await removeQuote(db, a.id, "Entered against the wrong request.", c.purchase);
      expect(await quotesOf(req)).toHaveLength(0);
      expect((await historyOf(db, "pur_request", req)).map((h) => h.action)).toEqual(expect.arrayContaining(["quotation recorded", "quotation changed", "quotation removed"]));
      expect((await historyOf(db, "pur_request", req)).at(-1)?.summary).toMatch(/wrong request/);
    });
  });

  describe("the PCS", () => {
    it("a number is given once: saving again keeps it, and the next statement gets the next number", async () => {
      const req = await approvedRequest();
      await saveQuote(db, req, null, quoteForm(v1), c.purchase);
      const made = await savePcs(db, req, pcsForm(), c.purchase);
      expect(made.pcsNo).toMatch(/^PCS\/\d{4}-\d{2}\/\d{4}$/);
      const again = await savePcs(db, req, pcsForm({ remark: "Changed." }), c.purchase);
      expect(again).toEqual(made);
      expect((await pcsOf(req)).remark).toBe("Changed.");
      const second = await approvedRequest();
      expect((await savePcs(db, second, pcsForm(), c.purchase)).pcsNo).not.toBe(made.pcsNo);
    });

    it("keeps the chosen quotation (of this request only), the reasons and the outsourced-work figures", async () => {
      const req = await approvedRequest();
      const other = await approvedRequest();
      const q1 = await saveQuote(db, req, null, quoteForm(v1), c.purchase);
      const foreign = await saveQuote(db, other, null, quoteForm(v1), c.purchase);
      await expect(savePcs(db, req, pcsForm({ chosenQuoteId: foreign.id }), c.purchase)).rejects.toThrow(/could not be found on this request/);
      await savePcs(db, req, pcsForm({ chosenQuoteId: q1.id, fewerReason: "Only one vendor makes it.", customerName: "Demo Customer", projectCost: "100000", vendorCost: "60000", acdriCost: "10000", remark: "Urgent job." }), c.purchase);
      expect(await pcsOf(req)).toMatchObject({ chosenQuoteId: q1.id, fewerReason: "Only one vendor makes it.", customerName: "Demo Customer", projectCostPaise: 10000000, vendorCostPaise: 6000000, acdriCostPaise: 1000000, remark: "Urgent job.", status: "DRAFT", createdBy: c.purchase });
      await expect(savePcs(db, req, pcsForm({ projectCost: "lots" }), c.purchase)).rejects.toThrow(/project cost/);
      await expect(savePcs(db, req, pcsForm({ notLowestReason: "r".repeat(501) }), c.purchase)).rejects.toThrow(/under/);
      await savePcs(db, req, pcsForm({ chosenQuoteId: q1.id, remark: "Changed once more." }), c.purchase);
      expect((await historyOf(db, "pur_pcs", (await pcsOf(req)).id)).map((h) => h.action)).toEqual(["created", "changed"]);
    });

    it("cannot be sent without a quotation, a chosen supplier, or the written reasons", async () => {
      const req = await approvedRequest();
      await expect(askPcs(db, req, c.purchase, "Please approve.")).rejects.toThrow(/save the PCS first/);
      await savePcs(db, req, pcsForm(), c.purchase);
      await expect(askPcs(db, req, c.purchase, "")).rejects.toThrow(NEEDS_REASON);
      await expect(askPcs(db, req, c.purchase, "Please approve.")).rejects.toThrow(/at least one vendor quotation/);
      const qa = await saveQuote(db, req, null, quoteForm(v1, { base: "10000" }), c.purchase);
      const qb = await saveQuote(db, req, null, quoteForm(v2, { base: "9000", freight: "2000" }), c.purchase);
      await savePcs(db, req, pcsForm(), c.purchase);
      await expect(askPcs(db, req, c.purchase, "Please approve.")).rejects.toThrow(/choose the supplier/);
      // Two suppliers where three are wanted: a written reason for fewer.
      await savePcs(db, req, pcsForm({ chosenQuoteId: qb.id }), c.purchase);
      await expect(askPcs(db, req, c.purchase, "Please approve.")).rejects.toThrow(/Only 2 suppliers.*minimum is 3/);
      // Beta is cheaper (9000 + 2000 = 11000 against 10000)? No: Alpha is the lowest, so choosing Beta needs a reason too.
      await savePcs(db, req, pcsForm({ chosenQuoteId: qb.id, fewerReason: "Only two vendors make it." }), c.purchase);
      await expect(askPcs(db, req, c.purchase, "Please approve.")).rejects.toThrow(/not the lowest price before GST/);
      await savePcs(db, req, pcsForm({ chosenQuoteId: qb.id, fewerReason: "Only two vendors make it.", notLowestReason: "Beta has the longer warranty." }), c.purchase);
      await askPcs(db, req, c.purchase, "Beta has the better warranty.");
      expect((await pcsOf(req)).status).toBe("ASKED");
      void qa;
    });

    it("compares suppliers without GST: the lowest before GST needs no reason, the lowest with GST does", async () => {
      const req = await approvedRequest();
      const qa = await saveQuote(db, req, null, quoteForm(v1, { base: "10000", tax: "1800" }), c.purchase);
      const qb = await saveQuote(db, req, null, quoteForm(v2, { base: "11000" }), c.purchase); // lower with GST, higher without
      const few = "Only two vendors make it.";
      await savePcs(db, req, pcsForm({ chosenQuoteId: qb.id, fewerReason: few }), c.purchase);
      await expect(askPcs(db, req, c.purchase, "Please approve.")).rejects.toThrow(/not the lowest price before GST/);
      const pcs = await savePcs(db, req, pcsForm({ chosenQuoteId: qa.id, fewerReason: few }), c.purchase);
      await askPcs(db, req, c.purchase, "Alpha is the lowest.");
      current = userAs("Level 9: Purchase", c.purchase);
      const { getPcsSheet } = await import("@/lib/purchase-data");
      expect((await getPcsSheet(pcs.id))?.quotes.map((q) => [q.vendorName, q.beforeGstPaise, q.landedPaise, q.lowest])).toEqual([["Demo Alpha Supplies", 1000000, 1180000, true], ["Demo Beta Traders", 1100000, 1100000, false]]);
    });

    it("goes to the head of the department, then the AGM (row 13); only Purchase asks", async () => {
      const req = await approvedRequest();
      const qa = await saveQuote(db, req, null, quoteForm(v1, { base: "10000" }), c.purchase);
      await saveQuote(db, req, null, quoteForm(v2, { base: "10500" }), c.purchase);
      await saveQuote(db, req, null, quoteForm(v3, { base: "11000" }), c.purchase);
      const pcs = await savePcs(db, req, pcsForm({ chosenQuoteId: qa.id }), c.purchase);
      await expect(askPcs(db, req, c.hod, "I would like it.")).rejects.toThrow();
      await expect(askPcs(db, req, c.store, "I would like it.")).rejects.toThrow();
      await askPcs(db, req, c.purchase, "Alpha is the lowest of three.");
      const r = await flowOf(pcs.id, "purchase_pcs");
      expect(r).toMatchObject({ status: "WAITING" });
      await expect(askPcs(db, req, c.purchase, "Again, please.")).rejects.toThrow(/already waiting/);
      await expect(decideFlow(db, r.id, c.agm, "APPROVE", "Skipping the first step.")).rejects.toThrow();
      await expect(decideFlow(db, r.id, c.hodOther, "APPROVE", "Another department's head.")).rejects.toThrow();
      await decideFlow(db, r.id, c.hod, "APPROVE", "The comparison looks right.");
      expect((await pcsOf(req)).status).toBe("ASKED");
      await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead with this supplier.");
      expect(await pcsOf(req)).toMatchObject({ status: "APPROVED" });
      expect((await pcsOf(req)).decidedAt).toBeTruthy();
      expect((await historyOf(db, "pur_pcs", pcs.id)).map((h) => h.action)).toEqual(["created", "asked", "approved"]);
    });

    it("is locked while it waits and once approved: quotations and the statement cannot change", async () => {
      const req = await approvedRequest();
      const qa = await saveQuote(db, req, null, quoteForm(v1), c.purchase);
      await saveLimits(db, { minSuppliers: 1, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
      const pcs = await savePcs(db, req, pcsForm({ chosenQuoteId: qa.id }), c.purchase);
      await askPcs(db, req, c.purchase, "The only supplier.");
      await expect(saveQuote(db, req, qa.id, quoteForm(v1, { base: "1" }), c.purchase)).rejects.toThrow(/waiting for approval or already approved/);
      await expect(removeQuote(db, qa.id, "Entered by mistake.", c.purchase)).rejects.toThrow(/waiting for approval or already approved/);
      await expect(savePcs(db, req, pcsForm({ chosenQuoteId: qa.id }), c.purchase)).rejects.toThrow(/waiting for approval or already approved/);
      await approvePcs(pcs.id);
      await expect(saveQuote(db, req, null, quoteForm(v2), c.purchase)).rejects.toThrow(/waiting for approval or already approved/);
      await saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
    });

    it("a rejection goes back with the reason; changing a quotation or the statement makes it a draft to send again", async () => {
      const req = await approvedRequest();
      const qa = await saveQuote(db, req, null, quoteForm(v1), c.purchase);
      await saveLimits(db, { minSuppliers: 1, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
      const pcs = await savePcs(db, req, pcsForm({ chosenQuoteId: qa.id }), c.purchase);
      await askPcs(db, req, c.purchase, "The only supplier.");
      const r = await flowOf(pcs.id, "purchase_pcs");
      await expect(decideFlow(db, r.id, c.hod, "REJECT", "")).rejects.toThrow(NEEDS_REASON);
      await decideFlow(db, r.id, c.hod, "REJECT", "Please get one more quotation.");
      expect((await pcsOf(req)).status).toBe("REJECTED");
      expect((await historyOf(db, "pur_pcs", pcs.id)).at(-1)?.summary).toMatch(/was rejected.*one more quotation/);
      await saveQuote(db, req, null, quoteForm(v2, { base: "9000" }), c.purchase);
      expect((await pcsOf(req)).status).toBe("DRAFT");
      await savePcs(db, req, pcsForm({ chosenQuoteId: qa.id, notLowestReason: "Known supplier, better service." }), c.purchase);
      await askPcs(db, req, c.purchase, "Known supplier, better service.");
      await cancelFlow(db, (await flowOf(pcs.id, "purchase_pcs")).id, c.purchase, "I want to add a third quotation.");
      expect((await pcsOf(req)).status).toBe("DRAFT");
      await saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
    });

    it("removing the chosen quotation clears the choice", async () => {
      const req = await approvedRequest();
      const qa = await saveQuote(db, req, null, quoteForm(v1), c.purchase);
      await savePcs(db, req, pcsForm({ chosenQuoteId: qa.id }), c.purchase);
      await removeQuote(db, qa.id, "Entered with the wrong amount.", c.purchase);
      expect((await pcsOf(req)).chosenQuoteId).toBeNull();
    });
  });

  describe("actions, loaders, files and the printed PCS", () => {
    it("the actions need purchase.quotes and the module on", async () => {
      const { saveQuoteAction, removeQuoteAction, savePcsAction, askPcsAction } = await import("@/lib/actions/purchase-quotes");
      const req = await approvedRequest();
      for (const role of ["HOD", "Level 8: Store", "Viewer"]) {
        current = userAs(role, c.hod);
        expect(await saveQuoteAction(req, null, quoteForm(v1) as never)).toMatchObject({ ok: false });
        expect(await removeQuoteAction("00000000-0000-4000-8000-000000000000", "Entered by mistake.")).toMatchObject({ ok: false });
        expect(await savePcsAction(req, pcsForm() as never)).toMatchObject({ ok: false });
        expect(await askPcsAction(req, "Please approve.")).toMatchObject({ ok: false });
      }
      expect(await quotesOf(req)).toHaveLength(0);
      current = userAs("Level 9: Purchase", c.purchase);
      const ok = await saveQuoteAction(req, null, quoteForm(v1) as never);
      expect(ok).toMatchObject({ ok: true });
      await db.update(s.settings).set({ disabledModules: ["purchase"] }).where(eq(s.settings.id, 1));
      try {
        const off = await saveQuoteAction(req, null, quoteForm(v2) as never);
        expect(off).toMatchObject({ ok: false });
        expect((off as { message: string }).message).toMatch(/switched off|permission/);
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      expect(await quotesOf(req)).toHaveLength(1);
      const long = await saveQuoteAction(req, null, { ...quoteForm(v2), remark: "r".repeat(5000) } as never);
      expect(long).toMatchObject({ ok: false });
      current = null;
    });

    it("the quotations page shows only approved requests, and only the ones a person may see", async () => {
      const { getPcsList, getPcsPage } = await import("@/lib/purchase-data");
      const envReq = await approvedRequest({ title: "Demo list env" });
      const ppfReq = await approvedRequest({ deptCode: "PPF", by: c.hodOther, title: "Demo list ppf" });
      const draft = (await saveRequest(db, null, { ...emptyRequestInput(), deptCode: "ENV", title: "Demo list draft", reason: "Needed.", estimated: "100", lines: [{ itemId: null, description: "Demo item", quantity: "1", unit: "" }] }, c.hod)).id;
      await saveQuote(db, envReq, null, quoteForm(v1), c.purchase);
      const titles = async () => (await getPcsList()).rows.map((r) => r.title);
      current = userAs("Level 9: Purchase", c.purchase);
      expect(await titles()).toEqual(expect.arrayContaining(["Demo list env", "Demo list ppf"]));
      expect(await titles()).not.toContain("Demo list draft");
      expect((await getPcsList()).rows.find((r) => r.requestId === envReq)).toMatchObject({ quoteCount: 1, pcsNo: null });
      expect(await getPcsPage(draft)).toBeNull();
      const page = await getPcsPage(envReq);
      expect(page).toMatchObject({ minSuppliers: 3, can: { quote: true, edit: true, ask: false } });
      expect(page?.quotes).toHaveLength(1);
      expect(page?.numberNotice).toBeNull();
      expect(page?.request.lines).toHaveLength(2);
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      expect(await titles()).toContain("Demo list env");
      expect(await titles()).not.toContain("Demo list ppf");
      expect(await getPcsPage(ppfReq)).toBeNull();
      // The enquiry of an outsourced request is a link only for people who can open CRM (Purchase itself cannot).
      const { linkedTo } = await import("@/lib/purchase-data");
      const who = (permissions: Permission[]) => ({ grants: buildGrants([{ permissions, scopeOwnDepartments: false }], { allDepartments: true, departments: [] }) });
      const lead = { id: "demo-lead", leadNo: "DEMO/EN/1" };
      expect(linkedTo(who(["purchase.view"]), undefined, lead)).toEqual({ label: "Enquiry DEMO/EN/1", href: null });
      expect(linkedTo(who(["crm.view"]), undefined, lead)?.href).toBe("/crm/enquiries/demo-lead");
      expect(linkedTo(who(["purchase.view"]), { id: "demo-project", ref: "DEMO-P" }, lead)).toEqual({ label: "Project DEMO-P", href: null });
      expect(await getPcsPage(envReq)).toMatchObject({ can: { quote: false, edit: false, ask: false } });
      current = null;
    });

    it("a quotation file opens for whoever may see the request, and for nobody else", async () => {
      const req = await approvedRequest();
      const file = await crmFile(db, "beta-quote.pdf");
      await saveQuote(db, req, null, quoteForm(v2, { fileId: file }), c.purchase);
      const opens = (u: CurrentUser) => mayOpenFile(db, u, { id: file, kind: "CRM" });
      expect(await opens(userAs("Level 9: Purchase", c.purchase))).toBe(true);
      expect(await opens(userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] }))).toBe(true);
      expect(await opens(userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] }))).toBe(false);
    });

    it("the printed PCS has the suppliers side by side, the lowest, the chosen one, the margin figures and who approved", async () => {
      const { getPcsSheet } = await import("@/lib/purchase-data");
      const req = await approvedRequest();
      const qa = await saveQuote(db, req, null, quoteForm(v1, { base: "10000", freight: "500" }), c.purchase);
      await saveQuote(db, req, null, quoteForm(v2, { base: "9800", tax: "100" }), c.purchase);
      await saveQuote(db, req, null, quoteForm(v3, { base: "12000" }), c.purchase);
      const pcs = await savePcs(db, req, pcsForm({ chosenQuoteId: qa.id, notLowestReason: "Better warranty.", customerName: "Demo Customer", projectCost: "100000", vendorCost: "60000", remark: "Demo remark." }), c.purchase);
      current = userAs("Level 9: Purchase", c.purchase);
      const before = await getPcsSheet(pcs.id);
      expect(before).toMatchObject({ pcsNo: pcs.pcsNo, requestNo: expect.any(String), totalParts: 2, status: "DRAFT", headApproval: null, agmApproval: null, remark: "Demo remark.", preparedBy: "Priya Purchase-Test" });
      expect(before?.quotes.map((q) => [q.vendorName, q.landedPaise, q.lowest, q.chosen])).toEqual([["Demo Alpha Supplies", 1050000, false, true], ["Demo Beta Traders", 990000, true, false], ["Demo Gamma Works", 1200000, false, false]]);
      expect(before?.outsourced).toMatchObject({ customerName: "Demo Customer", projectCostPaise: 10000000, vendorCostPaise: 6000000, acdriCostPaise: null });
      await askPcs(db, req, c.purchase, "Alpha has the better warranty.");
      await approvePcs(pcs.id);
      const after = await getPcsSheet(pcs.id);
      expect(after).toMatchObject({ status: "APPROVED", headApproval: { name: "Hari HOD-Purchase" }, agmApproval: { name: "Asha AGM-Purchase" } });
      const pdf = await renderToBuffer(createElement(PcsPdf, { s: after! }) as unknown as Parameters<typeof renderToBuffer>[0]);
      expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
      expect(pdf.length).toBeGreaterThan(2000);
      current = userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] });
      expect(await getPcsSheet(pcs.id)).toBeNull();
      current = null;
    });

    it("the PCS History follows the request: a head of department sees only their own", async () => {
      const { historyAction } = await import("@/lib/actions/history");
      const req = await approvedRequest();
      const qa = await saveQuote(db, req, null, quoteForm(v1), c.purchase);
      const pcs = await savePcs(db, req, pcsForm({ chosenQuoteId: qa.id }), c.purchase);
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      expect(await historyAction("pur_pcs", pcs.id)).toMatchObject({ ok: true, label: "PCS" });
      current = userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] });
      expect(await historyAction("pur_pcs", pcs.id)).toMatchObject({ ok: false });
      current = null;
    });

    it("every request ends with at most one PCS, and the PCS follows the request's number series", async () => {
      expect((await db.select({ n: sql<number>`count(*)::int` }).from(purPcs))[0].n).toBe((await db.select({ n: sql<number>`count(distinct request_id)::int` }).from(purPcs))[0].n);
      expect((await db.select().from(purRequests)).length).toBeGreaterThan(5);
    });
  });
});
