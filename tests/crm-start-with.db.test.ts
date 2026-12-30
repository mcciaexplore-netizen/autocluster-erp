/**
 * New enquiries made by staff (CRM Group 1), against a real database, through the same actions the screens call:
 *  - the customer type is compulsory (MSME, OEM, Tier 1 or Tier 2), on the form and in quick add; editing, the website and imports are as before;
 *  - "Start with": Test Request Form makes the form once; Feasibility Check starts there; both need Contacted's two questions; nothing is saved without them;
 *  - the department's head and Assistant Managers get one bell notice about it;
 *  - the SQL file adds Tier 1 and Tier 2 to the list, twice safely, and leaves everything that is there alone.
 */
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { noticeNewEnquiry } from "@/db/crm-enquiry-notices";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import { createLead, moveLead } from "@/db/lead-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureQuoteDefaults } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { afterMoveForQuotes } from "@/db/trf-writer";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { NEED_CUSTOMER_TYPE } from "@/lib/quotes/rate-kind";
import { EMPTY_LEAD_FORM, type LeadFormValues } from "@/lib/validation/lead";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";
import { giveLevel, person } from "./maintenance-helpers";

const { db, pool } = testDb();
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const stage = async (key: string) => (await db.select().from(s.crmStages).where(eq(s.crmStages.key, key)))[0];
const typeId = async (name: string) => (await db.select().from(s.crmCustomerTypes).where(eq(s.crmCustomerTypes.name, name)))[0].id;
const leadsCount = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(s.leads))[0].n;
const formsOf = (leadId: string) => db.select().from(s.trfForms).where(eq(s.trfForms.leadId, leadId));
const leadOf = async (id: string) => (await db.select().from(s.leads).where(eq(s.leads.id, id)))[0];
const eventsOf = async (id: string) => (await db.select().from(s.leadEvents).where(eq(s.leadEvents.leadId, id)).orderBy(s.leadEvents.id)).map((e) => e.message);

let n = 0;
async function form(over: Partial<LeadFormValues> = {}): Promise<LeadFormValues> {
  n++;
  const [source] = await db.select().from(s.crmSources).where(eq(s.crmSources.name, "Website"));
  return {
    ...EMPTY_LEAD_FORM,
    title: `Demo start ${n}`,
    sourceId: (source ?? (await db.select().from(s.crmSources))[0]).id,
    stageId: (await stage("enquiry_generation")).id,
    companyName: `Demo Start Works ${n}`,
    contactName: "Asha Demo",
    phone: `90001${String(n).padStart(5, "0")}`,
    email: `asha${n}@demo-start.example`,
    items: [{ deptCode: "ENV", serviceId: null, description: "Demo chamber test", quantity: "2" }],
    customerTypeIds: [await typeId("MSME")],
    ...over,
  };
}
const asks = { gstRegistered: "yes", gstin: "27AABCU9603R1ZM", pendingDetails: "Drawings are awaited" } as const;
const actions = () => import("@/lib/actions/crm");
type Made = { id: string; leadNo: string; trfMessage: string | null };
async function add(over: Partial<LeadFormValues> = {}): Promise<Made> {
  const r = await (await actions()).createLeadAction(await form(over));
  if (!r.ok) throw new Error(r.message);
  return r.data;
}

describe.skipIf(!!process.env.SKIP_DB_TESTS)("new enquiries: Start with and Customer type (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true, crm: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await db.update(s.settings).set({ crmM3DefaultsAt: null }).where(eq(s.settings.id, 1));
    await ensureCrmModule3Defaults(db);
    await applyAcdriStages(db);
    await ensureQuoteDefaults(db);
    const [m] = await db.insert(s.teamMembers).values({ name: "Demo Clerk" }).returning();
    const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: "Demo Clerk", email: "clerk@demo-start.example", canSignIn: true }).returning();
    current = {
      id: u.id, fullName: u.fullName, email: u.email, teamMemberId: m.id, mustChangePassword: false, departments: [], allDepartments: true, roles: ["Admin"],
      grants: buildGrants([{ scopeOwnDepartments: false, permissions: [...DEFAULT_ROLES.find((r) => r.name === "Admin")!.permissions] }], { allDepartments: true, departments: [] }),
    } as unknown as CurrentUser;
  }, 240_000);
  afterAll(() => pool.end());

  describe("customer type", () => {
    it("a new enquiry needs MSME, OEM, Tier 1 or Tier 2; another type alone is not enough; nothing is saved without it", async () => {
      const before = await leadsCount();
      const { createLeadAction } = await actions();
      expect(await createLeadAction(await form({ customerTypeIds: [] }))).toEqual({ ok: false, message: NEED_CUSTOMER_TYPE });
      expect(await createLeadAction(await form({ customerTypeIds: [await typeId("MCCIA member")] }))).toEqual({ ok: false, message: NEED_CUSTOMER_TYPE });
      expect(await leadsCount()).toBe(before);
      for (const t of ["MSME", "OEM", "Tier 1", "Tier 2"]) expect((await add({ customerTypeIds: [await typeId(t)] })).id, t).toBeTruthy();
      const both = await add({ customerTypeIds: [await typeId("MSME"), await typeId("MCCIA member")] });
      expect(await db.select().from(s.leadCustomerTypes).where(eq(s.leadCustomerTypes.leadId, both.id))).toHaveLength(2);
    });

    it("quick add needs it too", async () => {
      const { quickAddLeadAction } = await actions();
      const f = await form();
      const q = { stageId: f.stageId, sourceId: f.sourceId, title: "Demo quick", companyName: "Demo Quick Works", contactName: "Asha Demo", mobile: "9000100777", email: "quick@demo-start.example" };
      expect(await quickAddLeadAction(q)).toEqual({ ok: false, message: NEED_CUSTOMER_TYPE });
      expect((await quickAddLeadAction({ ...q, customerTypeId: await typeId("Tier 1") })).ok).toBe(true);
    });

    it("an older enquiry without one can still be edited, and the website and imports are not stopped", async () => {
      const f = await form();
      const old = await createLead(db, { title: "Demo older one", companyName: f.companyName, contactName: f.contactName, phone: f.phone, email: f.email, deptCodes: ["ENV"] });
      const r = await (await actions()).updateLeadAction(old.id, { ...f, title: "Demo older one, changed", customerTypeIds: [] }, "Correcting the title");
      expect(r.ok).toBe(true);
      expect((await leadOf(old.id)).title).toBe("Demo older one, changed");
    });

    it("a company tagged Tier 1 is offered the Tier 1 type when it is picked; one that already has a deciding type keeps it", async () => {
      const [tag] = await db.select().from(s.crmCustomerTags).where(eq(s.crmCustomerTags.name, "Tier 1"));
      const tagged = await createCompany(db, { name: "Demo Tagged Works", typeIds: [], tagIds: [tag.id], gstRegistered: false });
      const typed = await createCompany(db, { name: "Demo Tagged Typed Works", typeIds: [await typeId("MSME")], tagIds: [tag.id] });
      const { searchCompanies } = await import("@/lib/crm-m3-data");
      const found = await searchCompanies("Demo Tagged");
      expect(found.find((c) => c.id === tagged.id)).toMatchObject({ typeIds: [await typeId("Tier 1")], gstRegistered: false });
      expect(found.find((c) => c.id === typed.id)?.typeIds).toEqual([await typeId("MSME")]);
    });
  });

  describe("Start with", () => {
    it("Normal starts at Enquiry Generation, makes no form and records no answers", async () => {
      const made = await add();
      const lead = await leadOf(made.id);
      expect(lead.stageId).toBe((await stage("enquiry_generation")).id);
      expect(lead.pendingDetails).toBeNull();
      expect(made.trfMessage).toBeNull();
      expect(await formsOf(made.id)).toHaveLength(0);
    });

    it("Test Request Form starts there, records the answers and makes the form once", async () => {
      const made = await add({ startWith: "TRF", ...asks });
      const lead = await leadOf(made.id);
      const trf = await stage("test_request_form");
      expect(lead).toMatchObject({ stageId: trf.id, pendingDetails: "Drawings are awaited" });
      const [company] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, lead.companyId!));
      expect(company).toMatchObject({ gstRegistered: true, gstin: "27AABCU9603R1ZM", stateCode: "27" });
      expect(made.trfMessage).toMatch(/Test Request Form made/);
      const forms = await formsOf(made.id);
      expect(forms).toHaveLength(1);
      expect(forms[0].data.gstin).toBe("27AABCU9603R1ZM");
      const events = await eventsOf(made.id);
      expect(events[0]).toBe(`Enquiry created in ${trf.name}`);
      expect(events).toEqual(expect.arrayContaining(["GST details noted: 27AABCU9603R1ZM", "Pending project details noted: Drawings are awaited"]));
      // Away and back again: still one form.
      await moveLead(db, made.id, (await stage("feasibility")).id);
      await moveLead(db, made.id, trf.id);
      expect(await afterMoveForQuotes(db, made.id, trf.id, current!.id)).toMatchObject({ trfBuilt: false });
      expect(await formsOf(made.id)).toHaveLength(1);
    });

    it("Feasibility check starts there and makes no form", async () => {
      const made = await add({ startWith: "FEASIBILITY", gstRegistered: "no", stateCode: "29", pendingDetails: "Nothing pending" });
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, (await leadOf(made.id)).companyId!));
      expect(co).toMatchObject({ gstRegistered: false, gstin: null, stateCode: "29" });
      expect(await leadOf(made.id)).toMatchObject({ stageId: (await stage("feasibility")).id, pendingDetails: "Nothing pending" });
      expect(await formsOf(made.id)).toHaveLength(0);
    });

    it("with Quotations switched off, Test Request Form still starts there and makes no form", async () => {
      await db.update(s.settings).set({ disabledModules: ["quotations"] }).where(eq(s.settings.id, 1));
      try {
        const made = await add({ startWith: "TRF", ...asks });
        expect((await leadOf(made.id)).stageId).toBe((await stage("test_request_form")).id);
        expect(await formsOf(made.id)).toHaveLength(0);
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
    });

    it("the two questions cannot be passed over: not on the form, not by naming the stage directly, not by quick add; nothing is saved", async () => {
      const before = await leadsCount();
      const { createLeadAction, quickAddLeadAction } = await actions();
      const trf = await stage("test_request_form");
      for (const startWith of ["TRF", "FEASIBILITY"] as const) expect((await createLeadAction(await form({ startWith }))).ok).toBe(false);
      expect((await createLeadAction(await form({ startWith: "TRF", ...asks, gstin: "27AABCU9603R1Z" }))).ok).toBe(false);
      const direct = await createLeadAction(await form({ stageId: trf.id }));
      expect(direct).toMatchObject({ ok: false, needs: ["gst", "pending"] });
      const f = await form();
      const quick = await quickAddLeadAction({ stageId: trf.id, sourceId: f.sourceId, title: "Demo quick TRF", companyName: "Demo Quick Two", contactName: "Asha Demo", mobile: "9000100778", email: "quick2@demo-start.example", customerTypeId: await typeId("OEM") });
      expect(quick).toMatchObject({ ok: false, needs: ["gst", "pending"] });
      expect(await leadsCount()).toBe(before);
    });
  });

  describe("the customer type Other", () => {
    it("asks for a few words, keeps them on the enquiry, and drops them when Other is taken off", async () => {
      const other = await typeId("Other");
      const msme = await typeId("MSME");
      const { createLeadAction, updateLeadAction } = await actions();
      expect(await createLeadAction(await form({ customerTypeIds: [msme, other] }))).toMatchObject({ ok: false, message: expect.stringMatching(/what the customer is/) });
      // Other alone does not choose a list rate, so one of the four is still needed.
      expect((await createLeadAction(await form({ customerTypeIds: [other], customerTypeOther: "College project team" }))).ok).toBe(false);
      const values = await form({ customerTypeIds: [msme, other], customerTypeOther: "College project team" });
      const r = await createLeadAction(values);
      if (!r.ok) throw new Error(r.message);
      const id = r.data.id;
      expect((await leadOf(id)).customerTypeOther).toBe("College project team");
      // Words without Other are not kept.
      const plain = await add({ customerTypeIds: [msme], customerTypeOther: "Left over" });
      expect((await leadOf(plain.id)).customerTypeOther).toBeNull();
      expect((await updateLeadAction(id, { ...values, customerTypeOther: "" }, "Correcting the type")).ok).toBe(false);
      expect((await updateLeadAction(id, { ...values, customerTypeOther: "Government office" }, "Correcting the type")).ok).toBe(true);
      expect((await leadOf(id)).customerTypeOther).toBe("Government office");
      expect((await eventsOf(id)).at(-1)).toMatch(/customer type “Other”/);
      expect((await updateLeadAction(id, { ...values, customerTypeIds: [msme] }, "Not Other after all")).ok).toBe(true);
      expect((await leadOf(id)).customerTypeOther).toBeNull();
    });
  });

  describe("the bell notice about a new enquiry", () => {
    const told = async (leadId: string) => (await db.select().from(hrNotifications).where(eq(hrNotifications.dedupeKey, `crm:new-enquiry:${leadId}`))).map((x) => x.userId).sort();
    const post = (deptCode: string, userId: string, position: "HEAD" | "ASSISTANT") => db.insert(s.deptPeople).values({ deptCode, userId, position });
    let head = "";
    let assistant = "";
    let other = "";
    beforeAll(async () => {
      await db.delete(s.deptPeople);
      head = await person(db, "Demo Bell Head");
      assistant = await person(db, "Demo Bell Assistant");
      other = await person(db, "Demo Bell Other");
      const gone = await person(db, "Demo Bell Gone");
      const noCrm = await person(db, "Demo Bell Without CRM");
      for (const [id, level] of [[head, 4], [assistant, 5], [other, 4], [gone, 5]] as const) await giveLevel(db, id, level);
      await post("ENV", head, "HEAD");
      for (const id of [assistant, gone, noCrm]) await post("ENV", id, "ASSISTANT");
      await post("RPL", other, "HEAD");
      await db.update(s.appUsers).set({ deactivatedAt: new Date() }).where(eq(s.appUsers.id, gone));
    });

    it("goes once to the department's head and Assistant Managers, not to another department, someone who left or someone without CRM", async () => {
      const made = await add();
      expect(await told(made.id)).toEqual([head, assistant].sort());
      const [notice] = await db.select().from(hrNotifications).where(eq(hrNotifications.dedupeKey, `crm:new-enquiry:${made.id}`));
      expect(notice).toMatchObject({ kind: "crm", title: `New enquiry ${made.leadNo}`, link: `/crm/enquiries/${made.id}` });
      await noticeNewEnquiry(db, made.id);
      expect(await told(made.id)).toHaveLength(2);
    });

    it("an enquiry for two departments tells both; the person who added it is not told", async () => {
      const item = { serviceId: null, description: "Demo work", quantity: "1" };
      expect(await told((await add({ items: [{ ...item, deptCode: "ENV" }, { ...item, deptCode: "RPL" }] })).id)).toEqual([head, assistant, other].sort());
      const me = current!;
      current = { ...me, id: head };
      const mine = await add();
      current = me;
      expect(await told(mine.id)).toEqual([assistant]);
    });

    it("a refused enquiry, a department with nobody named and a quick add tell nobody", async () => {
      const count = async () => (await db.select().from(hrNotifications).where(eq(hrNotifications.kind, "crm"))).length;
      const before = await count();
      const { createLeadAction, quickAddLeadAction } = await actions();
      expect((await createLeadAction(await form({ customerTypeIds: [] }))).ok).toBe(false);
      await add({ items: [{ deptCode: "MET", serviceId: null, description: "Demo measuring", quantity: "1" }] });
      const f = await form();
      expect((await quickAddLeadAction({ stageId: f.stageId, sourceId: f.sourceId, title: "Demo quick bell", companyName: "Demo Quick Bell", contactName: "Asha Demo", mobile: "9000100779", email: "bell@demo-start.example", customerTypeId: await typeId("OEM") })).ok).toBe(true);
      expect(await count()).toBe(before);
    });
  });

  describe("the SQL file", () => {
    const file = readFileSync("db/manual/2026-12-crm-customer-type-tiers.sql", "utf8");
    const list = async () => (await db.select().from(s.crmCustomerTypes).orderBy(s.crmCustomerTypes.sortOrder, s.crmCustomerTypes.name)).map((t) => ({ ...t }));
    it("adds what is missing, once, and changes nothing that is there; an empty list stays empty", async () => {
      await db.execute(sql`truncate crm_customer_types cascade`);
      await db.execute(sql.raw(file));
      expect(await list()).toEqual([]);
      // The list as the shared databases have it, with one name hidden by an admin.
      await db.insert(s.crmCustomerTypes).values([{ name: "MSME", sortOrder: 1 }, { name: "MCCIA member", sortOrder: 2 }, { name: "OEM", sortOrder: 3 }, { name: "TIER 2", sortOrder: 4, isActive: false }]);
      const before = await list();
      await db.execute(sql.raw(file));
      const after = await list();
      expect(after.slice(0, 4)).toEqual(before);
      expect(after.slice(4).map((t) => [t.name, t.isActive])).toEqual([["Tier 1", true]]);
      await db.execute(sql.raw(file));
      expect(await list()).toEqual(after);
    });
  });
});
