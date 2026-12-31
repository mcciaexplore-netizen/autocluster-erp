/**
 * The "Next step" line, against a real database: a feasibility form from draft to its three answers, an enquiry, vendor work, a PCS, a
 * quotation waiting for approval and a job card, and what it says when a department has no head or Assistant Manager. Every name is made up.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { decideFlow, flowLineFor, raiseFlow } from "@/db/flow-writer";
import { createLead } from "@/db/lead-writer";
import { ensureCustomerForCompany } from "@/db/quote-acdri-writer";
import { openProject, orderedStepsOf } from "@/db/project-writer";
import { nextOfFeasibility, nextOfJobCard, nextOfLead, nextOfPcs, nextOfQuotation, nextOfReport } from "@/db/next-step";
import { saveDeptPeople } from "@/db/org-writer";
import { askPcs, savePcs, saveQuote } from "@/db/purchase-pcs-writer";
import { saveSeries } from "@/db/purchase-settings-writer";
import * as s from "@/db/schema";
import { purEnquiries, purEnquiryVendors, purRequests, purSettings, purVendorProfiles } from "@/db/schema-purchase";
import { WITH_VENDOR } from "@/lib/lab/feasibility-reason";
import { ownerLevelsOf } from "@/lib/projects/board";
import { nextStepText } from "@/lib/next-step";
import { emptyPcsInput, emptyQuoteInput } from "@/lib/purchase/pcs";
import { testDb } from "./helpers";
import { giveLevel } from "./maintenance-helpers";
import { person, setupPurchase, type PurchaseCast } from "./purchase-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
let c: PurchaseCast;
let company: { id: string; name: string };
let hod = "", asst = "", quoter = "", dept = "", n = 0;
const vendors: string[] = [];

const newLead = async (stage = "feasibility") => {
  const l = await createLead(db, { title: `Demo job ${++n}`, companyId: company.id, companyName: company.name, contactName: "Demo Contact", phone: "9000100001", email: "demo@next-step.example", deptCodes: ["ENV"] });
  const [st] = await db.select().from(s.crmStages).where(eq(s.crmStages.key, stage));
  await db.update(s.leads).set({ stageId: st.id }).where(eq(s.leads.id, l.id));
  return l.id;
};
const form = async (leadId: string, v: Partial<typeof s.labFeasibility.$inferInsert> = {}) =>
  (await db.insert(s.labFeasibility).values({ leadId, deptCode: "ENV", formDate: "2035-01-01", decision: "Feasible", status: "DRAFT", ...v } as typeof s.labFeasibility.$inferInsert).returning())[0].id;
const setForm = (id: string, v: Partial<typeof s.labFeasibility.$inferInsert>) => db.update(s.labFeasibility).set(v).where(eq(s.labFeasibility.id, id));
const text = async (p: Promise<Parameters<typeof nextStepText>[0] | null>) => { const x = await p; return x ? nextStepText(x) : null; };

describe.skipIf(skip)("The Next step line (database)", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    await db.update(s.settings).set({ crmM3DefaultsAt: null, disabledModules: [] }).where(eq(s.settings.id, 1));
    await ensureCrmModule3Defaults(db);
    await applyAcdriStages(db);
    hod = await person(db, "Demo Next Head");
    asst = await person(db, "Demo Next Assistant");
    quoter = await person(db, "Demo Next Quoter");
    await giveLevel(db, quoter, 2);
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [asst] });
    dept = (await db.select().from(s.departments).where(eq(s.departments.code, "ENV")))[0].name;
    company = await createCompany(db, { name: "Demo Next Works", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", stateCode: "27" });
    await saveSeries(db, "PCS", { pattern: "{prefix}/{fy}/{seq4}", prefix: "PCS", scope: "INSTITUTE", reset: "YEAR" } as never, c.admin);
    await db.insert(purSettings).values({ id: 1, minSuppliers: 2 }).onConflictDoUpdate({ target: purSettings.id, set: { minSuppliers: 2 } });
    for (const name of ["Demo Next Vendor A", "Demo Next Vendor B"]) {
      const [v] = await db.insert(s.vendors).values({ name }).returning({ id: s.vendors.id });
      await db.insert(purVendorProfiles).values({ vendorId: v.id, status: "APPROVED" });
      vendors.push(v.id);
    }
  }, 240_000);
  afterAll(() => pool.end());

  it("a new enquiry: Customer Support, then the HOD's feasibility form", async () => {
    expect(await text(nextOfLead(db, await newLead("enquiry_generation")))).toMatch(/contacts the customer and moves the enquiry to Contacted/);
    expect(await text(nextOfLead(db, await newLead("contacted")))).toBe(`HOD of ${dept} fills in the feasibility form (Demo Next Head)`);
  });

  it("a feasibility form: decision, check, approval, then the answer; the enquiry page says the same", async () => {
    const lead = await newLead();
    const f = await form(lead, { decision: "" });
    expect(await text(nextOfFeasibility(db, f))).toBe(`HOD of ${dept} fills in this form and chooses the feasibility decision (Demo Next Head)`);
    await setForm(f, { status: "CHECKED" });
    expect(await text(nextOfFeasibility(db, f))).toMatch(/chooses the feasibility decision, because this form can't be approved without one \(Demo Next Head\)/);
    await setForm(f, { status: "DRAFT" });
    await setForm(f, { decision: "Feasible" });
    expect(await text(nextOfFeasibility(db, f))).toBe(`Assistant Manager of ${dept} checks this form (Demo Next Assistant)`);
    expect(await nextOfLead(db, lead)).toMatchObject({ text: `Assistant Manager of ${dept} checks this form (Demo Next Assistant)`, link: { href: `/lab/feasibility/${f}` } });
    await setForm(f, { status: "CHECKED" });
    expect(await text(nextOfFeasibility(db, f))).toBe(`HOD of ${dept} approves this form (Demo Next Head)`);
    await setForm(f, { status: "APPROVED" });
    for (const x of [await text(nextOfFeasibility(db, f)), await text(nextOfLead(db, lead))]) expect(x).toMatch(/^Quotation team makes the quotation \(.*Demo Next Quoter/);
    await setForm(f, { decision: "Not feasible" });
    expect(await text(nextOfFeasibility(db, f))).toMatch(/Lost \(Not feasible\)/);
  });

  it("nobody set: says so with the place to set them, and names the HOD who can check instead", async () => {
    const f = await form(await newLead());
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [] });
    const noAsst = await nextOfFeasibility(db, f);
    await saveDeptPeople(db, "ENV", { head: null, assistants: [] });
    await setForm(f, { status: "CHECKED" });
    const noHead = await nextOfFeasibility(db, f);
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [asst] });
    expect(noAsst?.missing).toEqual({ text: `${dept} has no Assistant Manager yet, so the HOD (Demo Next Head) can check it. Set one`, href: "/settings/organisation", where: "Settings > Organisation" });
    expect(noHead).toMatchObject({ text: `HOD of ${dept} approves this form`, missing: { text: `${dept} has no head yet. Set one`, href: "/settings/organisation" } });
    await setForm(f, { status: "DRAFT", preparedBy: asst });
    expect(await text(nextOfFeasibility(db, f))).toMatch(/The only Assistant Manager of .* prepared this/);
  });

  it("with vendor help: Purchase asks, records the answers, makes the PCS, it is approved, then the quotation", async () => {
    const lead = await newLead();
    const f = await form(lead, { decision: WITH_VENDOR, status: "APPROVED" });
    await db.update(s.leads).set({ isOutsourced: true }).where(eq(s.leads.id, lead));
    expect(await text(nextOfFeasibility(db, f))).toMatch(/^Purchase asks the vendors/);
    const [e] = await db.insert(purEnquiries).values({ leadId: lead, no: 1, question: "Can you do this demo test?", createdBy: c.purchase }).returning();
    const [v] = await db.insert(purEnquiryVendors).values({ enquiryId: e.id, vendorId: vendors[0], vendorName: "Demo Next Vendor A", status: "SENT" } as typeof purEnquiryVendors.$inferInsert).returning();
    expect(await text(nextOfLead(db, lead))).toMatch(/^Purchase records the vendors' answers/);
    const answer = (feasible: string) => db.update(purEnquiryVendors).set({ status: "REPLIED", feasible }).where(eq(purEnquiryVendors.id, v.id));
    await answer("NO");
    expect(await text(nextOfLead(db, lead))).toMatch(/every vendor said no: mark the enquiry Lost/);
    await answer("YES");
    expect(await text(nextOfLead(db, lead))).toMatch(/^Purchase compares the vendors' prices/);

    const [r] = await db.insert(purRequests).values({ requestNo: `DEMO-PR-N${n}`, deptCode: "ENV", requestedBy: hod, requestedByName: "Demo", title: "Demo vibration test", status: "APPROVED", leadId: lead }).returning({ id: purRequests.id });
    const q = await saveQuote(db, r.id, null, { ...emptyQuoteInput(), vendorId: vendors[0], base: "10000" }, c.purchase);
    await saveQuote(db, r.id, null, { ...emptyQuoteInput(), vendorId: vendors[1], base: "20000" }, c.purchase);
    const pcs = await savePcs(db, r.id, { ...emptyPcsInput(), chosenQuoteId: q.id }, c.purchase);
    expect(await text(nextOfPcs(db, r.id))).toMatch(/^Purchase finishes the PCS/);
    await askPcs(db, r.id, c.purchase, "The lowest price.");
    const flow = async () => (await db.select().from(s.flowRequests).where(and(eq(s.flowRequests.subjectId, pcs.id), eq(s.flowRequests.status, "WAITING"))))[0];
    const first = await text(nextOfPcs(db, r.id));
    expect(first).toMatch(/gives the first approval \(.*Demo Next Head/);
    expect(await text(nextOfLead(db, lead))).toMatch(/first approval .* of the price comparison \(PCS\)$/);
    expect(first).not.toMatch(/10000|10,000/); // never a price
    expect((await flowLineFor(db, (await flow()).id, hod))?.waitingFor).toMatch(new RegExp(`^First approval: .*HOD of ${dept}.*Demo Next Head`));
    await decideFlow(db, (await flow()).id, hod, "APPROVE", "The price looks right.");
    expect(await text(nextOfPcs(db, r.id))).toMatch(/gives the final approval/);
    await decideFlow(db, (await flow()).id, c.agm, "APPROVE", "Go ahead with this vendor.");
    expect(await text(nextOfPcs(db, r.id))).toMatch(/^Quotation team makes the quotation/);
    expect(await text(nextOfLead(db, lead))).toMatch(/^Quotation team makes the quotation with the approved vendor price/);
  });

  it("a quotation: sending, the approval it waits for, the customer, the PO; a Lost enquiry has nothing more", async () => {
    const lead = await newLead("quotation");
    const [q] = await db.insert(s.quotations).values({ quoteNo: `DEMO-Q-${n}`, leadId: lead, companyId: company.id, deptCode: "ENV", status: "DRAFT", subject: "Demo", quoteDate: "2035-01-01", validUntil: "2035-02-01", customerId: await db.transaction((tx) => ensureCustomerForCompany(tx, company.id)), customerSnapshot: {}, subtotal: "100", taxableValue: "100", grandTotal: "118", discountTotal: "0", fy: "2034-35", seq: 1, priceType: "STANDARD", terms: "Demo terms" } as unknown as typeof s.quotations.$inferInsert).returning();
    const set = (v: Partial<typeof s.quotations.$inferInsert>) => db.update(s.quotations).set(v).where(eq(s.quotations.id, q.id));
    expect(await text(nextOfQuotation(db, q.id))).toMatch(/^Quotation team sends the quotation/);
    const { id } = await raiseFlow(db, { ruleKey: "quote_special_rate", requestedBy: hod, checkRequester: false, summary: "Demo", deptCode: "ENV", reason: "A demo discount", subjectKind: "demo", subjectId: q.id, subjectLabel: "Demo quotation" });
    await set({ approvalState: "WAITING", approvalRequestId: id });
    expect(await text(nextOfQuotation(db, q.id))).toMatch(/gives the (first|final) approval/);
    expect(await nextOfLead(db, lead)).toMatchObject({ link: { href: `/quotations/${q.id}` } });
    await set({ approvalState: "NONE", approvalRequestId: null, status: "SENT" });
    expect(await text(nextOfQuotation(db, q.id))).toMatch(/^The customer answers/);
    await set({ status: "ACCEPTED" });
    expect(await text(nextOfQuotation(db, q.id))).toMatch(/records the customer's PO/);
    const [lost] = await db.select().from(s.crmStages).where(eq(s.crmStages.type, "LOST"));
    await db.update(s.leads).set({ stageId: lost.id }).where(eq(s.leads.id, lead));
    expect(await text(nextOfLead(db, lead))).toBe("Nothing more. The enquiry is Lost");
  });

  it("a project step of the HOD names the project's own HOD, not every HOD", async () => {
    const lead = await newLead("quotation");
    await db.update(s.leads).set({ confirmedAt: new Date(), confirmationKind: "PO", confirmationNote: "Demo PO" }).where(eq(s.leads.id, lead));
    const { id } = await openProject(db, lead, c.admin);
    const [project] = await db.select().from(s.projects).where(eq(s.projects.id, id));
    const steps = await orderedStepsOf(db, project);
    const i = steps.findIndex((x) => ownerLevelsOf(x).join() === "4" && !x.ownerUserId);
    expect(i).toBeGreaterThan(-1);
    for (const x of steps.slice(0, i)) await db.insert(s.projectSteps).values({ projectId: id, stageId: x.stageId, status: "DONE" }).onConflictDoUpdate({ target: [s.projectSteps.projectId, s.projectSteps.stageId], set: { status: "DONE" } });
    const other = await person(db, "Demo Other Head");
    await giveLevel(db, other, 4);
    expect(await nextOfLead(db, lead)).toMatchObject({ text: `HOD of ${dept} does the project step “${steps[i].name}” (Demo Next Head)`, link: { href: `/projects/${id}` } });
  });

  it("a record that isn't there has no line", async () => {
    const none = "00000000-0000-4000-8000-0000000000ee";
    expect([await nextOfLead(db, none), await nextOfJobCard(db, none), await nextOfReport(db, none), await nextOfPcs(db, none)]).toEqual([null, null, null, null]);
  });
});
