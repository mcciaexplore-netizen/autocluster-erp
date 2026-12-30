/**
 * "Convert to customer" when a quotation already made the company's customer (Issue #128), against a real database:
 * the form starts from that customer and saves into it, a second one is never made, and a finished customer is linked when the enquiry is won.
 */
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { categoryFromTypes, customerOfCompany, leadCustomerStart } from "@/db/company-customer";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { linkLeadToCustomer } from "@/db/lead-links";
import { createLead, moveLead } from "@/db/lead-writer";
import { ensureCustomerForCompany } from "@/db/quote-acdri-writer";
import * as s from "@/db/schema";
import { customerPrefillFromCompany, mergeDetails } from "@/lib/crm/convert";
import { EMPTY_CUSTOMER_DETAILS } from "@/lib/validation/customer";
import { freshDemoData, testDb } from "./helpers";

const { db, pool } = testDb();
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("@/lib/auth/guard", () => ({ allow: async () => ({ ok: true }) }));
vi.mock("@/lib/activity", () => ({ logActivity: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const GSTIN = "27AABCU9603R1ZM";
const count = async (name: string) => (await db.select().from(s.customers).where(and(eq(s.customers.companyName, name), isNull(s.customers.deletedAt)))).length;
let n = 0;
async function enquiry(name: string) {
  n++;
  const [msme] = await db.select().from(s.crmCustomerTypes).where(eq(s.crmCustomerTypes.name, "MSME"));
  const company = await createCompany(db, { name, city: "Pune", stateCode: "27", gstRegistered: true, gstin: GSTIN, typeIds: [msme.id], tagIds: [] });
  const lead = await createLead(db, { title: `Demo ${name}`, companyId: company.id, companyName: name, contactName: "Asha Demo", phone: `90001${String(n).padStart(5, "0")}`, email: `asha${n}@convert.example` });
  return { company, lead };
}
const details = (companyName: string) => ({ ...EMPTY_CUSTOMER_DETAILS, companyName, category: "MSME" as const, addressLine1: "Plot 1, Demo Estate", city: "Pune", pincode: "411019", stateCode: "27", gstin: GSTIN, pan: "AABCU9603R", pocName: "Asha Demo", pocPhone: "9000100001", pocEmail: "asha@convert.example", isMcciaMember: "no" as const, creditDays: "30" });

describe.skipIf(!!process.env.SKIP_DB_TESTS)("convert to customer uses the company's own customer (database)", () => {
  beforeAll(async () => {
    await freshDemoData(db);
    await ensureCrmModule3Defaults(db);
  }, 120_000);
  afterAll(() => pool.end());

  it("the draft a quotation made is found, filled in and finished; no second customer appears", async () => {
    const { company, lead } = await enquiry("Demo Convert Works");
    const draft = await db.transaction((tx) => ensureCustomerForCompany(tx, company.id));
    const start = await leadCustomerStart(db, lead.id);
    expect(start.customer).toMatchObject({ id: draft, status: "DRAFT" });
    expect(start.typeNames).toEqual(["MSME"]);
    expect(customerPrefillFromCompany(start.company!)).toMatchObject({ gstin: GSTIN, stateCode: "27", pan: "AABCU9603R" });
    const { saveCustomerDetails, saveCustomerLinks } = await import("@/lib/actions/customers");
    // Even a form that does not know the draft (an old tab) saves into it.
    const saved = await saveCustomerDetails(details("Demo Convert Works"), null, lead.id);
    expect(saved).toEqual({ ok: true, data: { id: draft } });
    expect((await saveCustomerLinks(draft, { deptCodes: ["ENV"], serviceIds: [] })).ok).toBe(true);
    await linkLeadToCustomer(db, lead.id, draft);
    expect(await count("Demo Convert Works")).toBe(1);
    expect((await customerOfCompany(db, company.id))).toMatchObject({ id: draft, status: "ACTIVE", addressLine1: "Plot 1, Demo Estate" });
  });

  it("no quotation yet: one customer is made and tied to the company, also when two people save at the same moment", async () => {
    const { company, lead } = await enquiry("Demo Twice Works");
    const { saveCustomerDetails } = await import("@/lib/actions/customers");
    const [a, b] = await Promise.all([saveCustomerDetails(details("Demo Twice Works"), null, lead.id), saveCustomerDetails(details("Demo Twice Works"), null, lead.id)]);
    expect(a.ok && b.ok && a.data.id === b.data.id).toBe(true);
    expect(await count("Demo Twice Works")).toBe(1);
    // A quotation made afterwards hangs on the same customer.
    expect(await db.transaction((tx) => ensureCustomerForCompany(tx, company.id))).toBe(a.ok ? a.data.id : "");
  });

  it("won: a finished customer is linked by itself; a draft is not, so it can still be finished", async () => {
    const [won] = await db.select().from(s.crmStages).where(eq(s.crmStages.type, "WON"));
    const one = await enquiry("Demo Draft Works");
    await db.transaction((tx) => ensureCustomerForCompany(tx, one.company.id));
    expect((await moveLead(db, one.lead.id, won.id, { confirmation: { kind: "PO", note: "PO 1 dated today" } })).customerId).toBeNull();
    const two = await enquiry("Demo Finished Works");
    const id = await db.transaction((tx) => ensureCustomerForCompany(tx, two.company.id));
    await db.update(s.customers).set({ status: "ACTIVE" }).where(eq(s.customers.id, id));
    expect((await moveLead(db, two.lead.id, won.id, { confirmation: { kind: "PO", note: "PO 2 dated today" } })).customerId).toBe(id);
    expect((await db.select().from(s.leads).where(eq(s.leads.id, two.lead.id)))[0].customerId).toBe(id);
  });

  it("a deleted customer is not used again", async () => {
    const { company } = await enquiry("Demo Deleted Works");
    const id = await db.transaction((tx) => ensureCustomerForCompany(tx, company.id));
    await db.update(s.customers).set({ deletedAt: new Date() }).where(eq(s.customers.id, id));
    expect(await customerOfCompany(db, company.id)).toBeNull();
  });

  it("the form keeps what the customer already says and fills only the gaps; both MSME and OEM is left to the person", () => {
    expect(mergeDetails({ city: "Pune", pan: "" }, { city: "Nashik", pan: "AABCU9603R" })).toEqual({ city: "Pune", pan: "AABCU9603R" });
    expect(mergeDetails({ notGstRegistered: true, gstin: "" }, { gstin: GSTIN })).toMatchObject({ gstin: GSTIN, notGstRegistered: false });
    expect(categoryFromTypes(["Dealer", "Tier 2"])).toBe("TIER2");
    expect(categoryFromTypes(["MSME"])).toBe("MSME");
    expect(categoryFromTypes(["MSME", "OEM"])).toBeUndefined();
  });
});
