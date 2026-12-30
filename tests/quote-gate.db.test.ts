/** When an enquiry may be quoted (Issue #131), against a real database, through the function that saves a new quotation. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import { createLead } from "@/db/lead-writer";
import { createAcdriQuotation, ensureQuoteDefaults, reviseAcdriQuotation, type QuoteSheetInput } from "@/db/quote-acdri-writer";
import { quoteBlockOf } from "@/db/quote-gate";
import * as s from "@/db/schema";
import { purEnquiries, purEnquiryVendors } from "@/db/schema-purchase";
import { addDays, todayInIndia } from "@/lib/tickets";
import { freshDemoData, markFeasible, testDb } from "./helpers";
import { person } from "./maintenance-helpers";

const { db, pool } = testDb();
const today = todayInIndia();
let quoter = "";
let company = { id: "", name: "" };
let stageId = "";
let n = 0;
async function enquiry(outsourced = false) {
  const lead = await createLead(db, { title: `Demo gate ${++n}`, companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000100055", email: "asha@gate.example", deptCodes: ["ENV"] });
  await db.update(s.leads).set({ stageId, isOutsourced: outsourced }).where(eq(s.leads.id, lead.id));
  return lead.id;
}
const sheet = (leadId: string | null): QuoteSheetInput => ({
  leadId, companyId: company.id, contactId: null, deptCode: "ENV", subject: "Demo test", quoteDate: today, validUntil: addDays(today, 30), sacCode: "", leadTimeDays: null, kindAttention: "", contactDetails: "", contactEmail: "", refEmailSubject: "", refEmailDate: null,
  lines: [{ testDetails: "Demo test", facility: "Demo rig with no rate", ratePaise: 45_000, hours: 2 }], discountKinds: [], specialDiscountPct: null, paymentTermId: null, terms: "1) Demo terms.", termsOverridden: false,
});
const quote = (leadId: string | null) => createAcdriQuotation(db, sheet(leadId), quoter);
async function vendorSays(leadId: string, ...answers: (string | null)[]) {
  const no = (await db.select().from(purEnquiries).where(eq(purEnquiries.leadId, leadId))).length + 1;
  const [e] = await db.insert(purEnquiries).values({ leadId, no, question: "Can you do it?" }).returning();
  for (const feasible of answers) {
    const [v] = await db.insert(s.vendors).values({ name: `Demo Gate Vendor ${++n}` } as typeof s.vendors.$inferInsert).returning();
    await db.insert(purEnquiryVendors).values({ enquiryId: e.id, vendorId: v.id, feasible, status: feasible ? "REPLIED" : "SENT" });
  }
  return e.id;
}
const switchOff = (...off: string[]) => db.update(s.settings).set({ disabledModules: off }).where(eq(s.settings.id, 1));

describe.skipIf(!!process.env.SKIP_DB_TESTS)("an enquiry is quoted only once it can be done (database)", () => {
  beforeAll(async () => {
    await freshDemoData(db);
    await ensureCrmModule3Defaults(db);
    await applyAcdriStages(db);
    await ensureQuoteDefaults(db);
    await db.update(s.settings).set({ quoteCreatedMoveToStageId: null, quoteNumberPrefix: "TST", quoteCounterScope: "INSTITUTE", quoteCounterReset: "YEAR" }).where(eq(s.settings.id, 1));
    quoter = await person(db, "Demo Gate Quoter");
    const [oem] = await db.select().from(s.crmCustomerTypes).where(eq(s.crmCustomerTypes.name, "OEM"));
    company = await createCompany(db, { name: "Demo Gate Works", city: "Pune", stateCode: "27", gstRegistered: false, typeIds: [oem.id] });
    stageId = (await db.select().from(s.crmStages).where(eq(s.crmStages.key, "quotation")))[0].id;
  }, 240_000);
  afterAll(() => pool.end());

  it("in-house: no form, one not approved, and Not feasible are refused with a link; approved and Feasible is allowed", async () => {
    const id = await enquiry();
    await expect(quote(id)).rejects.toThrow(/no feasibility form yet/);
    const [f] = await db.insert(s.labFeasibility).values({ leadId: id, formDate: today, decision: "Feasible", status: "DRAFT" }).returning();
    const set = (v: Partial<typeof s.labFeasibility.$inferInsert>) => db.update(s.labFeasibility).set(v).where(eq(s.labFeasibility.id, f.id));
    await expect(quote(id)).rejects.toThrow(/not approved yet/);
    await set({ status: "CHECKED" });
    await expect(quote(id)).rejects.toThrow(/not approved yet/);
    expect(await quoteBlockOf(db, { id, isOutsourced: false })).toMatchObject({ link: `/lab/feasibility/${f.id}` });
    await set({ status: "APPROVED", decision: "Not feasible", reason: "Other", reasonNote: "No rig" });
    await expect(quote(id)).rejects.toThrow(/says Not feasible.*with vendor help/);
    expect(await db.select().from(s.quotations).where(eq(s.quotations.leadId, id))).toHaveLength(0);
    await set({ decision: "Feasible" });
    const q = await quote(id);
    expect(q.quoteNo).toBeTruthy();
    // The form is opened for a change later: the quotation that exists is still revised.
    await set({ status: "DRAFT" });
    await db.update(s.quotations).set({ status: "SENT", approvalState: "NONE", approvalRequestId: null }).where(eq(s.quotations.id, q.id));
    await reviseAcdriQuotation(db, q.id, { ...sheet(id), subject: "Demo test, two samples" }, quoter, { kind: "REVISION", reason: "The customer asked for two samples" });
    await expect(quote(id)).rejects.toThrow(/not approved yet/);
  });

  it("Outsource: no vendor enquiry, no answer yet and only No are refused; one Yes or in part is enough", async () => {
    const id = await enquiry(true);
    await markFeasible(db, id); // the in-house form does not count here
    await expect(quote(id)).rejects.toThrow(/a vendor's answer is still needed/);
    await vendorSays(id, null);
    await expect(quote(id)).rejects.toThrow(/a vendor's answer is still needed/);
    await vendorSays(id, "NO", null);
    await expect(quote(id)).rejects.toThrow(/no vendor has said yet/);
    // A Yes on an enquiry that was cancelled does not count.
    const gone = await vendorSays(id, "YES");
    await db.update(purEnquiries).set({ status: "CANCELLED" }).where(eq(purEnquiries.id, gone));
    await expect(quote(id)).rejects.toThrow(/no vendor has said yet/);
    await vendorSays(id, "PARTLY");
    expect((await quote(id)).quoteNo).toBeTruthy();
    const yes = await enquiry(true);
    await vendorSays(yes, "NO", "YES");
    expect((await quote(yes)).quoteNo).toBeTruthy();
  });

  it("without an enquiry nothing is asked; a module that is switched off cannot be asked for an answer", async () => {
    expect((await quote(null)).quoteNo).toBeTruthy();
    const [inHouse, out] = [await enquiry(), await enquiry(true)];
    try {
      await switchOff("lab");
      expect(await quoteBlockOf(db, { id: inHouse, isOutsourced: false })).toBeNull();
      await switchOff("purchase");
      expect(await quoteBlockOf(db, { id: out, isOutsourced: true })).toBeNull();
      expect(await quoteBlockOf(db, { id: inHouse, isOutsourced: false })).not.toBeNull();
    } finally {
      await switchOff();
    }
  });
});
