/**
 * Outsourced work on a customer's quotation (30 Dec 2026), against a real database: the approved PCS and the vendor's price reach the quotation with
 * ACDRI's amount on top, and the price can be negotiated with the vendor again after approval. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_pcsquote npx vitest run --project db tests/quotation-from-pcs.db.test.ts
 * Every name and price here is made up.
 */
import { partsOfLead } from "@/db/crm-outsource-writer";
import { approveFeasibility } from "@/db/lab-feasibility-writer";
import { WITH_VENDOR } from "@/lib/lab/feasibility-reason";
import { openProject, orderedStepsOf } from "@/db/project-writer";
import { and, eq, isNull, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sendLateChallanNotices } from "@/db/challan-late-notices";
import { askPurchaseToNegotiate } from "@/db/quote-negotiate-ask";
import { renderToBuffer } from "@react-pdf/renderer";
import { createElement } from "react";
import { DeliveryPdf } from "@/lib/pdf/delivery-pdf";
import { readPdf } from "@/lib/pdf/pdf-read";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { setActorResolver } from "@/lib/auth/actor";
import "@/lib/activity";
import { cancelFlow, decideFlow } from "@/db/flow-writer";
import { followUpsToShow, markFollowUpsSeen, sendFollowUpNotices } from "@/db/follow-up-notices";
import { createLead, moveLead } from "@/db/lead-writer";
import { settlePoQuery } from "@/db/po-check";
import { addNegotiationRound } from "@/db/purchase-negotiation-writer";
import { keepApprovedPcs, reopenPcs } from "@/db/purchase-pcs-reopen";
import { askPcs, savePcs, saveQuote } from "@/db/purchase-pcs-writer";
import { acceptGrn, createGrn } from "@/db/purchase-grn-writer";
import { askOrder, createOrder } from "@/db/purchase-order-writer";
import { approvedPcsOfLead } from "@/db/quote-pcs-read";
import { askQuotationApproval, contentOfQuotation, createAcdriQuotation, ensureQuoteDefaults, reviseAcdriQuotation, setAcdriStatus, updateAcdriQuotation, type QuoteSheetInput } from "@/db/quote-acdri-writer";
import { quoteBlockOf } from "@/db/quote-gate";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { purDeptMargins, purOrderLines, purPcs, purPcsVersions, purRequests, purSettings, purVendorProfiles } from "@/db/schema-purchase";
import { saveSeries } from "@/db/purchase-settings-writer";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { emptyPcsInput, emptyQuoteInput } from "@/lib/purchase/pcs";
import { getBoard, getChallanSheet, getDeliverySheet, getProjectPage } from "@/lib/projects-data";
import { emptyGrnInput } from "@/lib/purchase/grn";
import { emptyOrderInput } from "@/lib/purchase/orders";
import { getPcsSheet } from "@/lib/purchase-data";
import { getAcdriDetail, getBuilderData, getCustomerHistory } from "@/lib/quotes-data";
import { buildSheet } from "@/lib/quotes/sheet";
import { addDays, todayInIndia } from "@/lib/tickets";
import { testDb, markFeasible } from "./helpers";
import { giveLevel } from "./maintenance-helpers";
import { person, setupPurchase, userAs, type PurchaseCast } from "./purchase-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (o) => ({ ...(await o<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

const today = todayInIndia();
let c: PurchaseCast;
let quoter = "";
let company: { id: string; name: string };
let term = "";
let vendorA = "";
let vendorB = "";
let n = 0;

const SERIES = { pattern: "{prefix}/{fy}/{seq4}", prefix: "PCS", scope: "INSTITUTE", reset: "YEAR" };
const newLead = async () => {
  const lead = await createLead(db, { title: `Demo job ${++n}`, companyId: company.id, companyName: company.name, contactName: "Demo Contact", phone: "9000100001", email: "demo@pcs-quote.example", deptCodes: ["ENV"] });
  await markFeasible(db, lead.id);
  const [stage] = await db.select().from(s.crmStages).where(eq(s.crmStages.key, "quotation"));
  await db.update(s.leads).set({ stageId: stage.id }).where(eq(s.leads.id, lead.id));
  return lead.id;
};
const flow = async (subjectId: string) => (await db.select().from(s.flowRequests).where(and(eq(s.flowRequests.subjectId, subjectId), eq(s.flowRequests.status, "WAITING"))))[0];
const approve = async (pcsId: string) => {
  const f = await flow(pcsId);
  await decideFlow(db, f.id, c.hod, "APPROVE", "The price looks right.");
  await decideFlow(db, f.id, c.agm, "APPROVE", "Go ahead with this vendor.");
};
/** A request for this enquiry with two vendors' prices and an approved PCS: vendor A at `rupees`. */
async function approvedWork(leadId: string, rupees = "10000", pcsOver = {}, ask = true) {
  const [r] = await db.insert(purRequests).values({ requestNo: `DEMO-PR-Q${++n}`, deptCode: "ENV", requestedBy: c.hod, requestedByName: "Demo", title: `Demo vibration test ${n}`, status: "APPROVED", leadId }).returning({ id: purRequests.id });
  const a = await saveQuote(db, r.id, null, { ...emptyQuoteInput(), vendorId: vendorA, base: rupees }, c.purchase);
  await saveQuote(db, r.id, null, { ...emptyQuoteInput(), vendorId: vendorB, base: "99000" }, c.purchase);
  const p = await savePcs(db, r.id, { ...emptyPcsInput(), chosenQuoteId: a.id, ...pcsOver }, c.purchase);
  if (ask) {
    await askPcs(db, r.id, c.purchase, "The lowest price.");
    await approve(p.id);
  }
  return { requestId: r.id, quoteId: a.id, pcsId: p.id, pcsNo: p.pcsNo };
}
const sheet = (leadId: string, lines: QuoteSheetInput["lines"], over: Partial<QuoteSheetInput> = {}): QuoteSheetInput => ({
  leadId, companyId: company.id, contactId: null, deptCode: "ENV", subject: "Demo vibration quotation", quoteDate: today, validUntil: addDays(today, 30), sacCode: "", leadTimeDays: null, kindAttention: "", contactDetails: "",
  contactEmail: "", refEmailSubject: "", refEmailDate: null, lines, discountKinds: [], specialDiscountPct: null, paymentTermId: term, terms: "1) Test terms.", termsOverridden: false, ...over,
});
const job = (pcsId: string, ratePaise: number) => ({ testDetails: "Demo vibration test", facility: "Testing service", ratePaise, hours: 1, pcsId });
const quote = async (id: string) => (await db.select().from(s.quotations).where(eq(s.quotations.id, id)))[0];
const pcsRow = async (id: string) => (await db.select().from(purPcs).where(eq(purPcs.id, id)))[0];
const as = (role: string, id: string) => { current = userAs(role, id); };

describe.skipIf(skip)("Outsourced work: the approved PCS on the customer's quotation", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    await db.update(s.settings).set({ crmM3DefaultsAt: null }).where(eq(s.settings.id, 1));
    await ensureCrmModule3Defaults(db);
    await applyAcdriStages(db);
    await ensureQuoteDefaults(db);
    await db.update(s.settings).set({ quoteCreatedMoveToStageId: null, quoteNumberPrefix: "TST", quoteTaxRate: null, gstPct: "18", homeStateCode: "27", quoteMaxDiscountPct: null, quoteCounterScope: "INSTITUTE", quoteCounterReset: "YEAR" }).where(eq(s.settings.id, 1));
    await saveSeries(db, "PCS", SERIES as never, c.admin);
    await db.insert(purSettings).values({ id: 1, minSuppliers: 2 }).onConflictDoUpdate({ target: purSettings.id, set: { minSuppliers: 2 } });
    quoter = await person(db, "Demo Quoter");
    await giveLevel(db, quoter, 2);
    const [t] = await db.select().from(s.crmCustomerTypes).where(eq(s.crmCustomerTypes.name, "MSME"));
    company = await createCompany(db, { name: "Demo Customer Works", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", stateCode: "27", typeIds: [t.id] });
    term = (await db.select().from(s.crmPaymentTerms).limit(1))[0].id;
    const vendor = async (name: string) => {
      const [v] = await db.insert(s.vendors).values({ name }).returning({ id: s.vendors.id });
      await db.insert(purVendorProfiles).values({ vendorId: v.id, status: "APPROVED" });
      return v.id;
    };
    vendorA = await vendor("Demo Shake Lab");
    vendorB = await vendor("Demo Costly Lab");
  }, 240_000);
  afterAll(async () => {
    current = null;
    await pool.end();
  });

  it("the form gets only approved statements of its own enquiry, with the vendor's price and the department's margin", async () => {
    const lead = await newLead();
    const other = await newLead();
    await db.insert(purDeptMargins).values({ deptCode: "ENV", marginPct: "15" }).onConflictDoUpdate({ target: purDeptMargins.deptCode, set: { marginPct: "15" } });
    const w = await approvedWork(lead);
    await approvedWork(lead, "5000", {}, false); // still a draft
    await approvedWork(other);
    as("Admin", c.admin);
    const data = await getBuilderData({ leadId: lead, mode: "new", uploadEnv: "local" });
    if ("error" in data) throw new Error(data.error);
    expect(data.outsourced).toEqual([expect.objectContaining({ pcsId: w.pcsId, pcsNo: w.pcsNo, vendorName: "Demo Shake Lab", vendorPaise: 1_000_000, acdriPaise: null, marginPct: 15 })]);
    // Each facility comes with its own HSN / SAC code (Settings > Invoicing), "" when it has none.
    const [fac] = await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Demo printed parts" }).returning();
    await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Demo plain rig" });
    await db.insert(s.invoiceFacilityCodes).values({ facilityId: fac.id, code: "39269099" });
    const coded = await getBuilderData({ leadId: lead, mode: "new", uploadEnv: "local" });
    if ("error" in coded) throw new Error(coded.error);
    expect(["Demo printed parts", "Demo plain rig"].map((name) => coded.facilities.find((f) => f.name === name)?.hsnSac)).toEqual(["39269099", ""]);
    await db.update(s.settings).set({ disabledModules: ["purchase"] }).where(eq(s.settings.id, 1));
    const off = await getBuilderData({ leadId: lead, mode: "new", uploadEnv: "local" });
    await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
    expect("error" in off ? null : off.outsourced).toEqual([]);
  });

  it("each line keeps its HSN / SAC code: the facility's, or the one typed; a facility without one never takes the usual code (Issue #164)", async () => {
    const lead = await newLead();
    const line = (facility: string, hsnSac?: string) => ({ testDetails: "Demo part", facility, ratePaise: 10_000, hours: 1, hsnSac });
    const make = (lines: QuoteSheetInput["lines"]) => createAcdriQuotation(db, sheet(lead, lines, { sacCode: "998346" }), quoter);
    await expect(make([line("Demo plain rig", "12ab")])).rejects.toThrow(/Line 1: An HSN\/SAC code is 4 to 8 digits/);
    const q = await make([line("Demo printed parts", "1234"), line("Demo plain rig"), line("Demo plain rig", "8466 1010"), line("Demo name not on the list")]);
    const c1 = await contentOfQuotation(db, q.id);
    expect(c1.lines.map((l) => l.hsnSac ?? null)).toEqual(["39269099", "", "84661010", null]);
    const printed = (content: typeof c1) => buildSheet({ content, quoteNo: "X", revLabel: "", org: {} as never, signs: [], discountLabels: {} }).sacCode;
    expect(printed(c1)).toBe("39269099, 84661010, 998346");
    expect(printed({ ...c1, lines: [c1.lines[1]] })).toBe("");
  });

  it("some parts in-house, some by a vendor: one quotation holds both, and the project carries who does each part", async () => {
    const lead = await newLead();
    const [f] = await db.update(s.labFeasibility).set({ decision: WITH_VENDOR, reason: "Other", reasonNote: "no shaker here", status: "CHECKED" }).where(eq(s.labFeasibility.leadId, lead)).returning();
    await db.delete(s.labFeasibilityRows).where(eq(s.labFeasibilityRows.formId, f.id));
    await db.insert(s.labFeasibilityRows).values([{ formId: f.id, sortOrder: 0, scopeOfWork: "Demo tensile test" }, { formId: f.id, sortOrder: 1, scopeOfWork: "Demo vibration test", withVendor: true }]);
    expect(await approveFeasibility(db, f.id, c.hod)).toEqual({ enquiry: "VENDOR" });
    const inHouse = { testDetails: "Demo tensile test", facility: "Demo tensile rig", ratePaise: 50_000, hours: 2 };
    await expect(createAcdriQuotation(db, sheet(lead, [inHouse]), quoter)).rejects.toThrow(/vendor's answer is still needed/);
    const w = await approvedWork(lead);
    as("Admin", c.admin);
    const data = await getBuilderData({ leadId: lead, mode: "new", uploadEnv: "local" });
    if ("error" in data) throw new Error(data.error);
    const parts = [{ text: "Demo tensile test", withVendor: false }, { text: "Demo vibration test", withVendor: true }];
    expect([data.parts, data.outsourced.length]).toEqual([parts, 1]);
    const q = await createAcdriQuotation(db, sheet(lead, [inHouse, job(w.pcsId, 1_100_000)]), quoter);
    const items = await db.select().from(s.quotationItems).where(eq(s.quotationItems.quotationId, q.id));
    expect(items.sort((a, b) => a.sortOrder - b.sortOrder).map((i) => [i.facility, i.amount, i.pcsId])).toEqual([["Demo tensile rig", "1000.00", null], ["Testing service", "11000.00", w.pcsId]]);
    await db.update(s.leads).set({ confirmedAt: new Date(), confirmationKind: "PO", confirmationNote: "Demo PO" }).where(eq(s.leads.id, lead));
    const p = await openProject(db, lead, c.admin);
    const [project] = await db.select().from(s.projects).where(eq(s.projects.id, p.id));
    const steps = (await orderedStepsOf(db, project)).map((x) => x.key);
    expect(project.isOutsourced).toBe(true);
    expect(steps).toEqual(expect.arrayContaining(["planning", "execution", "os_vendor_po", "os_material_dispatch", "os_grn"]));
    expect(await partsOfLead(db, lead)).toEqual(parts);
  });

  it("the whole job with a vendor: the lab's steps are left out, and the vendor's order and GRN tick their steps by themselves", async () => {
    const lead = await newLead();
    const [f] = await db.update(s.labFeasibility).set({ decision: WITH_VENDOR, reason: "Other", reasonNote: "no shaker here", status: "CHECKED" }).where(eq(s.labFeasibility.leadId, lead)).returning();
    await db.delete(s.labFeasibilityRows).where(eq(s.labFeasibilityRows.formId, f.id));
    await db.insert(s.labFeasibilityRows).values({ formId: f.id, sortOrder: 0, scopeOfWork: "Demo vibration test", withVendor: true });
    await approveFeasibility(db, f.id, c.hod);
    const w = await approvedWork(lead);
    await db.update(s.leads).set({ confirmedAt: new Date(), confirmationKind: "PO", confirmationNote: "Demo PO" }).where(eq(s.leads.id, lead));
    const { id } = await openProject(db, lead, c.admin);
    const steps = async () => orderedStepsOf(db, (await db.select().from(s.projects).where(eq(s.projects.id, id)))[0]);
    const keys = (await steps()).map((x) => x.key);
    for (const k of ["planning", "execution", "raw_data_sheet", "quality_check"]) expect(keys).not.toContain(k);
    expect(keys).toEqual(expect.arrayContaining(["material_in", "os_vendor_po", "os_grn", "material_packing", "sales_order", "material_out"]));
    as("Admin", c.admin);
    const page = await getProjectPage(id);
    expect(page?.steps.map((x) => x.name)).not.toContain("Quality Check");
    expect((await getBoard()).cards.find((x) => x.id === id)?.stepName).toBe("Material In");

    const auto = async () => (await steps()).filter((x) => x.status === "DONE" && x.step?.doneByName === "Automatic").map((x) => x.key);
    await saveSeries(db, "PO", { ...SERIES, prefix: "PO" } as never, c.admin);
    await saveSeries(db, "GRN", { ...SERIES, prefix: "GRN" } as never, c.admin);
    const line = { id: null, itemId: null, description: "Demo vibration test", quantity: "1", unit: "job", rate: "10000", taxPct: "18", deliveryDate: "" };
    const o = await createOrder(db, w.requestId, { ...emptyOrderInput(), vendorId: vendorA, deliveryDate: "2035-06-30", paymentTerms: "30 days", lines: [line] }, c.purchase);
    await askOrder(db, o.id, c.purchase, "Needed for this customer's job.");
    expect(await auto()).toEqual([]);
    const fl = await flow(o.id);
    await decideFlow(db, fl.id, c.hod, "APPROVE", "The order looks right.");
    await decideFlow(db, fl.id, c.agm, "APPROVE", "Go ahead with this order.");
    expect(await auto()).toEqual(["os_vendor_po"]);
    const [ol] = await db.select().from(purOrderLines).where(eq(purOrderLines.orderId, o.id));
    const g = await createGrn(db, { ...emptyGrnInput(today), orderId: o.id, vendorId: vendorA, deptCode: "ENV", challanNo: "CH-9", challanDate: today, inspectionResult: "PASSED", lines: [{ orderLineId: ol.id, itemId: null, description: "", unit: "", receivedQty: "1", acceptedQty: "", rejectedQty: "", rate: "", batchNo: "", expiryDate: "" }] }, c.store);
    expect(await auto()).toEqual(["os_vendor_po"]); // a draft receipt is not enough
    await acceptGrn(db, g.id, c.store);
    expect(await auto()).toEqual(["os_vendor_po", "os_work_at_vendor", "os_grn"]);
  });

  it("an Outsource enquiry with no vendor answer is quoted once its PCS is approved (Issue #131)", async () => {
    const lead = await newLead();
    await db.update(s.leads).set({ isOutsourced: true }).where(eq(s.leads.id, lead));
    const out = { id: lead, isOutsourced: true };
    expect((await quoteBlockOf(db, out))?.message).toMatch(/vendor's answer is still needed/);
    const w = await approvedWork(lead, "10000", {}, false);
    expect(await quoteBlockOf(db, out)).not.toBeNull(); // a statement nobody approved yet does not count
    await askPcs(db, w.requestId, c.purchase, "The lowest price.");
    expect(await quoteBlockOf(db, out)).not.toBeNull();
    await approve(w.pcsId);
    expect(await quoteBlockOf(db, out)).toBeNull();
    expect((await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 1_100_000)]), quoter)).quoteNo).toBeTruthy();
  });

  it("a line from the PCS keeps the vendor's price for staff, and the customer's copy shows only the total", async () => {
    const lead = await newLead();
    const w = await approvedWork(lead, "10000", { vendorCost: "9500", acdriCost: "1500" }); // the figure on the statement wins
    const q = await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 1_100_000)]), quoter);
    expect(q.approvalRequestId).toBeNull();
    expect(q.needsAsk).toBe(false);
    const [it0] = await db.select().from(s.quotationItems).where(eq(s.quotationItems.quotationId, q.id));
    expect(it0).toMatchObject({ pcsId: w.pcsId, vendorPrice: "9500.00", finalRate: "11000.00", unitCode: "PER_JOB", billableQty: "1.000", rateSource: "PCS", hours: null });
    expect((await quote(q.id)).grandTotal).toBe("12980.00");
    const printed = JSON.stringify(buildSheet({ content: await contentOfQuotation(db, q.id), quoteNo: q.quoteNo, revLabel: "", org: { name: "Demo" } as never, signs: [], discountLabels: {} }));
    for (const secret of ["Shake", w.pcsNo, "950000", "9500", "vendor", "PCS", "utsourc"]) expect(printed, secret).not.toContain(secret);
    as("Admin", c.admin);
    const detail = await getAcdriDetail(q.id);
    expect(JSON.stringify(detail!.content)).not.toContain("950000");
    expect(detail!.vendorPriceChanged).toEqual([]);
  });

  it("sign-off names: the real approvers of each version and the maker; fixed names print the role holders (Issue #160)", async () => {
    const lead = await newLead();
    const w = await approvedWork(lead);
    const make = async (over = {}) => {
      setActorResolver(async () => ({ userId: quoter, onBehalfOfUserId: null, ip: null, userAgent: null }) as never);
      const q = await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 1_100_000)], over), quoter).finally(() => setActorResolver(async () => null));
      as("Admin", c.admin);
      return q;
    };
    const signs = async (id: string) => (await getAcdriDetail(id))!.sheet.signs.map((x) => `${x.label}: ${x.name}`);
    const nameOf = async (id: string) => (await db.select({ n: s.appUsers.fullName }).from(s.appUsers).where(eq(s.appUsers.id, id)))[0].n;
    const [hod, agm, md] = [await nameOf(c.hod), await nameOf(c.agm), await nameOf(c.md)];
    const made = "Created by: Demo Quoter";
    // No approval was needed: only the maker.
    const plain = await make();
    expect(await signs(plain.id)).toEqual([made]);
    // A special discount: nobody until it is approved, then the AGM (first) and the MD (final).
    const q = await make({ specialDiscountPct: 5 });
    expect(q.needsAsk).toBe(true);
    const { id: ask } = await askQuotationApproval(db, q.id, c.hod, "The customer brings regular work.");
    await decideFlow(db, ask, c.agm, "APPROVE", "Fine by me.");
    expect(await signs(q.id)).toEqual([made]);
    await decideFlow(db, ask, c.md, "APPROVE", "Go ahead.");
    expect(await signs(q.id)).toEqual([made, `Checked by: ${agm}`, `Approved by: ${md}`]);
    // A revision that needed no approval shows none; the first issue keeps its own.
    await setAcdriStatus(db, q.id, "SENT", quoter);
    await reviseAcdriQuotation(db, q.id, sheet(lead, [job(w.pcsId, 1_100_000)], { specialDiscountPct: 5, subject: "Demo, another subject" }), quoter, { kind: "REVISION", reason: "Another subject was asked." });
    expect(await signs(q.id)).toEqual([made]);
    // A revision with other payment terms goes to the head of the department, then the AGM or the MD: those are printed on it.
    const other = (await db.select().from(s.crmPaymentTerms)).find((x) => x.id !== term)!;
    const r2 = await reviseAcdriQuotation(db, q.id, sheet(lead, [job(w.pcsId, 1_100_000)], { specialDiscountPct: 5, paymentTermId: other.id }), quoter, { kind: "REVISION", reason: "Other payment terms were asked." });
    await decideFlow(db, r2.requestId!, c.hod, "APPROVE", "The terms are fine.");
    await decideFlow(db, r2.requestId!, c.agm, "APPROVE", "Agreed.");
    expect(await signs(q.id)).toEqual([made, `Checked by: ${hod}`, `Approved by: ${agm}`]);
    const versions = (await getAcdriDetail(q.id))!.revisions.map((r) => r.sheet.signs.length);
    expect(versions).toEqual([3, 1, 3]);

    // Fixed names: the role holders on every quotation, as before; "Created by" can be the maker there too.
    await db.update(s.settings).set({ quoteSignoffMode: "FIXED" }).where(eq(s.settings.id, 1));
    try {
      const fixed = await signs(plain.id);
      expect(fixed).toHaveLength(3);
      expect(fixed[0]).not.toBe(made);
      expect(fixed[1]).toContain(agm);
      const [was] = await db.select().from(s.quoteSignoffs).where(eq(s.quoteSignoffs.position, 1));
      await db.update(s.quoteSignoffs).set({ token: "maker" }).where(eq(s.quoteSignoffs.position, 1));
      expect((await signs(plain.id))[0]).toBe(made);
      await db.update(s.quoteSignoffs).set({ token: was.token }).where(eq(s.quoteSignoffs.position, 1));
    } finally {
      await db.update(s.settings).set({ quoteSignoffMode: "APPROVERS" }).where(eq(s.settings.id, 1));
    }
  });

  it("refuses a PCS that is not approved or belongs to another enquiry, the same work twice, and a typed price for the job", async () => {
    const lead = await newLead();
    const draft = await approvedWork(lead, "5000", {}, false);
    const elsewhere = await approvedWork(await newLead());
    const ok = await approvedWork(lead);
    await expect(createAcdriQuotation(db, sheet(lead, [job(draft.pcsId, 900_000)]), quoter)).rejects.toThrow(/not approved for this enquiry/);
    await expect(createAcdriQuotation(db, sheet(lead, [job(elsewhere.pcsId, 1_100_000)]), quoter)).rejects.toThrow(/not approved for this enquiry/);
    await expect(createAcdriQuotation(db, sheet(lead, [job(ok.pcsId, 1_100_000), job(ok.pcsId, 1_100_000)]), quoter)).rejects.toThrow(/twice/);
    await expect(createAcdriQuotation(db, sheet(lead, [{ ...job(ok.pcsId, 1_100_000), pcsId: null, unitCode: "PER_JOB" }]), quoter)).rejects.toThrow(/only for outsourced work/);
  });

  it("below the vendor's price, also through a discount, it needs approval, and the summary does not name the vendor's price", async () => {
    const lead = await newLead();
    const w = await approvedWork(lead);
    const low = await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 990_000)]), quoter);
    expect(low.needsAsk || !!low.approvalRequestId).toBe(true);
    await expect(setAcdriStatus(db, low.id, "SENT", quoter)).rejects.toThrow(/approval/);
    const cut = await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 1_050_000)], { specialDiscountPct: 10 }), c.hod);
    const f = await flow(cut.id);
    expect(f.summary).toMatch(/less than the vendor's approved price/);
    expect(f.summary).not.toContain("10,000");
  });

  it("negotiating again: the old PCS is kept, the quotation keeps its price until the new one is approved, then its maker is told and revises it", async () => {
    const lead = await newLead();
    const w = await approvedWork(lead);
    const q = await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 1_100_000)]), quoter);
    await setAcdriStatus(db, q.id, "SENT", quoter);
    await expect(addNegotiationRound(db, w.quoteId, { offered: "12000", note: "", applyToQuote: true }, c.purchase)).rejects.toThrow(/Negotiate again/);
    await expect(reopenPcs(db, w.requestId, "", c.purchase)).rejects.toThrow(/reason|why/i);
    expect(await reopenPcs(db, w.requestId, "The vendor asked for more.", c.purchase)).toEqual({ versionNo: 1 });
    await expect(reopenPcs(db, w.requestId, "The vendor asked for more.", c.purchase)).rejects.toThrow(/Only an approved PCS/);
    expect(await approvedPcsOfLead(db, lead)).toEqual([]);
    // No order from a PCS that is open again.
    await expect(createOrder(db, w.requestId, { vendorId: vendorA } as never, c.purchase)).rejects.toThrow(/not approved yet/);
    await addNegotiationRound(db, w.quoteId, { offered: "12000", note: "Material got costlier.", applyToQuote: true }, c.purchase);
    // While it is open, a change of the quotation keeps the approved vendor price.
    const mid = await reviseAcdriQuotation(db, q.id, sheet(lead, [job(w.pcsId, 1_100_000)], { subject: "Demo, new subject" }), quoter, { kind: "REVISION", reason: "The customer asked for another subject." });
    expect(mid.applied).toBe(true);
    expect((await contentOfQuotation(db, q.id)).lines[0]).toMatchObject({ vendorPaise: 1_000_000, ratePaise: 1_100_000 });
    await expect(keepApprovedPcs(db, w.requestId, c.purchase)).rejects.toThrow(/changed since the approval/);
    await askPcs(db, w.requestId, c.purchase, "The new price after talking.");
    await approve(w.pcsId);
    const [v] = await db.select().from(purPcsVersions).where(eq(purPcsVersions.pcsId, w.pcsId));
    expect(v).toMatchObject({ versionNo: 1, status: "REPLACED", vendorName: "Demo Shake Lab", vendorPaise: 1_000_000, reason: "The vendor asked for more." });
    expect(v.snapshot.quotes.find((x) => x.id === w.quoteId)?.basePaise).toBe(1_000_000);
    const [bell] = await db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, quoter), like(hrNotifications.dedupeKey, `quote_vendor_price:${q.id}%`)));
    expect(bell.link).toBe(`/quotations/${q.id}`);
    expect(`${bell.title} ${bell.body}`).not.toMatch(/Shake|12,?000|10,?000/);
    as("Admin", c.admin);
    expect((await getAcdriDetail(q.id))!.vendorPriceChanged).toEqual([w.pcsNo]);
    // The old customer price is now below what the vendor charges: it cannot pass without approval; the new one can.
    const r = await reviseAcdriQuotation(db, q.id, sheet(lead, [job(w.pcsId, 1_100_000)]), quoter, { kind: "REVISION", reason: "Trying the old price." });
    expect(r.applied).toBe(false);
    await cancelFlow(db, r.requestId!, quoter, "Not this one after all.");
    const good = await reviseAcdriQuotation(db, q.id, sheet(lead, [job(w.pcsId, 1_300_000)]), quoter, { kind: "REVISION", reason: "The vendor's price changed." });
    expect(good.applied).toBe(true);
    expect((await contentOfQuotation(db, q.id)).lines[0]).toMatchObject({ vendorPaise: 1_200_000, ratePaise: 1_300_000 });
    expect((await getAcdriDetail(q.id))!.vendorPriceChanged).toEqual([]);
  });

  it("the person quoting asks Purchase to negotiate again: the Purchase desk gets it on the bell, and only while the vendor's price can still change", async () => {
    const lead = await newLead();
    const w = await approvedWork(lead);
    const q = await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 1_100_000)]), quoter);
    const plain = await createAcdriQuotation(db, sheet(lead, [{ testDetails: "Demo in-house test", facility: "Demo bench", ratePaise: 10_000, hours: 1, hsnSac: "998346" } as never]), quoter);
    const told = async () => db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, c.purchase), like(hrNotifications.dedupeKey, `quote_negotiate:${w.requestId}%`)));
    await expect(askPurchaseToNegotiate(db, q.id, "ok", quoter)).rejects.toThrow(/at least 5 letters/);
    await expect(askPurchaseToNegotiate(db, plain.id, "Wants 5% less", quoter)).rejects.toThrow(/no work done by a vendor/);
    expect((await askPurchaseToNegotiate(db, q.id, "The customer wants 5% less", quoter)).told).toBeGreaterThan(0);
    const [n] = await told();
    expect(n.link).toBe(`/purchase/quotations/${w.requestId}`);
    expect(n.body).toContain("The customer wants 5% less");
    // Asking changes no price and no status by itself.
    expect((await pcsRow(w.pcsId)).status).toBe("APPROVED");
    await reopenPcs(db, w.requestId, "The customer wants less.", c.purchase);
    await expect(askPurchaseToNegotiate(db, q.id, "The customer asks again", quoter)).rejects.toThrow(/already negotiating/);
    await db.update(purRequests).set({ status: "CONVERTED" }).where(eq(purRequests.id, w.requestId));
    await expect(askPurchaseToNegotiate(db, q.id, "The customer asks again", quoter)).rejects.toThrow(/already made/);
    expect(await told()).toHaveLength(1);
  });

  it("a revision puts the enquiry back at Quotation, but never one that is past the customer's PO, and a supplementary moves nothing", async () => {
    const lead = await newLead();
    const w = await approvedWork(lead);
    const q = await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 1_100_000)]), quoter);
    await setAcdriStatus(db, q.id, "SENT", quoter);
    const put = async (key: string) => db.update(s.leads).set({ stageId: (await db.select().from(s.crmStages).where(eq(s.crmStages.key, key)))[0].id }).where(eq(s.leads.id, lead));
    const at = async () => (await db.select({ key: s.crmStages.key }).from(s.leads).innerJoin(s.crmStages, eq(s.crmStages.id, s.leads.stageId)).where(eq(s.leads.id, lead)))[0].key;
    const revise = (kind: "REVISION" | "SUPPLEMENTARY", subject: string) => reviseAcdriQuotation(db, q.id, sheet(lead, [job(w.pcsId, 1_100_000)], { subject }), quoter, { kind, reason: "The customer asked for it." });
    await put("negotiation");
    await revise("SUPPLEMENTARY", "Demo, extra");
    expect(await at()).toBe("negotiation");
    await revise("REVISION", "Demo, second subject");
    expect(await at()).toBe("quotation");
    const said = await db.select().from(s.leadEvents).where(eq(s.leadEvents.leadId, lead));
    expect(said.some((e) => /Moved back from .* to .*is being revised/.test(e.message))).toBe(true);
    await put("receipt_of_po");
    await revise("REVISION", "Demo, third subject");
    expect(await at()).toBe("receipt_of_po");
  });

  it("the vendor did not move: the approval is put back without asking anyone, and nothing else can be kept that way", async () => {
    const lead = await newLead();
    const w = await approvedWork(lead);
    const before = await pcsRow(w.pcsId);
    await expect(keepApprovedPcs(db, w.requestId, c.purchase)).rejects.toThrow(/not being negotiated/);
    await reopenPcs(db, w.requestId, "Trying for a better price.", c.purchase);
    await addNegotiationRound(db, w.quoteId, { offered: "9900", note: "Only an idea.", applyToQuote: false }, c.purchase);
    await keepApprovedPcs(db, w.requestId, c.purchase);
    const after = await pcsRow(w.pcsId);
    expect({ ...after, updatedAt: null }).toEqual({ ...before, updatedAt: null });
    expect((await db.select().from(purPcsVersions).where(eq(purPcsVersions.pcsId, w.pcsId)))[0].status).toBe("KEPT");
  });

  it("a vendor cost written on the PCS must follow the new price; a draft quotation takes it when it is saved again", async () => {
    const lead = await newLead();
    const w = await approvedWork(lead, "10000", { vendorCost: "10000", acdriCost: "1000" });
    const q = await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 1_100_000)]), quoter);
    await reopenPcs(db, w.requestId, "A lower price was offered.", c.purchase);
    await addNegotiationRound(db, w.quoteId, { offered: "8000", note: "", applyToQuote: true }, c.purchase);
    await expect(askPcs(db, w.requestId, c.purchase, "The lower price.")).rejects.toThrow(/Vendor cost/);
    await savePcs(db, w.requestId, { ...emptyPcsInput(), chosenQuoteId: w.quoteId, vendorCost: "8000", acdriCost: "1000" }, c.purchase);
    await askPcs(db, w.requestId, c.purchase, "The lower price.");
    await approve(w.pcsId);
    const u = await updateAcdriQuotation(db, q.id, sheet(lead, [job(w.pcsId, 900_000)]), quoter, "The vendor's price went down.");
    expect(u.approvalRequestId).toBeNull();
    expect((await contentOfQuotation(db, q.id)).lines[0]).toMatchObject({ vendorPaise: 800_000, ratePaise: 900_000 });
  });

  it("a sent quotation with no answer reminds the quotation person and the head on the bell: one notice a day, until it is answered or expires", async () => {
    const lead = await newLead();
    await db.update(s.quotations).set({ status: "REJECTED" }).where(eq(s.quotations.status, "SENT"));
    const w = await approvedWork(lead);
    const q = await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 1_100_000)]), quoter);
    const q2 = await createAcdriQuotation(db, sheet(await newLead(), [job((await approvedWork(lead)).pcsId, 1_100_000)]), quoter).catch(() => null);
    expect(q2).toBeNull(); // a statement of another enquiry is refused, so the second quotation is made on the first enquiry
    const second = await createAcdriQuotation(db, sheet(lead, [job(w.pcsId, 1_200_000)]), quoter);
    await setAcdriStatus(db, q.id, "SENT", quoter);
    await setAcdriStatus(db, second.id, "SENT", quoter);
    expect((await quote(q.id)).sentOn).toBe(today);
    const at = (days: number, hour = 10) => new Date(`${addDays(today, days)}T${String(hour).padStart(2, "0")}:00:00+05:30`);
    const bell = async (u: string) => (await db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, u), eq(hrNotifications.kind, "follow_up")))).map((x) => `${x.title}|${x.body}`);
    const run = (days: number, hour?: number) => sendFollowUpNotices(db, at(days, hour), { crm: false, quotations: true });
    expect((await run(2)).quotations).toBe(0);
    expect((await run(3, 8)).quotations).toBe(0); // before 09:00
    const both = await Promise.all([run(3), run(3)]);
    expect(both.map((r) => r.quotations).sort()).toEqual([0, 2]);
    for (const u of [quoter, c.hod]) {
      const got = await bell(u);
      expect(got).toHaveLength(1);
      expect(got[0]).toMatch(/^2 follow-ups with customers today\|/);
      expect(got[0]).toContain((await quote(q.id)).quoteNo);
      expect(got[0]).toContain((await quote(second.id)).quoteNo);
      expect(got[0]).not.toMatch(/₹|vendor|PCS/i); // no price, no vendor
    }
    expect(await bell(c.hodOther)).toEqual([]);
    expect((await run(9)).quotations).toBe(0);
    await setAcdriStatus(db, second.id, "REJECTED", quoter, "Chose another lab");
    expect((await run(10)).quotations).toBe(1);
    expect(await bell(quoter)).toHaveLength(2);
    expect((await run(31)).quotations).toBe(0); // expired
    const [lost] = await db.select().from(s.crmStages).where(eq(s.crmStages.type, "LOST"));
    await db.update(s.leads).set({ stageId: lost.id }).where(eq(s.leads.id, lead));
    expect((await run(17)).quotations).toBe(0); // the enquiry is lost
  });

  it("a follow-up planned for today is on the bell of the person it is assigned to, once", async () => {
    const lead = await newLead();
    const u = await person(db, "Demo Follower");
    const [m] = await db.select({ id: s.appUsers.teamMemberId }).from(s.appUsers).where(eq(s.appUsers.id, u));
    await db.insert(s.crmActivities).values([1, 2].map(() => ({ leadId: lead, type: "FOLLOW_UP" as const, dueDate: today, assignedTo: m.id })));
    const noon = new Date(`${today}T12:00:00+05:30`);
    await sendFollowUpNotices(db, noon, { crm: true, quotations: false });
    await sendFollowUpNotices(db, noon, { crm: true, quotations: false });
    const got = await db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, u), eq(hrNotifications.kind, "follow_up")));
    expect(got.map((g) => [g.title, g.link])).toEqual([["Follow up with a customer today", `/crm/enquiries/${lead}`]]);
  });

  it("the pop-up shows today's follow-ups to a quotation person and the head, once a day, without waiting for the bell's job", async () => {
    await db.update(s.quotations).set({ status: "REJECTED" }).where(eq(s.quotations.status, "SENT"));
    const lead = await newLead();
    const q = await createAcdriQuotation(db, sheet(lead, [job((await approvedWork(lead)).pcsId, 1_100_000)]), quoter);
    await setAcdriStatus(db, q.id, "SENT", quoter);
    const [m] = await db.select({ id: s.appUsers.teamMemberId }).from(s.appUsers).where(eq(s.appUsers.id, quoter));
    const day = addDays(today, 3);
    await db.insert(s.crmActivities).values({ leadId: lead, type: "FOLLOW_UP" as const, dueDate: day, assignedTo: m.id });
    const on = { crm: true, quotations: true };
    expect(await followUpsToShow(db, quoter, on, addDays(today, 2))).toEqual([]);
    expect((await followUpsToShow(db, quoter, on, day)).map((i) => i.link)).toEqual([`/quotations/${q.id}`, `/crm/enquiries/${lead}`]);
    expect((await followUpsToShow(db, c.hod, on, day)).map((i) => i.link)).toEqual([`/quotations/${q.id}`]);
    for (const u of [c.hodOther, c.purchase]) expect(await followUpsToShow(db, u, on, day)).toEqual([]);
    expect(await followUpsToShow(db, quoter, { crm: false, quotations: false }, day)).toEqual([]);
    await sendFollowUpNotices(db, new Date(`${day}T10:00:00+05:30`), on); // the bell's job has run: the pop-up still has it
    expect(await followUpsToShow(db, quoter, on, day)).toHaveLength(2);
    await markFollowUpsSeen(db, quoter, day);
    await markFollowUpsSeen(db, quoter, day);
    expect(await followUpsToShow(db, quoter, on, day)).toEqual([]);
    expect(await followUpsToShow(db, c.hod, on, day)).toHaveLength(1);
    expect((await followUpsToShow(db, quoter, on, addDays(day, 7))).map((i) => i.link)).toEqual([`/quotations/${q.id}`]);
  });

  it("a PO that does not match the quotation is a query with a bell notice; it never stops the move, and a matching PO raises none", async () => {
    const [stage] = await db.select().from(s.crmStages).where(eq(s.crmStages.key, "receipt_of_po"));
    const [set] = await db.select().from(s.settings).where(eq(s.settings.id, 1));
    await db.update(s.settings).set({ disabledModules: ["projects"] }).where(eq(s.settings.id, 1));
    const start = async (accept = true) => {
      const lead = await newLead();
      const q = await createAcdriQuotation(db, sheet(lead, [job((await approvedWork(lead)).pcsId, 1_100_000)]), quoter);
      await setAcdriStatus(db, q.id, "SENT", quoter);
      if (accept) await setAcdriStatus(db, q.id, "ACCEPTED", quoter, "The customer agreed by email");
      return { lead, q: await quote(q.id) };
    };
    const move = (lead: string, amount: string, po = {}) => moveLead(db, lead, stage.id, { gst: { registered: false, stateCode: "27" }, pending: "Nothing pending", confirmation: { kind: "PO", note: "Demo PO by email", po: { number: "DEMO-PO-7", date: today, amount, ...po } } });
    const row = async (id: string) => (await db.select().from(s.leads).where(eq(s.leads.id, id)))[0];
    const told = async (id: string) => (await db.select().from(hrNotifications).where(like(hrNotifications.dedupeKey, `crm:po-query:${id}:%`))).map((x) => x.userId).sort();
    const a = await start();
    await expect(move(a.lead, "0x10")).rejects.toThrow(/PO amount/);
    await expect(move(a.lead, "100", { date: addDays(today, 1) })).rejects.toThrow(/future/);
    await expect(move(a.lead, "100", { number: " " })).rejects.toThrow(/PO number/);
    expect((await row(a.lead)).poNumber).toBeNull();
    const r = await move(a.lead, "9,000");
    expect(r.changed).toBe(true);
    expect(r.poQuery).toContain(a.q.quoteNo);
    expect(await row(a.lead)).toMatchObject({ stageId: stage.id, poNumber: "DEMO-PO-7", poDate: today, poAmount: "9000.00", poQuery: r.poQuery, poQuerySettledAt: null });
    expect(await told(a.lead)).toEqual([c.hod, quoter].sort());
    await expect(settlePoQuery(db, a.lead, "ok")).rejects.toThrow(/few words/);
    await settlePoQuery(db, a.lead, "The customer sent a corrected PO");
    expect((await row(a.lead)).poQueryNote).toBe("The customer sent a corrected PO");
    await expect(settlePoQuery(db, a.lead, "The customer sent another")).rejects.toThrow(/no open PO query/);
    for (const [accept, pick] of [[true, "grandTotal"], [false, "taxableValue"]] as const) {
      const b = await start(accept);
      expect((await move(b.lead, b.q[pick])).poQuery ?? null).toBeNull();
      expect(await told(b.lead)).toEqual([]);
    }
    const none = await newLead(); // nothing sent: nothing to compare
    expect((await move(none, "500")).poQuery ?? null).toBeNull();
    await db.update(s.settings).set({ disabledModules: set.disabledModules }).where(eq(s.settings.id, 1));
  });

  it("customer history shows the payment totals only to people who make quotations, and says so when Invoicing is off", async () => {
    const [{ n: made }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.quotations).where(and(eq(s.quotations.companyId, company.id), isNull(s.quotations.cancelledAt), isNull(s.quotations.deletedAt)));
    as("Admin", c.admin);
    expect((await getCustomerHistory(company.id))?.payments).toEqual({ duePaise: 0, billedPaise: 0, quotations: made, tdsPaise: 0 });
    await db.update(s.settings).set({ disabledModules: ["invoicing"] }).where(eq(s.settings.id, 1));
    const off = await getCustomerHistory(company.id);
    await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
    expect(off?.payments).toBe("OFF");
    current = { ...current!, grants: buildGrants([{ permissions: ["quotes.view"], scopeOwnDepartments: false }], { allDepartments: true, departments: [] }) } as CurrentUser;
    expect((await getCustomerHistory(company.id))?.payments).toBeNull();
  });

  it("the challan that goes to the vendor has the project number and never the customer's name", async () => {
    const lead = await newLead();
    const [p] = await db.insert(s.projects).values({ leadId: lead, ref: "DEMO/CH/1", deptCode: "ENV", isOutsourced: true } as typeof s.projects.$inferInsert).returning();
    const [ch] = await db.insert(s.projectChallans).values({ projectId: p.id, direction: "OUT", number: "DEMO/CO/1", challanDate: today, vendorId: vendorA, vendorName: "Demo Shake Lab", purpose: "Vibration test" }).returning();
    as("Admin", c.admin);
    const paper = await getChallanSheet(ch.id);
    expect(paper?.ref).toBe("DEMO/CH/1");
    expect(JSON.stringify(paper)).not.toContain(company.name);

    // Late: one notice a day to the Purchase desk, from 09:00, until it is back.
    const at = (day: string, hour: string) => new Date(`${day}T${hour}:10:00+05:30`);
    const bells = async () => db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, c.purchase), like(hrNotifications.dedupeKey, `challan_late:${ch.id}%`)));
    await db.update(s.projectChallans).set({ expectedReturnOn: today }).where(eq(s.projectChallans.id, ch.id));
    await sendLateChallanNotices(db, at(today, "10"));
    await sendLateChallanNotices(db, at(addDays(today, 1), "08"));
    expect(await bells()).toHaveLength(0);
    await sendLateChallanNotices(db, at(addDays(today, 1), "09"));
    await sendLateChallanNotices(db, at(addDays(today, 1), "15"));
    expect(await bells()).toHaveLength(1);
    await sendLateChallanNotices(db, at(addDays(today, 2), "09"));
    const both = await bells();
    expect(both).toHaveLength(2);
    expect(`${both[0].title} ${both[0].body}`).toContain("DEMO/CO/1");
    expect(`${both[0].title} ${both[0].body}`).not.toContain(company.name);
    await db.update(s.projectChallans).set({ status: "RETURNED" }).where(eq(s.projectChallans.id, ch.id));
    await sendLateChallanNotices(db, at(addDays(today, 3), "09"));
    expect(await bells()).toHaveLength(2);
  });

  it("the delivery challan for the customer prints the material, the invoice and the report, and never a vendor or a price", async () => {
    const lead = await newLead();
    await db.update(s.leads).set({ companyId: company.id, poNumber: "DEMO-PO-9" }).where(eq(s.leads.id, lead));
    const [p] = await db.insert(s.projects).values({ leadId: lead, ref: "DEMO/DL/1", deptCode: "ENV", isOutsourced: true } as typeof s.projects.$inferInsert).returning();
    const [e] = await db.insert(s.inwardEntries).values({ projectId: p.id, number: "DEMO/IN/9", receivedOn: today, receivedByName: "Demo Store" }).returning();
    const [i] = await db.insert(s.inwardItems).values({ entryId: e.id, description: "Demo bracket", quantity: "2", unit: "nos", returnable: true }).returning();
    const [d] = await db.insert(s.projectDeliveries).values({ projectId: p.id, number: "DEMO/DC/9", deliveredOn: today, sentByName: "Demo Store", itemsNote: "Two tested parts",
      sentWith: [{ kind: "INVOICE", id: crypto.randomUUID(), number: "DEMO-INV-1" }, { kind: "REPORT", id: crypto.randomUUID(), number: "DEMO-REP-1" }] }).returning();
    await db.insert(s.inwardReturns).values({ inwardItemId: i.id, deliveryId: d.id, quantity: "2" });
    as("Admin", c.admin);
    const paper = (await getDeliverySheet(d.id))!;
    expect(paper.customer.address).toBe("Plot 9, Demo Estate, Pune 411019, Maharashtra");
    const pdf = new Uint8Array(await renderToBuffer(createElement(DeliveryPdf, { d: paper }) as never));
    const text = JSON.stringify((await readPdf(pdf))).replace(/\s+/g, " ");
    for (const w of ["DELIVERY CHALLAN", "DEMO/DC/9", "DEMO-PO-9", "DEMO-INV-1", "DEMO-REP-1", "DEMO/IN/9"]) expect(text).toContain(w);
    expect(text).not.toMatch(/Shake Lab|Rs|₹/);
  });

  it("the vendor's price starts without the vendor's GST, which is on the PCS for reference only", async () => {
    const lead = await newLead();
    const [r] = await db.insert(purRequests).values({ requestNo: `DEMO-PR-GST${++n}`, deptCode: "ENV", requestedBy: c.hod, requestedByName: "Demo", title: "Demo GST job", status: "APPROVED", leadId: lead }).returning({ id: purRequests.id });
    const a = await saveQuote(db, r.id, null, { ...emptyQuoteInput(), vendorId: vendorA, base: "10000", freight: "300", packing: "200", tax: "1890" }, c.purchase);
    await saveQuote(db, r.id, null, { ...emptyQuoteInput(), vendorId: vendorB, base: "99000" }, c.purchase);
    const p = await savePcs(db, r.id, { ...emptyPcsInput(), chosenQuoteId: a.id }, c.purchase);
    await askPcs(db, r.id, c.purchase, "The lowest price.");
    await approve(p.id);
    // Vendor cost left empty: 10,000 + 300 + 200, not the landed 12,390.
    expect((await approvedPcsOfLead(db, lead))[0].vendorPaise).toBe(1_050_000);
    const q = await createAcdriQuotation(db, sheet(lead, [job(p.id, 1_150_000)]), quoter);
    expect(q.needsAsk).toBe(false); // above the price before GST, though below the landed cost
    expect(await quote(q.id)).toMatchObject({ taxableValue: "11500.00", grandTotal: "13570.00" }); // ACDRI's own 18%
    as("Admin", c.admin);
    expect((await getPcsSheet(p.id))?.quotes.find((x) => x.chosen)).toMatchObject({ beforeGstPaise: 1_050_000, gstPaise: 189_000, landedPaise: 1_239_000 });
    // Only the vendor's GST changes: approved again, but the price for the customer is the same and nobody is told to revise.
    await reopenPcs(db, r.id, "The vendor corrected the GST.", c.purchase);
    await saveQuote(db, r.id, a.id, { ...emptyQuoteInput(), vendorId: vendorA, base: "10000", freight: "300", packing: "200", tax: "525" }, c.purchase);
    await askPcs(db, r.id, c.purchase, "The GST was corrected.");
    await approve(p.id);
    expect((await approvedPcsOfLead(db, lead))[0].vendorPaise).toBe(1_050_000);
    expect((await db.select().from(hrNotifications).where(eq(hrNotifications.kind, "quote_vendor_price"))).filter((x) => x.link === `/quotations/${q.id}`)).toEqual([]);
  });
});
