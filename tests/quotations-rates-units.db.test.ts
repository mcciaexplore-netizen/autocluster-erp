/**
 * Issues #113 (two rates per facility, picked by the customer's type), #114 (each line's own unit) and #111 (the units added to the Rate Card),
 * on ACDRI's quotation, against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_rates npx vitest run --project db tests/quotations-rates-units.db.test.ts
 * Every name, rate and company here is made up.
 */
import { and, desc, eq, sql, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { createLead } from "@/db/lead-writer";
import { ensureFoundation, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import { askQuotationApproval, contentOfQuotation, createAcdriQuotation, ensureQuoteDefaults, reviseAcdriQuotation, updateAcdriQuotation, type QuoteSheetInput } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { setActivityHook, type WriterActivity } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { buildSheet } from "@/lib/quotes/sheet";
import { QUOTE_UNIT_CODES, QUOTE_UNITS } from "@/lib/quotes/units";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { clearWipeLeftovers, testDb, markFeasible } from "./helpers";
import { giveLevel, giveRole, person, userFor } from "./maintenance-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

const today = todayInIndia();
let quoter = "";
let hod = "";
let admin = "";
const co = {} as Record<"msme" | "oem" | "tier1" | "mcciaOnly" | "none" | "both" | "msmeMccia", { id: string; name: string }>;
const fac = {} as Record<string, string>;

const typeId = async (name: string) => (await db.select().from(s.crmCustomerTypes).where(eq(s.crmCustomerTypes.name, name)))[0].id;
const setSettings = (v: Partial<typeof s.settings.$inferInsert>) => db.update(s.settings).set(v).where(eq(s.settings.id, 1));
async function leadFor(c: { id: string; name: string }) {
  const lead = await createLead(db, { title: `Test of ${c.name}`, companyId: c.id, companyName: c.name, contactName: "Demo Contact", phone: "9000100001", email: "demo@quote-rates.example", deptCodes: ["ENV"] });
  await markFeasible(db, lead.id);
  const [stage] = await db.select().from(s.crmStages).where(eq(s.crmStages.key, "quotation"));
  await db.update(s.leads).set({ stageId: stage.id }).where(eq(s.leads.id, lead.id));
  return lead;
}
const sheetFor = (leadId: string, c: { id: string }, lines: QuoteSheetInput["lines"], over: Partial<QuoteSheetInput> = {}): QuoteSheetInput => ({
  leadId,
  companyId: c.id,
  contactId: null,
  deptCode: "ENV",
  subject: "Demo test",
  quoteDate: today,
  validUntil: addDays(today, 30),
  sacCode: "",
  leadTimeDays: null,
  kindAttention: "",
  contactDetails: "",
  contactEmail: "",
  refEmailSubject: "",
  refEmailDate: null,
  lines,
  discountKinds: [],
  specialDiscountPct: null,
  paymentTermId: null,
  terms: "1) Test terms.",
  termsOverridden: false,
  ...over,
});
const line = (facility: string, ratePaise: number, hours = 2, extra: Partial<QuoteSheetInput["lines"][number]> = {}) => ({ testDetails: `Demo test on ${facility}`, facility, ratePaise, hours, ...extra });
const make = async (c: { id: string; name: string }, lines: QuoteSheetInput["lines"], over: Partial<QuoteSheetInput> = {}) => {
  const lead = await leadFor(c);
  return createAcdriQuotation(db, sheetFor(lead.id, c, lines, over), quoter);
};
const row = async (id: string) => (await db.select().from(s.quotations).where(eq(s.quotations.id, id)))[0];
const items = async (id: string) => db.select().from(s.quotationItems).where(eq(s.quotationItems.quotationId, id)).orderBy(s.quotationItems.sortOrder);
const sheetOf = async (id: string) => {
  const q = await row(id);
  return buildSheet({ content: await contentOfQuotation(db, id), quoteNo: q.quoteNo, revLabel: q.revLabel, org: { name: "Demo Institute", lines: [], logo: null } as never, signs: [], discountLabels: {} });
};

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Quotations: two rates per facility, units per line (Issues #113, #114, #111)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
      await loadDemoData(tx, { quiet: true, crm: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await db.update(s.settings).set({ crmM3DefaultsAt: null }).where(eq(s.settings.id, 1));
    await ensureCrmModule3Defaults(db);
    await applyAcdriStages(db);
    await ensureQuoteDefaults(db);
    await setSettings({ quoteCreatedMoveToStageId: null, quoteNumberPrefix: "TST", quoteTaxRate: null, gstPct: "18", homeStateCode: "27", quoteMaxDiscountPct: null, quoteCounterScope: "INSTITUTE", quoteCounterReset: "YEAR" });
    quoter = await person(db, "Quotation Tester");
    hod = await person(db, "Head Tester");
    admin = await person(db, "Admin Tester");
    await giveLevel(db, quoter, 2);
    await giveLevel(db, hod, 4);
    await giveRole(db, admin, "Admin");
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [] });
    await saveLeaders(db, { AGM: [], MD: [] });
    // The CRM's list of customer types is editable; "Tier 1" is added here as ACDRI may have it.
    await db.insert(s.crmCustomerTypes).values({ name: "Tier 1" }).onConflictDoNothing();
    const base = { addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", stateCode: "27" };
    const make1 = (name: string, types: string[]) => (async () => createCompany(db, { name, ...base, typeIds: await Promise.all(types.map(typeId)) }))();
    co.msme = await make1("Demo Msme Works", ["MSME"]);
    co.oem = await make1("Demo Oem Works", ["OEM"]);
    co.tier1 = await make1("Demo Tier One Works", ["Tier 1"]);
    co.mcciaOnly = await make1("Demo Member Only Works", ["MCCIA member"]);
    co.none = await make1("Demo No Type Works", []);
    co.both = await make1("Demo Both Types Works", ["MSME", "OEM"]);
    co.msmeMccia = await make1("Demo Msme Member Works", ["MSME", "MCCIA member"]);
    // Facilities with made-up rates: MSME rate, OEM rate, unit.
    const f = async (name: string, msme: string | null, oem: string | null, unit: string | null) => {
      const [r] = await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name, rateMsme: msme, ratePerHour: oem, unitCode: unit }).returning({ id: s.quoteFacilities.id });
      fac[name] = r.id;
    };
    await f("Demo hour chamber", "111.00", "147.00", null); // no unit set: per hour
    await f("Demo cc resin", "3.00", "5.50", "PER_CC");
    await f("Demo sample bench", "120.00", "160.00", "PER_SAMPLE");
    await f("Demo day rig", "5000.00", "5000.00", "PER_DAY");
    await f("Demo kg casting", "250.00", "300.00", "PER_KG");
    await f("Demo month scanner", "4000.00", "4000.00", "PER_MONTH");
    await f("Demo full chamber", "29.00", "29.00", "FULL_CHAMBER");
    await f("Demo actuator", "200.00", "250.00", "PER_HOUR_SAMPLES");
    await f("Demo three-sample oven", "70.00", "90.00", "PER_HOUR_3_SAMPLES");
    await f("Demo rate-less bench", null, null, null); // no list rate at all
    await f("Demo only-oem bench", null, "88.00", null); // an OEM rate but no MSME rate yet
    await f("Demo only-msme bench", "77.00", null, null); // an MSME rate but no OEM rate yet
  }, 300_000);

  describe("#113: the list rate follows the customer's type", () => {
    it("an MSME company gets the MSME rate as the authorised rate, a Tier 1 company and an OEM company the OEM rate; the sheet says which", async () => {
      const m = await make(co.msme, [line("Demo hour chamber", 11_100)]);
      const content = await contentOfQuotation(db, m.id);
      expect(content.lines[0]).toMatchObject({ authorisedRatePaise: 11_100, rateSource: "LIST" });
      expect(content.rateKind).toBe("MSME");
      expect((await row(m.id)).rateKind).toBe("MSME");
      expect((await sheetOf(m.id)).rateNote).toBe("Facility list rates used: MSME rate.");
      for (const c of [co.tier1, co.oem]) {
        const q = await make(c, [line("Demo hour chamber", 14_700)]);
        expect((await contentOfQuotation(db, q.id)).lines[0], c.name).toMatchObject({ authorisedRatePaise: 14_700, rateSource: "LIST" });
        expect((await row(q.id)).rateKind, c.name).toBe("OEM");
        expect((await sheetOf(q.id)).rateNote, c.name).toBe("Facility list rates used: OEM rate.");
      }
      // A company with MSME and MCCIA member is an MSME customer: the member box is a discount tick, not a price type.
      const mm = await make(co.msmeMccia, [line("Demo hour chamber", 11_100)]);
      expect((await row(mm.id)).rateKind).toBe("MSME");
    });

    it("the enquiry's deciding types come first; types that only look like MSME or OEM, and other types, never block or decide (Issue #113 retest)", async () => {
      const { rateKindForQuotation } = await import("@/db/quote-rate-kind");
      const typeOf = async (name: string) => {
        await db.insert(s.crmCustomerTypes).values({ name }).onConflictDoNothing();
        return typeId(name);
      };
      const setEnquiryTypes = async (leadId: string, names: string[]) => {
        await db.delete(s.leadCustomerTypes).where(eq(s.leadCustomerTypes.leadId, leadId));
        if (names.length) await db.insert(s.leadCustomerTypes).values(await Promise.all(names.map(async (n) => ({ leadId, typeId: await typeOf(n) }))));
      };
      // An enquiry that carries only "MCCIA member" used to hide the company's MSME and block the quotation: now the company's MSME decides.
      const lead = await leadFor(co.msme);
      await setEnquiryTypes(lead.id, ["MCCIA member"]);
      expect(await rateKindForQuotation(db, co.msme.id, lead.id, co.msme.name)).toMatchObject({ kind: "MSME", problem: "" });
      const q = await createAcdriQuotation(db, sheetFor(lead.id, co.msme, [line("Demo hour chamber", 11_100)]), quoter);
      expect((await contentOfQuotation(db, q.id)).lines[0]).toMatchObject({ authorisedRatePaise: 11_100, rateSource: "LIST" });
      expect((await row(q.id)).rateKind).toBe("MSME");
      // The enquiry's own OEM comes first, against the company's MSME.
      await setEnquiryTypes(lead.id, ["OEM", "MNC"]);
      expect(await rateKindForQuotation(db, co.msme.id, lead.id, co.msme.name)).toMatchObject({ kind: "OEM", problem: "" });
      // MSME and OEM both on the enquiry: refused, nothing guessed. Both on the company, enquiry silent: refused too.
      await setEnquiryTypes(lead.id, ["MSME", "OEM"]);
      expect((await rateKindForQuotation(db, co.msme.id, lead.id, co.msme.name)).problem).toContain("both an MSME and an OEM / Tier customer");
      await setEnquiryTypes(lead.id, ["Startup"]);
      expect((await rateKindForQuotation(db, co.both.id, lead.id, co.both.name)).problem).toContain("both an MSME and an OEM / Tier customer");
      // Look-alike names are other types: a company that only has them gets no rate kind; next to a real one they change nothing.
      const base = { addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", stateCode: "27" };
      const lookalike = await createCompany(db, { name: "Demo Lookalike Works", ...base, typeIds: await Promise.all(["Non-OEM", "Supplier to OEM", "Non-MSME"].map(typeOf)) });
      expect(await rateKindForQuotation(db, lookalike.id, null, lookalike.name)).toMatchObject({ kind: null });
      const withReal = await createCompany(db, { name: "Demo Lookalike Msme Works", ...base, typeIds: await Promise.all(["MSME", "Non-OEM"].map(typeOf)) });
      expect(await rateKindForQuotation(db, withReal.id, null, withReal.name)).toMatchObject({ kind: "MSME", problem: "" });
    });

    it("the sheet's note follows what each line used: a typed-over line is not an MSME rate, and each line keeps its kind (Issue #113 retest)", async () => {
      // line 1 at the MSME list rate; line 2 the OEM rate typed over it (a deviation, as before): only line 1 is a list-rate line
      const q = await make(co.msme, [line("Demo hour chamber", 11_100), line("Demo hour chamber", 14_700)]);
      const c = await contentOfQuotation(db, q.id);
      expect(c.lines.map((l) => [l.rateSource, l.rateKind])).toEqual([["LIST", "MSME"], ["TYPED", null]]);
      expect((await items(q.id)).map((i) => i.rateKind)).toEqual(["MSME", null]);
      expect((await sheetOf(q.id)).rateNote).toBe("Facility list rates used: MSME rate on line 1. The other line has a special, customer or typed rate.");
      // every line typed over: no list rate is claimed at all, and the quotation's own kind is empty
      const t = await make(co.msme, [line("Demo hour chamber", 14_700)]);
      expect((await sheetOf(t.id)).rateNote).toBe("");
      expect((await row(t.id)).rateKind).toBeNull();
    });

    it("saving a draft again after the company's type has changed keeps what the lines carry; a line changed on purpose takes the type of now", async () => {
      const company = await createCompany(db, { name: "Demo Retyped Works", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", stateCode: "27", typeIds: [await typeId("MSME")] });
      const lead = await leadFor(company);
      const q = await createAcdriQuotation(db, sheetFor(lead.id, company, [line("Demo hour chamber", 11_100), line("Demo sample bench", 12_000, 3)]), quoter);
      expect((await row(q.id)).rateKind).toBe("MSME");
      // The company becomes an OEM: its MSME type goes, OEM comes.
      await db.delete(s.crmCompanyTypes).where(eq(s.crmCompanyTypes.companyId, company.id));
      await db.insert(s.crmCompanyTypes).values({ companyId: company.id, typeId: await typeId("OEM") });
      const { updateAcdriQuotation } = await import("@/db/quote-acdri-writer");
      // saved again as it is: both lines still carry the MSME rate (not typed over, no approval asked, the sheet still says MSME)
      await updateAcdriQuotation(db, q.id, sheetFor(lead.id, company, [line("Demo hour chamber", 11_100), line("Demo sample bench", 12_000, 3)]), quoter, "Checking the sheet again after the company's type changed");
      const same = await contentOfQuotation(db, q.id);
      expect(same.lines.map((l) => [l.rateSource, l.rateKind])).toEqual([["LIST", "MSME"], ["LIST", "MSME"]]);
      expect((await row(q.id)).approvalState).toBe("NONE");
      expect((await sheetOf(q.id)).rateNote).toBe("Facility list rates used: MSME rate.");
      // a new line added now takes the company's type of now (OEM): the quotation says it is a mix, line by line
      await updateAcdriQuotation(db, q.id, sheetFor(lead.id, company, [line("Demo hour chamber", 11_100), line("Demo sample bench", 12_000, 3), line("Demo day rig", 500_000, 1)]), quoter, "Added a line");
      expect((await contentOfQuotation(db, q.id)).lines.map((l) => [l.rateSource, l.rateKind])).toEqual([["LIST", "MSME"], ["LIST", "MSME"], ["LIST", "OEM"]]);
      expect((await row(q.id)).rateKind).toBeNull();
      expect((await sheetOf(q.id)).rateNote).toBe("Facility list rates used: a mix of the two (MSME rate on lines 1 and 2, OEM rate on line 3).");
      // a line whose rate was changed is no longer the MSME list rate: it is read against the type of now (OEM), so the old MSME rate is a deviation
      await updateAcdriQuotation(db, q.id, sheetFor(lead.id, company, [line("Demo hour chamber", 11_000), line("Demo sample bench", 12_000, 3), line("Demo day rig", 500_000, 1)]), quoter, "Changed a rate");
      expect((await contentOfQuotation(db, q.id)).lines.map((l) => [l.rateSource, l.rateKind])).toEqual([["TYPED", null], ["LIST", "MSME"], ["LIST", "OEM"]]);
    });

    it("a draft saved again keeps its lines even when the company's type is no longer clear", async () => {
      const company = await createCompany(db, { name: "Demo Unclear Works", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", stateCode: "27", typeIds: [await typeId("MSME")] });
      const lead = await leadFor(company);
      const q = await createAcdriQuotation(db, sheetFor(lead.id, company, [line("Demo hour chamber", 11_100)]), quoter);
      await db.delete(s.crmCompanyTypes).where(eq(s.crmCompanyTypes.companyId, company.id)); // no type any more
      const { updateAcdriQuotation } = await import("@/db/quote-acdri-writer");
      await updateAcdriQuotation(db, q.id, sheetFor(lead.id, company, [line("Demo hour chamber", 11_100)]), quoter, "Saved again, no change to the rates");
      expect((await contentOfQuotation(db, q.id)).lines[0]).toMatchObject({ rateSource: "LIST", rateKind: "MSME" });
      // a NEW line on the same facility still needs the type to be clear
      await expect(updateAcdriQuotation(db, q.id, sheetFor(lead.id, company, [line("Demo hour chamber", 11_100), line("Demo cc resin", 300, 5)]), quoter, "Added a line")).rejects.toThrow(/has no customer type/);
    });

    it("a quotation saved before lines carried their own kind (only the quotation's kind) is read as before, and carries on when saved again", async () => {
      const q = await make(co.msme, [line("Demo hour chamber", 11_100), line("Demo sample bench", 12_000, 3)]);
      // as saved before this column: no kind on the lines, the quotation's own kind says MSME
      await db.update(s.quotationItems).set({ rateKind: null }).where(eq(s.quotationItems.quotationId, q.id));
      expect((await sheetOf(q.id)).rateNote).toBe("Facility list rates used: MSME rate.");
      const { updateAcdriQuotation } = await import("@/db/quote-acdri-writer");
      const lead = await leadFor(co.msme);
      await updateAcdriQuotation(db, q.id, sheetFor(lead.id, co.msme, [line("Demo hour chamber", 11_100), line("Demo sample bench", 12_000, 3)]), quoter, "Saved again");
      expect((await contentOfQuotation(db, q.id)).lines.map((l) => l.rateKind)).toEqual(["MSME", "MSME"]);
    });

    it("a company TAGGED Tier 1, Tier 2 or OEM (a tag, as in ACDRI's CRM, not a type) gets the OEM rate; the quotation and the sheet say so (Issue #113 retest)", async () => {
      const base = { addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", stateCode: "27" };
      const tagId = async (name: string) => (await db.select().from(s.crmCustomerTags).where(eq(s.crmCustomerTags.name, name)))[0].id;
      for (const [name, types, tag] of [["Demo Tagged Tier One", ["MCCIA member"], "Tier 1"], ["Demo Tagged Tier Two", [], "Tier 2"], ["Demo Tagged Oem", ["MCCIA member"], "OEM"]] as const) {
        const c = await createCompany(db, { name, ...base, typeIds: await Promise.all(types.map(typeId)) });
        await db.insert(s.crmCompanyTags).values({ companyId: c.id, tagId: await tagId(tag) });
        const q = await make(c, [line("Demo hour chamber", 14_700)]);
        expect((await contentOfQuotation(db, q.id)).lines[0], name).toMatchObject({ authorisedRatePaise: 14_700, rateSource: "LIST" });
        expect((await row(q.id)).rateKind, name).toBe("OEM");
        expect((await sheetOf(q.id)).rateNote, name).toBe("Facility list rates used: OEM rate.");
        // The form's data says so too, and names the tag it read.
        const { rateKindForQuotation } = await import("@/db/quote-rate-kind");
        expect(await rateKindForQuotation(db, c.id, null, name), name).toMatchObject({ kind: "OEM", tags: [tag] });
      }
    });

    it("a company tagged only Tier 3, or an MSME that is also tagged Tier 1, is not guessed: a plain sentence says so and nothing is saved", async () => {
      const base = { addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", stateCode: "27" };
      const tagId = async (name: string) => (await db.select().from(s.crmCustomerTags).where(eq(s.crmCustomerTags.name, name)))[0].id;
      const tier3 = await createCompany(db, { name: "Demo Tagged Tier Three", ...base, typeIds: [await typeId("MCCIA member")] });
      await db.insert(s.crmCompanyTags).values({ companyId: tier3.id, tagId: await tagId("Tier 3") });
      const both = await createCompany(db, { name: "Demo Msme And Tier One", ...base, typeIds: [await typeId("MSME")] });
      await db.insert(s.crmCompanyTags).values({ companyId: both.id, tagId: await tagId("Tier 1") });
      const before = (await db.select().from(s.quotations)).length;
      await expect(make(tier3, [line("Demo hour chamber", 14_700)])).rejects.toThrow(/customer type of Demo Tagged Tier Three \(MCCIA member\) does not say MSME, OEM, Tier 1 or Tier 2/);
      await expect(make(both, [line("Demo hour chamber", 14_700)])).rejects.toThrow(/Demo Msme And Tier One is both an MSME and an OEM \/ Tier customer/);
      expect((await db.select().from(s.quotations)).length).toBe(before);
    });

    it("typing the other kind's rate is a deviation (it needs approval as before), not a silent change", async () => {
      const q = await make(co.msme, [line("Demo hour chamber", 14_700)]); // the OEM rate for an MSME customer
      expect((await contentOfQuotation(db, q.id)).lines[0]).toMatchObject({ authorisedRatePaise: 11_100, rateSource: "TYPED" });
      expect((await row(q.id)).approvalState).not.toBe("NONE");
    });

    it("an approved special rate and the customer's own rate card still come first, whatever the type", async () => {
      await db.insert(s.quoteRates).values({ companyId: co.msme.id, kind: "SPECIAL", deptCode: "ENV", facility: "Demo cc resin", ratePerHour: "2.00", validFrom: addDays(today, -1), validTo: null, status: "ACTIVE" });
      await db.insert(s.quoteRates).values({ companyId: co.oem.id, kind: "CARD", deptCode: "ENV", facility: "Demo cc resin", ratePerHour: "4.00", validFrom: addDays(today, -1), validTo: null, status: "ACTIVE" });
      const a = await make(co.msme, [line("Demo cc resin", 200, 50)]);
      expect((await contentOfQuotation(db, a.id)).lines[0]).toMatchObject({ authorisedRatePaise: 200, rateSource: "SPECIAL" });
      const b = await make(co.oem, [line("Demo cc resin", 400, 50)]);
      expect((await contentOfQuotation(db, b.id)).lines[0]).toMatchObject({ authorisedRatePaise: 400, rateSource: "CARD" });
      // Only special and card rates were used, so no list rate is claimed on the sheet.
      expect((await row(a.id)).rateKind).toBeNull();
      expect((await sheetOf(a.id)).rateNote).toBe("");
      // A line with a special rate saves even for a customer whose type is not known: that rate settles it.
      await db.insert(s.quoteRates).values({ companyId: co.none.id, kind: "SPECIAL", deptCode: "ENV", facility: "Demo sample bench", ratePerHour: "99.00", validFrom: addDays(today, -1), validTo: null, status: "ACTIVE" });
      await expect(make(co.none, [line("Demo sample bench", 9_900, 3)])).resolves.toBeTruthy();
    });

    it("the enquiry's own customer type is used before the company's", async () => {
      const lead = await leadFor(co.msme);
      await db.insert(s.leadCustomerTypes).values({ leadId: lead.id, typeId: await typeId("OEM") });
      const q = await createAcdriQuotation(db, sheetFor(lead.id, co.msme, [line("Demo hour chamber", 14_700)]), quoter);
      expect((await contentOfQuotation(db, q.id)).lines[0]).toMatchObject({ authorisedRatePaise: 14_700, rateSource: "LIST" });
      expect((await row(q.id)).rateKind).toBe("OEM");
    });

    it("a customer with no type, only a member type, or both MSME and OEM is not guessed: a plain sentence says what to set, and nothing is saved", async () => {
      const before = (await db.select().from(s.quotations)).length;
      await expect(make(co.none, [line("Demo hour chamber", 14_700)])).rejects.toThrow(/Demo No Type Works has no customer type, so the list rate \(MSME or OEM\) cannot be chosen\. Please set the customer type on the company page/);
      await expect(make(co.mcciaOnly, [line("Demo hour chamber", 14_700)])).rejects.toThrow(/customer type of Demo Member Only Works \(MCCIA member\) does not say MSME, OEM, Tier 1 or Tier 2/);
      await expect(make(co.both, [line("Demo hour chamber", 14_700)])).rejects.toThrow(/Demo Both Types Works is both an MSME and an OEM \/ Tier customer/);
      expect((await db.select().from(s.quotations)).length).toBe(before);
    });

    it("an unclear type only matters for a facility that has a list rate: a facility with none, or a typed one, still saves", async () => {
      await expect(make(co.none, [line("Demo rate-less bench", 12_345)])).resolves.toBeTruthy();
      await expect(make(co.none, [line("A bench that is only typed", 12_345)])).resolves.toBeTruthy();
    });

    it("a typed rate on a listed facility with no list rate goes to approval, like a typed-over rate; the head of the department asks (Pratik, 29 Dec 2026)", async () => {
      const q = await make(co.msme, [line("Demo rate-less bench", 12_345), line("Demo hour chamber", 11_100)]);
      expect(q.needsAsk || q.approvalRequestId).toBeTruthy();
      expect((await row(q.id)).approvalState).toBe("TO_ASK");
      expect((await contentOfQuotation(db, q.id)).lines.map((l) => l.rateSource)).toEqual(["TYPED", "LIST"]);
      await saveLeaders(db, { AGM: [await person(db, "Agm For Bench")], MD: [await person(db, "Md For Bench")] });
      const req = await askQuotationApproval(db, q.id, hod, "New bench, rate worked out by the department.");
      expect((await row(q.id)).approvalState).toBe("WAITING");
      const [flow] = await db.select().from(s.flowRequests).where(eq(s.flowRequests.id, req.id));
      expect(flow.summary).toContain("1 typed rate for a facility with no list rate, or not on the department's list (Demo rate-less bench: Rs 123.45 per hour)");
      expect(flow.summary).not.toContain("differ");
      // A special rate or the customer's rate card settles it, so nothing is asked.
      await db.insert(s.quoteRates).values({ companyId: co.oem.id, kind: "CARD", deptCode: "ENV", facility: "Demo rate-less bench", ratePerHour: "90.00", validFrom: addDays(today, -1), validTo: null, status: "ACTIVE" });
      expect((await row((await make(co.oem, [line("Demo rate-less bench", 9_000)])).id)).approvalState).toBe("NONE");
    });

    it("a facility name that is not on the department's list goes to approval too; a department with no facility list types its rates as before (Pratik, 29 Dec 2026)", async () => {
      // Nearly the listed name, and a name of its own: neither passes over the approval.
      for (const name of ["Demo rate-less bench 2", "A bench that is only typed"]) {
        const q = await make(co.msme, [line(name, 12_345)]);
        expect((await row(q.id)).approvalState, name).toBe("TO_ASK");
        const req = await askQuotationApproval(db, q.id, hod, "Rate worked out by the department.");
        const [flow] = await db.select().from(s.flowRequests).where(eq(s.flowRequests.id, req.id));
        expect(flow.summary).toContain(`or not on the department's list (${name}: Rs 123.45 per hour)`);
      }
      // A special rate or the customer's rate card for that name settles it.
      await db.insert(s.quoteRates).values({ companyId: co.oem.id, kind: "CARD", deptCode: "ENV", facility: "A carded bench", ratePerHour: "90.00", validFrom: addDays(today, -1), validTo: null, status: "ACTIVE" });
      expect((await row((await make(co.oem, [line("A carded bench", 9_000)])).id)).approvalState).toBe("NONE");
      // No active facility in the department: nothing to compare with, so nothing is asked, now or later.
      const active = await db.update(s.quoteFacilities).set({ isActive: false }).where(and(eq(s.quoteFacilities.deptCode, "ENV"), eq(s.quoteFacilities.isActive, true))).returning({ id: s.quoteFacilities.id });
      try {
        expect((await row((await make(co.msme, [line("A bench that is only typed", 12_345)])).id)).approvalState).toBe("NONE");
      } finally {
        await db.update(s.quoteFacilities).set({ isActive: true }).where(inArray(s.quoteFacilities.id, active.map((a) => a.id)));
      }
    });

    it("a revision that adds a listed facility with no list rate needs approval; one that keeps it does not ask again", async () => {
      const first = line("Demo hour chamber", 11_100);
      const q = await make(co.msme, [first]);
      await db.update(s.quotations).set({ status: "SENT" }).where(eq(s.quotations.id, q.id));
      const lead = (await row(q.id)).leadId as string;
      const added = sheetFor(lead, co.msme, [first, line("Demo rate-less bench", 5_000)]);
      const r1 = await reviseAcdriQuotation(db, q.id, added, quoter, { kind: "REVISION", reason: "One more test." });
      expect(r1).toMatchObject({ applied: false, needsAsk: false });
      const [flow] = await db.select().from(s.flowRequests).where(eq(s.flowRequests.id, r1.requestId as string));
      expect(flow.summary).toContain("a typed rate for a facility with no list rate");
      // Approved and applied: the next revision keeps the same rate and applies at once.
      const [rev] = await db.select().from(s.quoteRevisions).where(and(eq(s.quoteRevisions.quotationId, q.id), eq(s.quoteRevisions.kind, "REVISION")));
      const { applyRevision } = await import("@/db/quote-acdri-writer");
      await db.transaction((tx) => applyRevision(tx, rev.id));
      await db.update(s.quoteRevisions).set({ status: "APPLIED" }).where(eq(s.quoteRevisions.id, rev.id));
      expect(await reviseAcdriQuotation(db, q.id, { ...added, subject: "Demo test, new words" }, quoter, { kind: "REVISION", reason: "Wording only." })).toMatchObject({ applied: true });
    });

    it("CGST and SGST on a quotation are equal, each 9% of the taxable value, on the saved figures, the sheet and a revision; an older odd paisa stays", async () => {
      // 11.05 x 1 at a typed facility: 9% = 0.99450 -> 0.99 each, tax 1.98 (18% worked out once would be 1.99)
      const q = await make(co.msme, [line("A bench that is only typed", 1_105, 1)]);
      expect(await row(q.id)).toMatchObject({ taxableValue: "11.05", cgst: "0.99", sgst: "0.99", igst: "0.00", taxTotal: "1.98", grandTotal: "13.03" });
      const sheet = await sheetOf(q.id);
      expect(sheet.taxLines.map((t) => t.paise)).toEqual([99, 99]);
      expect(sheet.totals.totalPaise).toBe(1_303);
      await db.update(s.quotations).set({ status: "SENT" }).where(eq(s.quotations.id, q.id));
      const again = sheetFor((await row(q.id)).leadId as string, co.msme, [line("A bench that is only typed", 1_105, 1)], { subject: "Same money" });
      expect(await reviseAcdriQuotation(db, q.id, again, quoter, { kind: "REVISION", reason: "Wording only." })).toMatchObject({ applied: true });
      expect(await row(q.id)).toMatchObject({ cgst: "0.99", sgst: "0.99", taxTotal: "1.98", grandTotal: "13.03" });
      // A quotation saved before the rule (0.99 + 1.00) prints what was saved.
      await db.update(s.quotations).set({ cgst: "0.99", sgst: "1.00", taxTotal: "1.99", grandTotal: "13.04" }).where(eq(s.quotations.id, q.id));
      const old = await sheetOf(q.id);
      expect(old.taxLines.map((t) => t.paise)).toEqual([99, 100]);
      expect(old.totals.totalPaise).toBe(1_304);
    });

    it("a facility with only one kind of rate: a list-rate line for the customer of the other kind is refused in plain words and nothing is borrowed from the other kind", async () => {
      const before = (await db.select().from(s.quotations)).length;
      // An MSME customer and a facility with an OEM rate only.
      await expect(make(co.msme, [line("Demo only-oem bench", 8_800)])).rejects.toThrow(
        /Line 1: The facility "Demo only-oem bench" has no MSME rate yet, so its list rate cannot be used for this MSME customer\. Please fill in the MSME rate in Settings > Quotations, or use a special rate or the customer's rate card\./,
      );
      // An OEM customer and a facility with an MSME rate only: the same, the other way round.
      await expect(make(co.oem, [line("Demo only-msme bench", 7_700)])).rejects.toThrow(/Line 1: The facility "Demo only-msme bench" has no OEM rate yet, so its list rate cannot be used for this OEM customer/);
      expect((await db.select().from(s.quotations)).length).toBe(before); // nothing saved
      // The customer whose kind the facility does have is served as always.
      const t = await make(co.oem, [line("Demo only-oem bench", 8_800)]);
      expect((await contentOfQuotation(db, t.id)).lines[0]).toMatchObject({ authorisedRatePaise: 8_800, rateSource: "LIST" });
      // A special rate or the customer's own rate card settles the line, so it saves.
      await db.insert(s.quoteRates).values({ companyId: co.msme.id, kind: "CARD", deptCode: "ENV", facility: "Demo only-oem bench", ratePerHour: "80.00", validFrom: addDays(today, -1), validTo: null, status: "ACTIVE" });
      const c = await make(co.msme, [line("Demo only-oem bench", 8_000)]);
      expect((await contentOfQuotation(db, c.id)).lines[0]).toMatchObject({ authorisedRatePaise: 8_000, rateSource: "CARD" });
    });

    it("the quotation page says the same thing in plain words before anyone saves (the builder's data carries the facility's two rates and the customer's kind)", async () => {
      const { missingKindRateProblem } = await import("@/lib/quotes/rate-kind");
      const { rateKindForQuotation } = await import("@/db/quote-rate-kind");
      const kind = (await rateKindForQuotation(db, co.msme.id, null, co.msme.name)).kind;
      const [f] = await db.select().from(s.quoteFacilities).where(and(eq(s.quoteFacilities.deptCode, "ENV"), eq(s.quoteFacilities.name, "Demo only-oem bench")));
      expect(missingKindRateProblem(kind, f.name, { rateMsmePaise: f.rateMsme != null ? Math.round(Number(f.rateMsme) * 100) : null, rateOemPaise: f.ratePerHour != null ? Math.round(Number(f.ratePerHour) * 100) : null })).toMatch(/has no MSME rate yet/);
    });

    it("a saved quotation keeps the rate it was saved with when the facility list or the customer's type changes later", async () => {
      const q = await make(co.msme, [line("Demo hour chamber", 11_100, 4)]);
      const before = (await sheetOf(q.id)).lines[0];
      await db.update(s.quoteFacilities).set({ rateMsme: "1.00", ratePerHour: "2.00" }).where(eq(s.quoteFacilities.id, fac["Demo hour chamber"]));
      await db.delete(s.crmCompanyTypes).where(eq(s.crmCompanyTypes.companyId, co.msme.id));
      try {
        const after = (await sheetOf(q.id)).lines[0];
        expect([after.ratePaise, after.hours, after.valuePaise]).toEqual([before.ratePaise, before.hours, before.valuePaise]);
        expect((await row(q.id)).rateKind).toBe("MSME");
      } finally {
        await db.update(s.quoteFacilities).set({ rateMsme: "111.00", ratePerHour: "147.00" }).where(eq(s.quoteFacilities.id, fac["Demo hour chamber"]));
        await db.insert(s.crmCompanyTypes).values({ companyId: co.msme.id, typeId: await typeId("MSME") });
      }
    });
  });

  describe("#117: the rate texts say what the facility's rate is per", () => {
    it("the rate card History, the special rate request and the quotation's approval request use the facility's own unit, not 'per hour' by habit", async () => {
      const reported: WriterActivity[] = [];
      const { addCardRateAction, updateCardRateAction, addSpecialRateAction } = await import("@/lib/actions/quote-rates");
      setActivityHook(async (_c, e) => void reported.push(e)); // after the actions are loaded: it replaces the app's own hook
      // The AGM and MD are the next steps of the request: the table needs them to raise one.
      await saveLeaders(db, { AGM: [await person(db, "Agm Tester")], MD: [await person(db, "Md Tester")] });
      current = await userFor(db, hod);
      try {
        const card = await addCardRateAction({ companyId: co.tier1.id, deptCode: "ENV", facility: "Demo sample bench", ratePaise: 9_000, validFrom: today });
        expect(card, JSON.stringify(card)).toMatchObject({ ok: true });
        expect(reported.at(-1)!.summary).toContain("Demo sample bench at Rs 90.00 per sample from");
        if (card.ok) {
          expect(await updateCardRateAction(card.data.id, { companyId: co.tier1.id, deptCode: "ENV", facility: "Demo sample bench", ratePaise: 9_500, validFrom: today }, "Rate corrected by the head")).toMatchObject({ ok: true });
          expect(reported.at(-1)!.summary).toContain("Rs 90.00 to Rs 95.00 per sample.");
        }
        // A facility with no unit set is per hour, as everywhere else.
        await addCardRateAction({ companyId: co.tier1.id, deptCode: "ENV", facility: "Demo hour chamber", ratePaise: 12_000, validFrom: today });
        expect(reported.at(-1)!.summary).toContain("Rs 120.00 per hour from");
        // The request the AGM and MD read.
        const special = await addSpecialRateAction({ companyId: co.oem.id, deptCode: "ENV", facility: "Demo cc resin", ratePaise: 250, validFrom: today }, "Large order from the customer");
        expect(special, JSON.stringify(special)).toMatchObject({ ok: true });
        const [req] = await db.select().from(s.flowRequests).where(eq(s.flowRequests.subjectKind, "quote_special")).orderBy(desc(s.flowRequests.requestedAt)).limit(1);
        expect(req.summary).toContain("Demo cc resin at Rs 2.50 per cc from");
        expect(req.summary).not.toContain("per hour");
        // A quotation line whose rate differs from the authorised one: the approval request says per sample for a per-sample facility.
        const lead = await leadFor(co.oem);
        const made = await createAcdriQuotation(db, sheetFor(lead.id, co.oem, [line("Demo sample bench", 9_999, 3)]), quoter);
        const asked = await askQuotationApproval(db, made.id, hod, "The customer buys every month");
        const [quoteReq] = await db.select().from(s.flowRequests).where(eq(s.flowRequests.id, asked.id));
        expect(quoteReq.summary).toContain("Demo sample bench: Rs 99.99 instead of Rs 160.00 per sample");
        expect(quoteReq.summary).not.toContain("per hour");
      } finally {
        current = null;
        setActivityHook(async () => {});
        await saveLeaders(db, { AGM: [], MD: [] });
      }
    });
  });

  describe("#114 and #111: every line shows its own unit", () => {
    it("a quotation of one unit heads its columns with that unit; per hour reads exactly as it always did", async () => {
      const h = await sheetOf((await make(co.msme, [line("Demo hour chamber", 11_100, 3)])).id);
      expect(h.heads).toEqual({ rate: "Rate per hour", qty: "Number of hours", mixed: false });
      const c = await sheetOf((await make(co.msme, [line("Demo cc resin", 300, 200)])).id);
      expect(c.heads).toEqual({ rate: "Rate per cc", qty: "Quantity in cc", mixed: false });
      expect(c.lines[0]).toMatchObject({ rateUnit: "per cc", qtyUnit: "cc", ratePaise: 300, hours: 200, valuePaise: 60_000 });
    });

    it("each unit is saved on its line (the unit, its words, the quantity) and read back: per day, kg, month, full chamber, sample, hour (3 samples)", async () => {
      const wanted: [string, string, number, number][] = [
        ["Demo day rig", "PER_DAY", 500_000, 2],
        ["Demo kg casting", "PER_KG", 25_000, 3.5],
        ["Demo month scanner", "PER_MONTH", 400_000, 1],
        ["Demo full chamber", "FULL_CHAMBER", 2_900, 1],
        ["Demo sample bench", "PER_SAMPLE", 12_000, 6],
        ["Demo three-sample oven", "PER_HOUR_3_SAMPLES", 7_000, 8],
      ];
      const q = await make(co.msme, wanted.map(([f, , r, h]) => line(f, r, h)));
      const rows = await items(q.id);
      expect(rows.map((r) => [r.unitCode, r.unitLabel, Number(r.billableQty)])).toEqual(wanted.map(([, code, , h]) => [code, QUOTE_UNITS[code as keyof typeof QUOTE_UNITS].per, h]));
      // The hour units keep `hours` (what the planner and the invoice read); the others leave it empty and keep the quantity in billable_qty.
      expect(rows.map((r) => r.hours != null)).toEqual([false, false, false, false, false, true]);
      const content = await contentOfQuotation(db, q.id);
      expect(content.lines.map((l) => [l.unitCode, l.hours])).toEqual(wanted.map(([, code, , h]) => [code, h]));
      const sheet = await sheetOf(q.id);
      expect(sheet.heads).toEqual({ rate: "Rate", qty: "Quantity", mixed: true });
      expect(sheet.lines.slice(0, 6).map((l) => [l.rateUnit, l.qtyUnit])).toEqual([
        ["per day", "days"],
        ["per kg", "kg"],
        ["per month", "month"], // a quantity of 1 reads singular (Issue #117)
        ["per full chamber", "chamber"],
        ["per sample", "samples"],
        ["per hour (up to 3 samples)", "hours"],
      ]);
    });

    it("hours x samples: the quantity is the product, saved with its samples and read back as the same two numbers", async () => {
      const q = await make(co.msme, [line("Demo actuator", 20_000, 2.5, { samples: 4 })]);
      const [it] = await items(q.id);
      expect([it.unitCode, Number(it.billableQty), it.samples, it.hours]).toEqual(["PER_HOUR_SAMPLES", 10, 4, null]);
      expect(Number(it.amount)).toBe(2_000); // 200.00 x 10
      const content = await contentOfQuotation(db, q.id);
      expect(content.lines[0]).toMatchObject({ unitCode: "PER_HOUR_SAMPLES", hours: 10, samples: 4 });
      expect(content.lines[0].hours / (content.lines[0].samples ?? 1)).toBe(2.5);
      await expect(make(co.msme, [line("Demo actuator", 20_000, 2.5)])).rejects.toThrow(/Line 1: Please enter the number of samples\./);
      await expect(make(co.msme, [line("Demo actuator", 20_000, 0, { samples: 4 })])).rejects.toThrow(/Line 1: Please enter the hours\./);
    });

    it("a quantity left empty is refused in the words of the line's own unit", async () => {
      await expect(make(co.msme, [line("Demo cc resin", 300, 0)])).rejects.toThrow(/Line 1: Please enter the quantity in cc\./);
      await expect(make(co.msme, [line("Demo sample bench", 12_000, 0)])).rejects.toThrow(/Line 1: Please enter the number of samples\./);
      await expect(make(co.msme, [line("Demo hour chamber", 11_100, 0)])).rejects.toThrow(/Line 1: Please enter the number of hours\./);
      await expect(make(co.msme, [line("Demo sample bench", 0, 2)])).rejects.toThrow(/Line 1: Please enter the rate per sample\./);
    });

    it("a facility that is only typed takes the unit chosen on its line, per hour when none", async () => {
      const q = await make(co.msme, [line("A typed facility", 5_000, 2), line("Another typed facility", 7_000, 3, { unitCode: "PER_SAMPLE" })]);
      expect((await items(q.id)).map((r) => r.unitCode)).toEqual(["PER_HOUR", "PER_SAMPLE"]);
      // A list facility keeps its own unit whatever a line claims.
      const l = await make(co.msme, [line("Demo cc resin", 300, 10, { unitCode: "PER_DAY" })]);
      expect((await items(l.id))[0].unitCode).toBe("PER_CC");
    });

    it("a quotation saved before units (no unit on its lines, no rate kind) reads and prints exactly as before: per hour, hours from `hours`", async () => {
      const q = await make(co.msme, [line("Demo hour chamber", 11_100, 5)]);
      await db.update(s.quotationItems).set({ unitCode: null, unitLabel: "per hour", rateKind: null }).where(eq(s.quotationItems.quotationId, q.id));
      await db.update(s.quotations).set({ rateKind: null }).where(eq(s.quotations.id, q.id));
      const content = await contentOfQuotation(db, q.id);
      expect(content.lines[0]).toMatchObject({ unitCode: null, hours: 5, ratePaise: 11_100 });
      expect(content.rateKind).toBeNull();
      const sheet = await sheetOf(q.id);
      expect(sheet.heads).toEqual({ rate: "Rate per hour", qty: "Number of hours", mixed: false });
      expect(sheet.rateNote).toBe("");
      expect(sheet.lines[0]).toMatchObject({ rateUnit: "per hour", qtyUnit: "hours", rateTag: "" });
    });

    it("saving a draft again keeps its units, and the sales order made from the accepted quotation counts each line in its own unit of measure", async () => {
      const q = await make(co.msme, [line("Demo sample bench", 12_000, 2), line("Demo kg casting", 25_000, 1), line("A typed facility", 5_000, 3)]);
      const c = await contentOfQuotation(db, q.id);
      await updateAcdriQuotation(db, q.id, sheetFor((await row(q.id)).leadId ?? "", co.msme, c.lines.map((l) => ({ testDetails: l.testDetails, facility: l.facility, ratePaise: l.ratePaise, hours: l.hours, unitCode: l.unitCode })), { subject: "Demo test again" }), quoter, "Corrected the subject line.");
      expect((await items(q.id)).map((r) => r.unitCode)).toEqual(["PER_SAMPLE", "PER_KG", "PER_HOUR"]);
      await db.update(s.quotations).set({ status: "ACCEPTED" }).where(eq(s.quotations.id, q.id));
      const { formFromQuotation } = await import("@/db/invoicing-so-writer");
      const { form } = await formFromQuotation(db, q.id);
      expect(form.lines.map((l) => [l.uom, l.qty])).toEqual([["Samples", "2.000"], ["Kg", "1.000"], ["Hours", "3.000"]]);
    });
  });

  describe("db/manual/2026-12-quotation-rates-and-units.sql (Issues #113, #114)", () => {
    it("fills a facility's MSME rate and unit from its one matching Rate Card line, only where they are still empty and the facility's rate equals that line's OEM rate; never guesses, never replaces, and a second run changes nothing", async () => {
      const { readFileSync } = await import("node:fs");
      const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
      expect(order.filter((f) => f === "2026-12-quotation-units-enum.sql")).toHaveLength(1);
      expect(order.indexOf("2026-12-quotation-units-enum.sql")).toBeLessThan(order.indexOf("2026-12-quotation-rates-and-units.sql")); // the new values first
      const file = readFileSync("db/manual/2026-12-quotation-rates-and-units.sql", "utf8");
      const code = file.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
      for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bINSERT\b/i]) expect(code).not.toMatch(bad);
      const svc = (name: string, unitType: "PER_HOUR" | "PER_SAMPLE" | "PER_KG", msme: string) =>
        ({ deptCode: "ENV", name, unitType, unitLabel: "x", rateMsme: msme, rateOem: "70.00", effectiveFrom: "2026-01-01" });
      await db.insert(s.services).values([
        svc("Demo sql rig one", "PER_SAMPLE", "11.00"), // one Rate Card line and the facility's rate is its OEM rate: fills (matched without capitals and extra spaces)
        svc("Demo sql rig two", "PER_KG", "22.00"), svc("Demo sql rig two", "PER_HOUR", "33.00"), // two lines of one name: left alone
        svc("Demo sql rig four", "PER_SAMPLE", "44.00"), // the facility already has its own values: kept
        svc("Demo sql rig five", "PER_SAMPLE", "55.00"), // the facility's rate differs from the line's OEM rate: left empty
        svc("Demo sql rig six", "PER_SAMPLE", "66.00"), // the facility has no rate at all: left empty
      ]);
      const fac = (name: string, over: Partial<typeof s.quoteFacilities.$inferInsert> = {}) => ({ deptCode: "ENV", name, ratePerHour: "70.00", ...over });
      await db.insert(s.quoteFacilities).values([
        fac("  DEMO SQL RIG ONE "), fac("Demo sql rig two"), fac("Demo sql rig three"), // three: no Rate Card line
        fac("Demo sql rig four", { rateMsme: "5.00", unitCode: "PER_DAY" }),
        fac("Demo sql rig five", { ratePerHour: "71.00" }), fac("Demo sql rig six", { ratePerHour: null }),
      ]);
      const snap = async () => (await db.select().from(s.quoteFacilities).where(sql`lower(btrim(${s.quoteFacilities.name})) like 'demo sql rig %'`))
        .map((f) => [f.name.trim().toLowerCase(), f.ratePerHour, f.rateMsme, f.unitCode]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      await db.update(s.quoteFacilities).set({ rateMsme: null, unitCode: null }).where(sql`lower(btrim(${s.quoteFacilities.name})) in ('demo sql rig one', 'demo sql rig two', 'demo sql rig three', 'demo sql rig five', 'demo sql rig six')`);
      const before = await db.select().from(s.quotationItems);
      await pool.query(file);
      const once = await snap();
      expect(once).toEqual([
        ["demo sql rig five", "71.00", null, null],
        ["demo sql rig four", "70.00", "5.00", "PER_DAY"],
        ["demo sql rig one", "70.00", "11.00", "PER_SAMPLE"],
        ["demo sql rig six", null, null, null],
        ["demo sql rig three", "70.00", null, null],
        ["demo sql rig two", "70.00", null, null],
      ]);
      expect(await db.select().from(s.quotationItems)).toEqual(before); // saved quotation lines are not touched
      await pool.query(file);
      expect(await snap()).toEqual(once);
      await db.delete(s.quoteFacilities).where(sql`lower(btrim(${s.quoteFacilities.name})) like 'demo sql rig %'`);
      await db.delete(s.services).where(sql`${s.services.name} like 'Demo sql rig %'`);
    });
  });

  describe("Settings > Quotations: the facility list holds both rates and a unit", () => {
    it("saving a facility keeps its MSME rate, OEM rate and unit; a unit that is not on the list is refused; empty rates stay empty", async () => {
      const { saveFacilityAction } = await import("@/lib/actions/quote-settings");
      current = await userFor(db, admin);
      expect(await saveFacilityAction({ deptCode: "ENV", name: "Demo new rig", rate: "60", rateMsme: "45", unitCode: "PER_DAY", active: true })).toMatchObject({ ok: true });
      const [f] = await db.select().from(s.quoteFacilities).where(and(eq(s.quoteFacilities.deptCode, "ENV"), eq(s.quoteFacilities.name, "Demo new rig")));
      expect([f.ratePerHour, f.rateMsme, f.unitCode]).toEqual(["60.00", "45.00", "PER_DAY"]);
      expect(await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo new rig", rate: "60", rateMsme: "", unitCode: "", active: true })).toMatchObject({ ok: true });
      const [g] = await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.id, f.id));
      expect([g.ratePerHour, g.rateMsme, g.unitCode]).toEqual(["60.00", null, null]);
      // The unit of a facility that is already on the list can be changed here (no SQL), and cleared again.
      expect(await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo new rig", rate: "60", rateMsme: "45", unitCode: "PER_KG", active: true })).toMatchObject({ ok: true });
      expect((await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.id, f.id)))[0].unitCode).toBe("PER_KG");
      expect(await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo new rig", rate: "60", rateMsme: "45", unitCode: "PER_HOUR", active: true })).toMatchObject({ ok: true });
      expect((await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.id, f.id)))[0].unitCode).toBe("PER_HOUR");
      expect(await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo new rig", rate: "60", rateMsme: "45", unitCode: "PER_FORTNIGHT", active: true })).toMatchObject({ ok: false });
      expect(await saveFacilityAction({ id: f.id, deptCode: "ENV", name: "Demo new rig", rate: "60", rateMsme: "abc", unitCode: "", active: true })).toMatchObject({ ok: false });
      current = null;
    });

    it("every unit of the quotation is one of the Rate Card's units (the same codes), so a facility's unit can be filled from its Rate Card line", async () => {
      const rows = await db.execute<{ e: string }>(sql`select unnest(enum_range(null::unit_type))::text as e`);
      expect(rows.rows.map((r) => r.e).sort()).toEqual([...QUOTE_UNIT_CODES].sort());
    });
  });
});
