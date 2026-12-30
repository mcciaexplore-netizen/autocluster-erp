/**
 * CRM (Module 3), against a real database:
 * - the starting lists (customer types, tags, payment terms, two new sources) are added once and never come back after staff change them;
 * - companies: a name, valid GST / PIN, no duplicates (however it is spelled); contacts need a mobile AND an email, several of each;
 *   certificates need a number and sane dates; NDAs follow the shared -> signed flow, the customer's own NDA is just a document;
 * - the full enquiry form (strict): mobile and email, a department, a reason for "Other"; items; companies fill themselves in;
 *   "New Customer" turns into "Repeat Customer" from the second enquiry;
 * - ACDRI's stages are added once; stages can ask for GST, pending details, the NDA or how the customer confirmed;
 * - the Project board hook (start, move, outsourced steps); the same email can't be attached twice; follow-up reminders;
 * - a company or enquiry change lands in the Activity log with its reason, which the History pop-up reads.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { ensureFoundation, saveDeptPeople } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import { planActivity, reminderPeople } from "@/db/activity-writer";
import {
  createCompany,
  deleteCompany,
  clearContactMatch,
  deleteContact,
  markNdaSigned,
  mergeContact,
  recordNda,
  saveCertificate,
  saveContact,
  setCompanyGst,
  updateCompany,
} from "@/db/crm-company-writer";
import { attachEmailToLead, removeEmailFromLead } from "@/db/crm-email-writer";
import { closeProject, moveProject, reopenProject, setOutsourced, startProject, wonWithoutProject } from "@/db/crm-project-writer";
import { applyAcdriStages, mapStages, projectStagesInOrder, setStageAsks, setStageOwner } from "@/db/crm-stage-setup";
import { createLead, importLeads, moveLead, NeedsAnswers } from "@/db/lead-writer";
import { sendCertificateExpiryNotices } from "@/db/certificate-notices";
import { hrNotifications } from "@/db/schema-attendance";
import { getCompanyDetail } from "@/lib/crm-m3-data";
import { addDays, todayInIndia } from "@/lib/tickets";
import { mayOpenFile } from "@/lib/file-access";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { missingDetails } from "@/lib/crm/details-missing";
import { ACDRI_CRM_STAGES, ACDRI_PROJECT_STAGES } from "@/lib/crm/acdri-stages";
import type { InboxEmail } from "@/lib/crm/outlook";
import "@/lib/activity"; // makes the record histories also go to the Activity log (for a signed-in person)
import { setActorResolver } from "@/lib/auth/actor";
import { freshDemoData, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

// The page loaders (customer list) read the signed-in person and the database like the app does.
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it (some imports reach @/db before this file has made its database)
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const one = { name: "Meera Kulkarni", designation: "Purchase head", phones: [{ number: "98220 12345", kind: "MOBILE" as const }], emails: [{ email: "Meera@DemoLights.example" }] };

async function typeId(name: string) {
  return (await db.select().from(s.crmCustomerTypes).where(eq(s.crmCustomerTypes.name, name)))[0].id;
}
async function tagNamesOf(companyId: string) {
  const rows = await db
    .select({ name: s.crmCustomerTags.name })
    .from(s.crmCompanyTags)
    .innerJoin(s.crmCustomerTags, eq(s.crmCustomerTags.id, s.crmCompanyTags.tagId))
    .where(eq(s.crmCompanyTags.companyId, companyId));
  return rows.map((r) => r.name).sort();
}
async function crmFile(name = "nda-signed.pdf") {
  const [f] = await db.insert(s.files).values({ kind: "CRM", blobPath: `local/crm/${name}`, fileName: name, size: 1000, mime: "application/pdf" }).returning();
  return f.id;
}
/**
 * People made by the tests that hold an authority level or a department post. They are taken out of their roles afterwards, so the other tests
 * (who is the Quotation person, who heads a department) still count exactly the people they made themselves.
 */
const madePeople: string[] = [];
async function forgetPeople() {
  if (!madePeople.length) return;
  await db.delete(s.userRoles).where(inArray(s.userRoles.userId, madePeople));
  await db.delete(s.deptPeople).where(inArray(s.deptPeople.userId, madePeople));
  await db.delete(s.orgLeaders).where(inArray(s.orgLeaders.userId, madePeople));
  madePeople.length = 0;
}
/**
 * A record's history is copied to the Activity log only for a signed-in person (lib/activity.ts), and tests are nobody by default,
 * so a test that reads the Activity log signs someone in first. Call the returned function to sign them out.
 */
async function signedInForLog(name: string) {
  const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
  const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.com`, canSignIn: true }).returning({ id: s.appUsers.id });
  setActorResolver(async () => ({ userId: u.id, name, teamMemberId: m.id }));
  return () => setActorResolver(async () => null);
}
async function events(leadId: string) {
  return db.select().from(s.leadEvents).where(eq(s.leadEvents.leadId, leadId)).orderBy(s.leadEvents.id);
}
const stageByKey = async (key: string) => (await db.select().from(s.crmStages).where(eq(s.crmStages.key, key)))[0];
const stageByName = async (name: string) => (await db.select().from(s.crmStages).where(eq(s.crmStages.name, name)))[0];
const base = { title: "3D printing of 20 prototype parts", companyName: "Demo Auto Lights", contactName: "Meera Kulkarni", phone: "9822012345", email: "meera@demolights.example" };
const email = (id: string): InboxEmail => ({ id, subject: "Need a quote for moulds", fromName: "Rohan Test", fromEmail: "rohan@demoauto.example", receivedAt: "2026-12-10T05:00:00.000Z", preview: "Hello", body: "Hello, please quote.", hasAttachments: false, webLink: null });

describe.skipIf(skip)("CRM Module 3 (database)", () => {
  beforeAll(async () => {
    await freshDemoData(db);
  }, 180_000);
  afterAll(async () => {
    await pool.end();
  });

  describe("starting lists", () => {
    it("are added once, and what staff change or delete does not come back", async () => {
      await db.update(s.settings).set({ crmM3DefaultsAt: null }).where(eq(s.settings.id, 1));
      await db.execute(sql`truncate crm_customer_types, crm_customer_tags, crm_payment_terms cascade`);
      const first = await ensureCrmModule3Defaults(db);
      expect(first).toEqual(expect.arrayContaining(["customer types", "customer tags", "payment terms"]));
      const types = (await db.select().from(s.crmCustomerTypes)).map((t) => t.name);
      expect(types).toEqual(expect.arrayContaining(["MSME", "MCCIA member", "OEM"]));
      const tags = (await db.select().from(s.crmCustomerTags)).map((t) => t.name);
      expect(tags).toEqual(expect.arrayContaining(["New Customer", "Repeat Customer", "OEM", "Tier 1", "Tier 2", "Tier 3", "MNC", "PSU", "Government Company"]));
      const sources = (await db.select().from(s.crmSources)).map((x) => x.name);
      expect(sources).toEqual(expect.arrayContaining(["Startup", "ACDRI Incubatee"]));

      // Staff delete a type; running it again brings nothing back.
      await db.delete(s.crmCustomerTypes).where(eq(s.crmCustomerTypes.name, "OEM"));
      expect(await ensureCrmModule3Defaults(db)).toEqual([]);
      expect((await db.select().from(s.crmCustomerTypes)).map((t) => t.name)).not.toContain("OEM");
      await db.insert(s.crmCustomerTypes).values({ name: "OEM", sortOrder: 9 });
    });
  });

  describe("companies and contacts", () => {
    it("a company needs a name, and real GST, PAN and PIN code when they are given", async () => {
      await expect(createCompany(db, { name: "  " })).rejects.toThrow(/company name/);
      await expect(createCompany(db, { name: "Bad Pin Co", pincode: "4110" })).rejects.toThrow(/6 digits/);
      await expect(createCompany(db, { name: "Bad State Co", stateCode: "ZZ" })).rejects.toThrow(/state/);
      await expect(createCompany(db, { name: "Bad Gst Co", gstRegistered: true, gstin: "123" })).rejects.toThrow();
      await expect(createCompany(db, { name: "No Gst Co", gstRegistered: false, gstin: "27AABCU9603R1ZM" })).rejects.toThrow(/not registered/);
      await expect(createCompany(db, { name: "Bad Pan Co", pan: "123" })).rejects.toThrow(/PAN/);
      // Issue #77: the website and the Udyam number are checked like the PIN code and PAN, and nothing is saved when one is wrong.
      await expect(createCompany(db, { name: "J3 test Co JS link", pincode: "411001", website: "javascript:alert(document.domain)", udyamNo: "UDYAM-??" })).rejects.toThrow(/web address that starts with https/);
      await expect(createCompany(db, { name: "J3 test Co JS link", website: "https://www.acdri.org", udyamNo: "UDYAM-??" })).rejects.toThrow(/Udyam number should look like/);
      await expect(createCompany(db, { name: "J3 test Co mailto", website: "mailto:a@b.co" })).rejects.toThrow(/web address/);
      expect((await db.select({ id: s.crmCompanies.id }).from(s.crmCompanies).where(inArray(s.crmCompanies.name, ["J3 test Co JS link", "J3 test Co mailto"]))).length).toBe(0);
      const web = await createCompany(db, { name: "J3 test Co Web", website: "www.acdri.org", udyamNo: " udyam-mh-26-0123456 " });
      expect([web.website, web.udyamNo]).toEqual(["www.acdri.org", "UDYAM-MH-26-0123456"]);
      const ok = await createCompany(db, { name: "Demo Auto Lights Pvt Ltd", city: "Pune", pincode: "411019", gstRegistered: true, gstin: "27AABCU9603R1ZM", typeIds: [await typeId("MSME")] });
      expect(ok.gstin).toBe("27AABCU9603R1ZM");
    });

    it("the same company can't be added twice, however the name is spelled", async () => {
      await expect(createCompany(db, { name: "DEMO  auto lights pvt. ltd." })).rejects.toThrow(/already in the list/);
      await expect(createCompany(db, { name: "Demo Auto Lights" })).rejects.toThrow(/already in the list/);
    });

    it("a contact needs a mobile AND an email; it can have several of each; only one is the main contact", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Demo Auto Lights Pvt Ltd"));
      await expect(saveContact(db, co.id, null, { ...one, emails: [] })).rejects.toThrow(/email/);
      await expect(saveContact(db, co.id, null, { ...one, phones: [{ number: "022 2567 1234", kind: "OFFICE" as never }] })).rejects.toThrow(/mobile/);
      await expect(saveContact(db, co.id, null, { ...one, phones: [{ number: "12345", kind: "MOBILE" }] })).rejects.toThrow(/10 digits/);
      const a = await saveContact(db, co.id, null, { ...one, phones: [...one.phones, { number: "9922011111", kind: "MOBILE" }], emails: [...one.emails, { email: "purchase@demolights.example" }] });
      const b = await saveContact(db, co.id, null, { name: "Sunil Rao", designation: "MD", isSenior: true, isPrimary: true, phones: [{ number: "9811122233", kind: "MOBILE" }], emails: [{ email: "sunil@demolights.example" }] });
      const phones = await db.select().from(s.crmContactPhones).where(eq(s.crmContactPhones.contactId, a));
      const emails = await db.select().from(s.crmContactEmails).where(eq(s.crmContactEmails.contactId, a));
      expect(phones.map((p) => p.number)).toEqual(["9822012345", "9922011111"]);
      expect(emails.map((e) => e.email)).toEqual(["meera@demolights.example", "purchase@demolights.example"]); // written in lower case
      const people = await db.select().from(s.crmContacts).where(eq(s.crmContacts.companyId, co.id));
      expect(people.filter((p) => p.isPrimary).map((p) => p.id)).toEqual([b]);
      // Removing the main contact hands the role to the next one.
      await deleteContact(db, b, "Left the company");
      const after = await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, co.id), sql`deleted_at is null`));
      expect(after.map((p) => [p.id, p.isPrimary])).toEqual([[a, true]]);
    });

    it("GST can be noted later: registered needs a real number, not registered must have none", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Demo Auto Lights Pvt Ltd"));
      await expect(setCompanyGst(db, co.id, { registered: true, gstin: "abc" })).rejects.toThrow();
      await expect(setCompanyGst(db, co.id, { registered: false, gstin: "27AABCU9603R1ZM" })).rejects.toThrow(/not registered/);
      await setCompanyGst(db, co.id, { registered: false });
      expect((await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, co.id)))[0]).toMatchObject({ gstRegistered: false, gstin: null });
    });

    it("an edit or removal is written to the Activity log with its reason", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Demo Auto Lights Pvt Ltd"));
      const signOut = await signedInForLog("Log Tester One");
      try {
        await updateCompany(db, co.id, { name: "Demo Auto Lights Pvt Ltd", city: "Chakan" }, "City was wrong");
      } finally {
        signOut();
      }
      expect((await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, co.id)))[0].city).toBe("Chakan");
      const log = await db.execute<{ summary: string }>(sql`select summary from activity_log where entity_type = 'crm_company' and entity_id = ${co.id}`);
      expect(log.rows.some((r) => /City was wrong/.test(r.summary))).toBe(true);
    });
  });

  describe("certificates and NDAs", () => {
    it("a certificate needs MSME or MCCIA, a number, and an expiry that is not before the issue date", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Demo Auto Lights Pvt Ltd"));
      await expect(saveCertificate(db, co.id, null, { kind: "ISO", number: "1" })).rejects.toThrow(/MSME or MCCIA/);
      await expect(saveCertificate(db, co.id, null, { kind: "MSME", number: " " })).rejects.toThrow(/number/);
      await expect(saveCertificate(db, co.id, null, { kind: "MSME", number: "UDYAM-MH-01-0000001", issuedOn: "2026-05-01", expiresOn: "2026-01-01" })).rejects.toThrow(/before the issue/);
      const id = await saveCertificate(db, co.id, null, { kind: "MSME", number: "UDYAM-MH-01-0000001", issuedOn: "2025-05-01", expiresOn: "2027-04-30" });
      expect(id).toBeTruthy();
      expect(await db.select().from(s.crmCertificates).where(eq(s.crmCertificates.companyId, co.id))).toHaveLength(1);
    });

    it("ACDRI's NDA: shared first, then the signed copy; the customer's own NDA is only a document", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Demo Auto Lights Pvt Ltd"));
      await expect(recordNda(db, { companyId: co.id, kind: "ACDRI", status: "ATTACHED", fileId: await crmFile() })).rejects.toThrow(/shared first/);
      await expect(recordNda(db, { companyId: co.id, kind: "CUSTOMER", status: "SHARED" })).rejects.toThrow(/attach the document/);
      await expect(recordNda(db, { companyId: co.id, kind: "CUSTOMER", status: "ATTACHED" })).rejects.toThrow(/attach/);
      await expect(recordNda(db, { companyId: co.id, kind: "ACDRI", status: "SIGNED" })).rejects.toThrow(/signed copy/);
      const shared = await recordNda(db, { companyId: co.id, kind: "ACDRI", status: "SHARED" });
      expect(shared.status).toBe("SHARED");
      await expect(markNdaSigned(db, shared.id, { fileId: "00000000-0000-4000-8000-000000000000" })).rejects.toThrow(/upload it again/);
      await markNdaSigned(db, shared.id, { fileId: await crmFile(), signedOn: "2026-12-01" });
      expect((await db.select().from(s.crmNdas).where(eq(s.crmNdas.id, shared.id)))[0]).toMatchObject({ status: "SIGNED", signedOn: "2026-12-01" });
      const theirs = await recordNda(db, { companyId: co.id, kind: "CUSTOMER", status: "ATTACHED", fileId: await crmFile("their-nda.pdf") });
      await expect(markNdaSigned(db, theirs.id, { fileId: await crmFile() })).rejects.toThrow(/Only ACDRI/);
    });
  });

  describe("a company's NDA and certificate files (issue #28)", () => {
    /** A signed-in person like the file route sees them: real roles, departments and Organisation entries. */
    async function someone(name: string, roleNames: string[], opts: { depts?: string[]; allDepartments?: boolean; headOf?: string; assistantOf?: string; leader?: "AGM" | "MD" } = {}) {
      await ensureDefaultRoles(db);
      await ensureFoundation(db);
      const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
      const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.com`, canSignIn: true, allDepartments: !!opts.allDepartments }).returning({ id: s.appUsers.id });
      const defs = roleNames.map((n) => DEFAULT_ROLES.find((r) => r.name === n)!);
      for (const n of roleNames) await db.insert(s.userRoles).values({ userId: u.id, roleId: (await db.select().from(s.roles).where(eq(s.roles.name, n)))[0].id });
      for (const d of opts.depts ?? []) await db.insert(s.userDepartments).values({ userId: u.id, deptCode: d });
      if (opts.headOf) await db.insert(s.deptPeople).values({ deptCode: opts.headOf, userId: u.id, position: "HEAD" });
      if (opts.assistantOf) await db.insert(s.deptPeople).values({ deptCode: opts.assistantOf, userId: u.id, position: "ASSISTANT" });
      if (opts.leader) await db.insert(s.orgLeaders).values({ position: opts.leader, userId: u.id });
      const grants = buildGrants(
        defs.map((r) => ({ scopeOwnDepartments: !!r.scopeOwnDepartments, permissions: r.permissions })),
        { allDepartments: !!opts.allDepartments, departments: opts.depts ?? [] },
      );
      madePeople.push(u.id);
      return { id: u.id, grants, teamMemberId: m.id };
    }
    afterAll(forgetPeople);
    const docFiles = async () => {
      const lead = await createLead(db, { ...base, companyName: "Fileaccess Testing Pvt Ltd", contactName: "Test Person", phone: "9000000001", email: "test.person@fileaccess.example", title: "Rule check", deptCodes: ["RPT"] });
      const companyId = lead.companyId!;
      const cert = { id: await crmFile("msme.pdf") };
      await saveCertificate(db, companyId, null, { kind: "MSME", number: "TEST-0001", expiresOn: "2999-01-01", fileId: cert.id });
      const nda = { id: await crmFile("their-nda.pdf") };
      await recordNda(db, { companyId, kind: "CUSTOMER", status: "ATTACHED", fileId: nda.id });
      const attachment = { id: await crmFile("drawing.pdf") };
      await db.insert(s.leadFiles).values({ leadId: lead.id, fileId: attachment.id, label: "Drawing" });
      return { companyId, cert, nda, attachment, lead };
    };
    const opens = async (who: Awaited<ReturnType<typeof someone>>, fileId: string) => mayOpenFile(db, who, { id: fileId, kind: "CRM" });

    it("Customer Support, Quotation, AGM, MD, Admin, a named AGM and the department's HOD and Assistant Manager can open them", async () => {
      const f = await docFiles();
      const allowed: [string, Awaited<ReturnType<typeof someone>>][] = [
        ["Admin", await someone("Doc Admin", ["Admin"])],
        ["Level 1: Customer Support", await someone("Doc Support", ["Level 1: Customer Support"])],
        ["Level 2: Quotation", await someone("Doc Quote", ["Level 2: Quotation"])],
        ["Level 12: AGM", await someone("Doc Agm", ["Level 12: AGM"])],
        ["Level 13: MD", await someone("Doc Md", ["Level 13: MD"])],
        ["Level 10: Admin (with the CRM)", await someone("Doc Office Admin", ["Level 10: Admin", "Viewer"])],
        ["named MD in Organisation", await someone("Doc Named Md", ["Viewer"], { leader: "MD" })],
        ["HOD named for the enquiry's department", await someone("Doc Hod Named", ["HOD"], { depts: ["RPT"], headOf: "RPT" })],
        ["Assistant Manager named for it", await someone("Doc Am Named", ["Level 5: Assistant Manager"], { depts: ["RPT"], assistantOf: "RPT" })],
        ["Level 4 working in that department", await someone("Doc Hod Level", ["Level 4: HOD"], { depts: ["RPT"] })],
        ["Level 5 working in that department", await someone("Doc Am Level", ["Level 5: Assistant Manager"], { depts: ["RPT"] })],
        ["Level 4 with all departments", await someone("Doc Hod All", ["Level 4: HOD"], { allDepartments: true })],
      ];
      for (const [label, who] of allowed) {
        expect(await opens(who, f.cert.id), `${label}: certificate`).toBe(true);
        expect(await opens(who, f.nda.id), `${label}: NDA`).toBe(true);
      }
    });

    it("everyone else with the CRM is refused: Sales, Manager, Marketing, Viewer, HR, Level 3, Level 11, and an HOD of another department", async () => {
      const f = await docFiles();
      const refused: [string, Awaited<ReturnType<typeof someone>>][] = [
        ["Sales", await someone("Doc Sales", ["Sales"], { allDepartments: true })],
        ["Manager", await someone("Doc Manager", ["Manager"], { allDepartments: true })],
        ["Marketing", await someone("Doc Marketing", ["Marketing"], { allDepartments: true })],
        ["Viewer", await someone("Doc Viewer", ["Viewer"], { allDepartments: true })],
        ["HR", await someone("Doc Hr", ["HR"], { allDepartments: true })],
        ["Training coordinator", await someone("Doc Training", ["Training coordinator"], { allDepartments: true })],
        ["Level 3: ERP / Sales Order", await someone("Doc Sales Order", ["Level 3: ERP / Sales Order"])],
        ["Level 11: Finance", await someone("Doc Finance", ["Level 11: Finance"])],
        ["HOD of another department", await someone("Doc Hod Other", ["HOD"], { depts: ["RPL"], headOf: "RPL" })],
        ["Level 4 in another department", await someone("Doc Level Other", ["Level 4: HOD"], { depts: ["MET"] })],
        ["Level 5 with no department", await someone("Doc Am None", ["Level 5: Assistant Manager"])],
        ["Level 10 without the CRM", await someone("Doc Office Only", ["Level 10: Admin"])],
        ["someone with no CRM at all", await someone("Doc Planner", ["Planner"], { allDepartments: true })],
      ];
      for (const [label, who] of refused) {
        expect(await opens(who, f.cert.id), `${label}: certificate`).toBe(false);
        expect(await opens(who, f.nda.id), `${label}: NDA`).toBe(false);
      }
    });

    it("an enquiry's attachments still follow the enquiry, and ACDRI's blank NDA template stays open to the CRM", async () => {
      const f = await docFiles();
      const sales = await someone("Att Sales", ["Sales"], { allDepartments: true });
      const hodHere = await someone("Att Hod Here", ["HOD"], { depts: ["RPT"] });
      const hodElsewhere = await someone("Att Hod There", ["HOD"], { depts: ["RPL"] });
      const planner = await someone("Att Planner", ["Planner"], { allDepartments: true });
      expect(await opens(sales, f.attachment.id)).toBe(true);
      expect(await opens(hodHere, f.attachment.id)).toBe(true);
      expect(await opens(hodElsewhere, f.attachment.id)).toBe(false);
      expect(await opens(planner, f.attachment.id)).toBe(false);
      const tpl = await crmFile("acdri-nda-template.pdf");
      await db.update(s.settings).set({ ndaTemplateFileId: tpl }).where(eq(s.settings.id, 1));
      expect(await opens(sales, tpl)).toBe(true);
      expect(await opens(planner, tpl)).toBe(false);
    });

    it("a certificate that was also attached to an enquiry is still a company document; a company with no enquiry has no department HOD", async () => {
      const f = await docFiles();
      await db.insert(s.leadFiles).values({ leadId: f.lead.id, fileId: f.cert.id, label: "Certificate" });
      const sales = await someone("Both Sales", ["Sales"], { allDepartments: true });
      expect(await opens(sales, f.cert.id)).toBe(false);
      // A company that has no enquiry: only the people named for every company can open its files.
      const [lonely] = await db.insert(s.crmCompanies).values({ name: "Lonely Fileaccess Works" }).returning();
      const lonelyCert = await crmFile("lonely.pdf");
      await saveCertificate(db, lonely.id, null, { kind: "MCCIA", number: "TEST-0002", expiresOn: "2999-01-01", fileId: lonelyCert });
      const hod = await someone("Lonely Hod", ["HOD"], { depts: ["RPT"], headOf: "RPT" });
      const support = await someone("Lonely Support", ["Level 1: Customer Support"]);
      expect(await opens(hod, lonelyCert)).toBe(false);
      expect(await opens(support, lonelyCert)).toBe(true);
    });

    it("the company page shows a refused person that a copy is kept, but no link to it", async () => {
      const f = await docFiles();
      const asSales = await someone("Page Sales", ["Sales"], { allDepartments: true });
      const asSupport = await someone("Page Support", ["Level 1: Customer Support"]);
      const view = async (who: Awaited<ReturnType<typeof someone>>) => {
        current = { ...(who as unknown as CurrentUser), mustChangePassword: false, departments: [], allDepartments: true, roles: [] } as CurrentUser;
        return getCompanyDetail(f.companyId);
      };
      // The tests above made documents for this same company too (a company is found by its name), so look at all of them, not at the first one.
      const refusedView = await view(asSales);
      expect(refusedView?.certificates.length).toBeGreaterThan(0);
      for (const c of refusedView!.certificates) expect(c).toMatchObject({ fileId: null, fileLocked: true, fileName: null });
      expect(refusedView?.ndas.length).toBeGreaterThan(0);
      for (const n of refusedView!.ndas) expect(n).toMatchObject({ fileId: null, fileLocked: true });
      const allowedView = await view(asSupport);
      expect(allowedView?.certificates).toEqual(expect.arrayContaining([expect.objectContaining({ fileId: f.cert.id, fileLocked: false })]));
      expect(allowedView?.ndas).toEqual(expect.arrayContaining([expect.objectContaining({ fileId: f.nda.id, fileLocked: false })]));
      current = null;
    });
  });

  describe("a module that is switched off refuses its Settings pages' actions (issue #29)", () => {
    it("Settings > CRM and Settings > Quotations work only while their module is on, although settings.edit belongs to no module", async () => {
      const { allow } = await import("@/lib/auth/guard");
      const { addCrmListItem } = await import("@/lib/actions/crm-settings");
      const { saveCertificateAlertDaysAction } = await import("@/lib/actions/crm-setup");
      const admin = DEFAULT_ROLES.find((r) => r.name === "Admin")!;
      current = {
        id: "00000000-0000-4000-8000-0000000000aa",
        authUserId: "x",
        sessionId: "x",
        name: "Module Test Admin",
        email: "module.test@example.com",
        mobile: null,
        teamMemberId: "00000000-0000-4000-8000-0000000000bb",
        mustChangePassword: false,
        isDemo: false,
        allDepartments: true,
        departments: [],
        roles: [],
        grants: buildGrants([{ scopeOwnDepartments: false, permissions: admin.permissions }], { allDepartments: true, departments: [] }),
      } as CurrentUser;
      try {
        expect(await allow("settings.edit", { module: "crm" })).toMatchObject({ ok: true });
        await db.update(s.settings).set({ disabledModules: ["crm"] }).where(eq(s.settings.id, 1));
        const refused = await allow("settings.edit", { module: "crm" });
        expect(refused).toMatchObject({ ok: false });
        expect(!refused.ok && refused.message).toMatch(/CRM is switched off.*Settings > Modules/);
        // The actions themselves refuse too, and change nothing.
        expect(await addCrmListItem("sources", { name: "Added while the CRM is off" })).toMatchObject({ ok: false });
        expect(await saveCertificateAlertDaysAction(10)).toMatchObject({ ok: false });
        expect(await db.select().from(s.crmSources).where(eq(s.crmSources.name, "Added while the CRM is off"))).toHaveLength(0);
        // Another module's pages are not affected, and the stock lists belong to Inventory, not the CRM.
        expect(await allow("settings.edit", { module: "quotations" })).toMatchObject({ ok: true });
        expect(await allow("settings.edit", { module: "inventory" })).toMatchObject({ ok: true });
        await db.update(s.settings).set({ disabledModules: ["quotations"] }).where(eq(s.settings.id, 1));
        expect(await allow("settings.edit", { module: "quotations" })).toMatchObject({ ok: false });
        expect(await allow("settings.edit", { module: "crm" })).toMatchObject({ ok: true });
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
        expect(await addCrmListItem("sources", { name: "Added while the CRM is on" })).toMatchObject({ ok: true });
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
        current = null;
      }
    });
  });

  describe("a certificate about to run out (issue #25)", () => {
    const someoneAt = async (name: string, roleName: string) => {
      await ensureDefaultRoles(db);
      await ensureFoundation(db);
      const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
      const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.com`, canSignIn: true }).returning({ id: s.appUsers.id });
      await db.insert(s.userRoles).values({ userId: u.id, roleId: (await db.select().from(s.roles).where(eq(s.roles.name, roleName)))[0].id });
      madePeople.push(u.id);
      return u.id;
    };
    const noticesOf = (userId: string) => db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, userId), eq(hrNotifications.kind, "certificate")));
    afterAll(forgetPeople);

    it("makes no notice, and no error, when nobody holds Level 1 or Level 2 yet", async () => {
      await ensureDefaultRoles(db);
      await ensureFoundation(db);
      const now = new Date("2026-12-19T05:00:00Z");
      const co = (await createCompany(db, { name: "Cert Nobody Works" })).id;
      await saveCertificate(db, co, null, { kind: "MSME", number: "TEST-N", expiresOn: addDays(todayInIndia(now), 10) });
      expect(await sendCertificateExpiryNotices(db, now)).toEqual({ certificates: 1, notices: 0 });
    });

    it("tells Customer Support and the Quotation person once, 30 days before an MSME or MCCIA certificate runs out, and nobody else", async () => {
      const support = await someoneAt("Cert Support", "Level 1: Customer Support");
      const quote = await someoneAt("Cert Quote", "Level 2: Quotation");
      const sales = await someoneAt("Cert Sales", "Sales");
      const hod = await someoneAt("Cert Hod", "Level 4: HOD");
      const now = new Date("2026-12-20T05:00:00Z");
      const today = todayInIndia(now);
      const company = async (name: string) => (await createCompany(db, { name })).id;
      const a = await company("Cert Alpha Works");
      const b = await company("Cert Beta Works");
      const c = await company("Cert Gamma Works");
      const d = await company("Cert Delta Works");
      const e = await company("Cert Epsilon Works");
      const gone = await company("Cert Gone Works");
      // The company from the first test ("Cert Nobody Works", 9 days left) is also inside the period, so it is told now as well.
      const certA = await saveCertificate(db, a, null, { kind: "MSME", number: "TEST-A", expiresOn: addDays(today, 30) }); // exactly 30 days: told
      await saveCertificate(db, b, null, { kind: "MCCIA", number: "TEST-B", expiresOn: addDays(today, 31) }); // 31 days: not yet
      await saveCertificate(db, c, null, { kind: "MCCIA", number: "TEST-C", expiresOn: addDays(today, 5) }); // inside the period: told
      await saveCertificate(db, d, null, { kind: "MSME", number: "TEST-D", issuedOn: "2020-01-01", expiresOn: addDays(today, -1) }); // already run out: no "before" notice
      await saveCertificate(db, e, null, { kind: "MSME", number: "TEST-E" }); // no date
      await saveCertificate(db, gone, null, { kind: "MSME", number: "TEST-G", expiresOn: addDays(today, 3) });
      await deleteCompany(db, gone, "Removed for the test");

      const nobody = (await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Cert Nobody Works")))[0].id;
      const first = await sendCertificateExpiryNotices(db, now);
      expect(first).toEqual({ certificates: 3, notices: 6 }); // Nobody (9 days), Alpha (30) and Gamma (5), to two people each
      for (const who of [support, quote]) {
        const got = await noticesOf(who);
        expect(got.map((n) => n.link).sort()).toEqual([`/crm/companies/${a}`, `/crm/companies/${c}`, `/crm/companies/${nobody}`].sort());
        expect(got.find((n) => n.link === `/crm/companies/${a}`)?.title).toMatch(/Cert Alpha Works: the MSME certificate runs out in 30 days/);
        expect(got.find((n) => n.link === `/crm/companies/${c}`)?.title).toMatch(/MCCIA membership certificate runs out in 5 days/);
      }
      expect(await noticesOf(sales)).toHaveLength(0);
      expect(await noticesOf(hod)).toHaveLength(0);

      // The same day again: nothing new, however often the job runs.
      expect(await sendCertificateExpiryNotices(db, now)).toEqual({ certificates: 3, notices: 0 });

      // The next day Beta (31 days on the first day, 30 now) comes inside the period: it is told then, once.
      const day2 = new Date("2026-12-21T05:00:00Z");
      expect(await sendCertificateExpiryNotices(db, day2)).toEqual({ certificates: 4, notices: 2 });
      expect(await sendCertificateExpiryNotices(db, day2)).toEqual({ certificates: 4, notices: 0 });
      expect((await noticesOf(support)).map((n) => n.link)).toContain(`/crm/companies/${b}`);
      expect(await noticesOf(support)).toHaveLength(4);

      // A renewed certificate (a new date) is warned about again when its own time comes, but the same date never twice.
      await saveCertificate(db, a, certA, { kind: "MSME", number: "TEST-A", expiresOn: addDays(today, 400) });
      expect(await sendCertificateExpiryNotices(db, day2)).toEqual({ certificates: 3, notices: 0 });
      await saveCertificate(db, a, certA, { kind: "MSME", number: "TEST-A", expiresOn: addDays(today, 20) });
      expect(await sendCertificateExpiryNotices(db, day2)).toEqual({ certificates: 4, notices: 2 });
      expect(await sendCertificateExpiryNotices(db, day2)).toEqual({ certificates: 4, notices: 0 });
    });

    it("uses the number of days set in Settings > CRM", async () => {
      const now = new Date("2027-02-01T05:00:00Z");
      const today = todayInIndia(now);
      const near = (await createCompany(db, { name: "Cert Near Works" })).id;
      const far = (await createCompany(db, { name: "Cert Far Works" })).id;
      await saveCertificate(db, near, null, { kind: "MSME", number: "TEST-NEAR", expiresOn: addDays(today, 9) });
      await saveCertificate(db, far, null, { kind: "MSME", number: "TEST-FAR", expiresOn: addDays(today, 11) });
      await db.update(s.settings).set({ certificateAlertDays: 10 }).where(eq(s.settings.id, 1));
      try {
        const r = await sendCertificateExpiryNotices(db, now);
        expect(r).toEqual({ certificates: 1, notices: 2 }); // the one inside 10 days, to Customer Support and the Quotation person made above
      } finally {
        await db.update(s.settings).set({ certificateAlertDays: 30 }).where(eq(s.settings.id, 1));
      }
    });
  });

  describe("the enquiry form", () => {
    it("the full form needs a mobile AND an email, a department, and a reason when the source is Other", async () => {
      const [dept] = await db.select().from(s.departments).limit(1);
      const [other] = await db.select().from(s.crmSources).where(eq(s.crmSources.name, "Other"));
      const [web] = await db.select().from(s.crmSources).where(sql`${s.crmSources.name} <> 'Other'`).limit(1);
      const full = { ...base, strict: true, deptCodes: [dept.code], sourceId: web.id };
      await expect(createLead(db, { ...full, phone: null })).rejects.toThrow(/mobile/);
      await expect(createLead(db, { ...full, email: null })).rejects.toThrow(/email/);
      await expect(createLead(db, { ...full, deptCodes: [] })).rejects.toThrow(/department/);
      await expect(createLead(db, { ...full, sourceId: other.id })).rejects.toThrow();
      const ok = await createLead(db, { ...full, sourceId: other.id, sourceOtherReason: "Met at a trade fair" });
      expect(ok.sourceOtherReason).toBe("Met at a trade fair");
      // Quick add and the website keep working with less (strict is only the full form).
      await expect(createLead(db, { ...base, title: "Quick one", phone: null })).resolves.toBeTruthy();
    });

    it("the same company is found again, and the company list fills itself with contacts", async () => {
      const lights = await db.select().from(s.crmCompanies).where(sql`lower(name) like 'demo auto lights%'`);
      expect(lights).toHaveLength(1); // enquiries for "Demo Auto Lights" found the company added above, not a second one
      const leadsOfIt = await db.select().from(s.leads).where(eq(s.leads.companyId, lights[0].id));
      expect(leadsOfIt.length).toBeGreaterThanOrEqual(2);
    });

    it("several items for one enquiry, each for a department; a service must belong to its department", async () => {
      const depts = await db.select().from(s.departments).limit(2);
      const [svc] = await db.select().from(s.services).where(eq(s.services.deptCode, depts[0].code)).limit(1);
      const l = await createLead(db, { ...base, title: "Moulds and prototypes", items: [{ deptCode: depts[0].code, serviceId: svc.id, description: "20 parts", quantity: "20" }, { deptCode: depts[1].code, description: "Checking fixture" }] });
      const items = await db.select().from(s.crmLeadItems).where(eq(s.crmLeadItems.leadId, l.id));
      expect(items).toHaveLength(2);
      const codes = (await db.select().from(s.leadDepartments).where(eq(s.leadDepartments.leadId, l.id))).map((d) => d.deptCode).sort();
      expect(codes).toEqual([depts[0].code, depts[1].code].sort());
      await expect(createLead(db, { ...base, title: "Wrong service", items: [{ deptCode: depts[1].code, serviceId: svc.id }] })).rejects.toThrow(/does not belong/);
      await expect(createLead(db, { ...base, title: "No department", items: [{ deptCode: "" }] })).rejects.toThrow(/choose the department/);
    });

    it("an enquiry date can't be in the future", async () => {
      await expect(createLead(db, { ...base, title: "Tomorrow", enquiryDate: "2999-01-01" })).rejects.toThrow(/future/);
    });

    it("'New Customer' becomes 'Repeat Customer' from the second enquiry", async () => {
      const company = await createCompany(db, { name: "Demo Precision Moulds" });
      await createLead(db, { ...base, companyName: "Demo Precision Moulds", title: "First job", companyId: company.id });
      expect(await tagNamesOf(company.id)).toEqual(["New Customer"]);
      await createLead(db, { ...base, companyName: "Demo Precision Moulds", title: "Second job", companyId: company.id });
      expect(await tagNamesOf(company.id)).toEqual(["Repeat Customer"]);
    });

    it("removing a company keeps its enquiries, with their own copy of the details", async () => {
      const company = await createCompany(db, { name: "Short Lived Tools" });
      const l = await createLead(db, { ...base, companyName: "Short Lived Tools", title: "Job", companyId: company.id });
      await deleteCompany(db, company.id, "Added by mistake");
      const [after] = await db.select().from(s.leads).where(eq(s.leads.id, l.id));
      expect(after.companyName).toBe("Short Lived Tools");
      expect(after.companyId).toBeNull();
    });
  });

  describe("ACDRI's stages", () => {
    it("are added once, and adding them deletes nothing and moves nothing; running it again adds nothing; the 14 enquiry stages and 27 project steps (and extras) are there", async () => {
      const before = await db.select({ id: s.crmStages.id, name: s.crmStages.name }).from(s.crmStages);
      const enquiriesBefore = await db.select({ id: s.leads.id, stageId: s.leads.stageId }).from(s.leads);
      const first = await applyAcdriStages(db);
      expect(first.crmAdded).toBeGreaterThan(0);
      expect(first.projectAdded).toBeGreaterThan(0);
      // Every stage that was there is still there, and every enquiry is still in the stage it was in.
      const after = await db.select({ id: s.crmStages.id }).from(s.crmStages);
      for (const b of before) expect(after.map((a) => a.id), b.name).toContain(b.id);
      const enquiriesAfter = await db.select({ id: s.leads.id, stageId: s.leads.stageId }).from(s.leads);
      expect(enquiriesAfter.sort((a, b) => a.id.localeCompare(b.id))).toEqual(enquiriesBefore.sort((a, b) => a.id.localeCompare(b.id)));
      const again = await applyAcdriStages(db);
      expect(again).toEqual({ crmAdded: 0, projectAdded: 0, adopted: 0, asksFixed: 0 });
      const keys = (await db.select({ key: s.crmStages.key }).from(s.crmStages)).map((x) => x.key).filter(Boolean);
      for (const st of ACDRI_CRM_STAGES) expect(keys, st.key).toContain(st.key);
      const project = await projectStagesInOrder(db);
      expect(project).toHaveLength(ACDRI_PROJECT_STAGES.length);
      // The two closing stages are still last, whatever was added before them.
      const all = await db.select().from(s.crmStages).orderBy(s.crmStages.sortOrder);
      expect(all.at(-1)?.type).not.toBe("OPEN");
    });

    /** Puts back any enquiry that a test left in these stages, so the stage can be deleted. */
    const emptyStages = async (...keys: string[]) => {
      const rows = await db.select({ id: s.crmStages.id }).from(s.crmStages).where(inArray(s.crmStages.key, keys));
      if (rows.length) await db.update(s.leads).set({ stageId: (await stageByKey("enquiry_generation")).id }).where(inArray(s.leads.stageId, rows.map((r) => r.id)));
    };

    it("Contacted, \"NDA, if required\" and \"Test Request Form\" are three stages after Enquiry Generation; Contacted asks GST and what is pending, the NDA stage offers the NDA (issues #23, #99)", async () => {
      await applyAcdriStages(db);
      const keyed = (await db.select().from(s.crmStages).orderBy(s.crmStages.sortOrder)).filter((x) => x.key && ACDRI_CRM_STAGES.some((d) => d.key === x.key));
      expect(keyed.map((x) => x.key)).toEqual(ACDRI_CRM_STAGES.map((d) => d.key));
      expect(keyed).toHaveLength(15);
      expect(keyed.slice(0, 5).map((x) => x.key)).toEqual(["enquiry_generation", "contacted", "nda", "test_request_form", "feasibility"]);
      // The NDA and the Test Request Form are stages of their own, with ACDRI's names.
      expect((await stageByKey("nda")).name).toBe("NDA, if required");
      expect((await stageByKey("test_request_form")).name).toBe("Test Request Form");
      expect(await stageByKey("nda")).toMatchObject({ asks: ["nda"], ownerLevel: 1, probability: 10, color: "grey" });
      expect(await stageByKey("test_request_form")).toMatchObject({ asks: [], ownerLevel: 1, probability: 15, color: "grey" });
      const contacted = await stageByKey("contacted");
      expect(contacted).toMatchObject({ name: expect.stringMatching(/^Contacted/), asks: ["gst", "pending"], ownerLevel: 1 });
      const lead = await createLead(db, { ...base, companyName: "Contacted Check Works", contactName: "Test Person", phone: "9000000003", email: "test.person@contacted.example", title: "Contacted check" });
      let caught: unknown;
      try {
        await moveLead(db, lead.id, contacted.id);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(NeedsAnswers);
      expect((caught as NeedsAnswers).needs.sort()).toEqual(["gst", "pending"]);
      // Not registered and no state known: refused in plain words, and nothing moves (Issue #130).
      await expect(moveLead(db, lead.id, contacted.id, { gst: { registered: false }, pending: "Drawings" })).rejects.toThrow(/customer's state/);
      await expect(moveLead(db, lead.id, contacted.id, { gst: { registered: false, stateCode: "99" }, pending: "Drawings" })).rejects.toThrow(/state from the list/);
      const moved = await moveLead(db, lead.id, contacted.id, { gst: { registered: false, stateCode: "24" }, pending: "Drawings" });
      const [noGst] = await db.select().from(s.crmCompanies).innerJoin(s.leads, eq(s.leads.companyId, s.crmCompanies.id)).where(eq(s.leads.id, lead.id));
      expect(noGst.crm_companies).toMatchObject({ gstRegistered: false, stateCode: "24" });
      // A company marked unregistered earlier, with no state: the stage asks again.
      await db.update(s.crmCompanies).set({ stateCode: null }).where(eq(s.crmCompanies.id, noGst.crm_companies.id));
      const again = await createLead(db, { ...base, companyId: noGst.crm_companies.id, companyName: "Contacted Check Works", contactName: "Test Person", phone: "9000000003", email: "test.person@contacted.example", title: "Contacted check two" });
      await expect(moveLead(db, again.id, contacted.id, { pending: "Drawings" })).rejects.toMatchObject({ needs: ["gst"], prefill: { gstRegistered: false, stateCode: null, outsideIndia: false } });
      // Another country: no Indian state to ask.
      await db.update(s.crmCompanies).set({ country: "Germany" }).where(eq(s.crmCompanies.id, noGst.crm_companies.id));
      expect((await moveLead(db, again.id, contacted.id, { gst: { registered: false }, pending: "Drawings" })).changed).toBe(true);
      await db.update(s.crmCompanies).set({ country: "India", stateCode: "24" }).where(eq(s.crmCompanies.id, noGst.crm_companies.id));
      // A GST number fills the state only when there is none: a state somebody chose stays.
      await setCompanyGst(db, noGst.crm_companies.id, { registered: true, gstin: "27AABCU9603R1ZM" });
      expect((await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, noGst.crm_companies.id)))[0].stateCode).toBe("24");
      await moveLead(db, again.id, lead.stageId);
      expect(moved.changed).toBe(true);
      expect((await db.select().from(s.leads).where(eq(s.leads.id, lead.id)))[0].stageId).toBe(contacted.id);
      // Moving on to the NDA stage asks nothing that blocks (the NDA is only offered), and to the Test Request Form stage nothing at all.
      const nda = await stageByKey("nda");
      expect((await moveLead(db, lead.id, nda.id)).changed).toBe(true);
      expect((await moveLead(db, lead.id, (await stageByKey("test_request_form")).id)).changed).toBe(true);
      await emptyStages("nda", "test_request_form");
    });

    it("on a database that already went through the mapping, Add ACDRI's stages places \"NDA, if required\" and \"Test Request Form\" right after Contacted, sets Contacted to GST + pending, and moves nothing else (issue #99)", async () => {
      await applyAcdriStages(db);
      await emptyStages("nda", "test_request_form");
      await db.delete(s.crmStages).where(inArray(s.crmStages.key, ["nda", "test_request_form"]));
      // The list as live has it after the mapping: Contacted still asks the old three.
      await db.update(s.crmStages).set({ asks: ["gst", "pending", "nda"] }).where(eq(s.crmStages.key, "contacted"));
      const snapshot = async () => (await db.select().from(s.crmStages).orderBy(s.crmStages.sortOrder)).filter((x) => x.key !== "nda" && x.key !== "test_request_form");
      const before = await snapshot();
      const r = await applyAcdriStages(db);
      expect(r).toEqual({ crmAdded: 2, projectAdded: 0, adopted: 0, asksFixed: 1 });
      const all = await db.select().from(s.crmStages).orderBy(s.crmStages.sortOrder);
      const keys = all.map((x) => x.key).filter(Boolean);
      expect(keys.slice(0, 5)).toEqual(["enquiry_generation", "contacted", "nda", "test_request_form", "feasibility"]);
      expect(all.at(-1)?.type).toBe("LOST");
      expect(all.at(-2)?.type).toBe("WON");
      expect((await stageByKey("contacted")).asks).toEqual(["gst", "pending"]);
      expect((await stageByKey("nda")).asks).toEqual(["nda"]);
      // Nothing else was renamed, recoloured, given another owner or moved relative to the others.
      const after = (await snapshot()).map((x) => ({ id: x.id, name: x.name, color: x.color, ownerLevel: x.ownerLevel, probability: x.probability }));
      expect(after).toEqual(before.map((x) => ({ id: x.id, name: x.name, color: x.color, ownerLevel: x.ownerLevel, probability: x.probability })));
      expect(await applyAcdriStages(db)).toEqual({ crmAdded: 0, projectAdded: 0, adopted: 0, asksFixed: 0 });
    });

    it("a Contacted or NDA stage that still asks the old three now asks what ACDRI's list says, and a stage staff set differently is left alone (issue #99)", async () => {
      await applyAcdriStages(db);
      await db.update(s.crmStages).set({ asks: ["gst", "pending", "nda"] }).where(inArray(s.crmStages.key, ["contacted", "nda"]));
      expect(await applyAcdriStages(db)).toEqual({ crmAdded: 0, projectAdded: 0, adopted: 0, asksFixed: 2 });
      expect((await stageByKey("contacted")).asks).toEqual(["gst", "pending"]);
      expect((await stageByKey("nda")).asks).toEqual(["nda"]);
      // Staff chose their own: pressing the button again changes nothing.
      await db.update(s.crmStages).set({ asks: ["gst"] }).where(eq(s.crmStages.key, "contacted"));
      await db.update(s.crmStages).set({ asks: ["gst", "nda"] }).where(eq(s.crmStages.key, "nda"));
      expect(await applyAcdriStages(db)).toEqual({ crmAdded: 0, projectAdded: 0, adopted: 0, asksFixed: 0 });
      expect((await stageByKey("contacted")).asks).toEqual(["gst"]);
      expect((await stageByKey("nda")).asks).toEqual(["gst", "nda"]);
      await db.update(s.crmStages).set({ asks: ["gst", "pending"] }).where(eq(s.crmStages.key, "contacted"));
      await db.update(s.crmStages).set({ asks: ["nda"] }).where(eq(s.crmStages.key, "nda"));
    });

    it("a stage added by hand with exactly ACDRI's name and no key is adopted, not copied: it gets the key and keeps its name, colour, owner and place (issue #99)", async () => {
      await applyAcdriStages(db);
      await emptyStages("nda", "test_request_form");
      await db.delete(s.crmStages).where(inArray(s.crmStages.key, ["nda", "test_request_form"]));
      const contacted = await stageByKey("contacted");
      const [mine] = await db.insert(s.crmStages).values({ name: "NDA, if required", color: "blue", type: "OPEN", probability: 12, ownerLevel: 5, sortOrder: contacted.sortOrder, asks: [] }).returning();
      const [mine2] = await db.insert(s.crmStages).values({ name: "Test Request Form", color: "amber", type: "OPEN", probability: 17, ownerLevel: 6, sortOrder: contacted.sortOrder, asks: [] }).returning();
      const total = (await db.select().from(s.crmStages)).length;
      const r = await applyAcdriStages(db);
      expect(r).toEqual({ crmAdded: 0, projectAdded: 0, adopted: 2, asksFixed: 0 });
      expect((await db.select().from(s.crmStages)).length, "no copy was added").toBe(total);
      const nda = await stageByKey("nda");
      const trf = await stageByKey("test_request_form");
      expect(nda).toMatchObject({ id: mine.id, name: "NDA, if required", color: "blue", ownerLevel: 5, probability: 12, asks: ["nda"] });
      expect(trf).toMatchObject({ id: mine2.id, name: "Test Request Form", color: "amber", ownerLevel: 6, probability: 17, asks: [] });
      expect((await db.select({ name: s.crmStages.name }).from(s.crmStages)).map((x) => x.name).filter((n) => /^(NDA, if required|Test Request Form)/.test(n)).sort()).toEqual(["NDA, if required", "Test Request Form"]);
      expect(await applyAcdriStages(db)).toEqual({ crmAdded: 0, projectAdded: 0, adopted: 0, asksFixed: 0 });
      expect((await db.select().from(s.crmStages).orderBy(s.crmStages.sortOrder)).map((x) => x.key).filter(Boolean).slice(0, 5)).toEqual(["enquiry_generation", "contacted", "nda", "test_request_form", "feasibility"]);
      // Back to the list the other tests expect.
      await db.update(s.crmStages).set({ name: "NDA, if required", color: "grey", ownerLevel: 1, probability: 10 }).where(eq(s.crmStages.id, nda.id));
      await db.update(s.crmStages).set({ color: "grey", ownerLevel: 1, probability: 15 }).where(eq(s.crmStages.id, trf.id));
    });

    it("on a database that already has the other ACDRI stages, Add ACDRI's stages puts Contacted right after Enquiry Generation, and the mapping gives it the plain name (issue #23)", async () => {
      await applyAcdriStages(db);
      // Take Contacted away again, and put an old stage called Contacted (with an enquiry) on the board, as a database from before this fix has it.
      const mine = await stageByKey("contacted");
      await db.update(s.leads).set({ stageId: (await stageByKey("enquiry_generation")).id }).where(eq(s.leads.stageId, mine.id));
      await db.delete(s.crmStages).where(eq(s.crmStages.id, mine.id));
      const [old] = await db.insert(s.crmStages).values({ name: "Contacted", color: "grey", type: "OPEN", probability: 5, sortOrder: 1 }).returning();
      const lead = await createLead(db, { ...base, companyName: "Contacted Old Works", contactName: "Test Person", phone: "9000000004", email: "test.person@oldcontacted.example", title: "Old Contacted", stageId: old.id });
      const added = await applyAcdriStages(db);
      expect(added).toEqual({ crmAdded: 1, projectAdded: 0, adopted: 0, asksFixed: 0 });
      const order = (await db.select().from(s.crmStages).orderBy(s.crmStages.sortOrder)).filter((x) => x.key).map((x) => x.key);
      expect(order.slice(0, 3)).toEqual(["enquiry_generation", "contacted", expect.anything()]);
      const fresh = await stageByKey("contacted");
      expect(fresh.name).toBe("Contacted (ACDRI)"); // the old stage still holds the plain name
      // The mapping screen moves the old stage's enquiry; the new stage then takes the plain name.
      const r = await mapStages(db, [{ fromId: old.id, toId: fresh.id, expected: 1 }]);
      expect(r).toEqual({ moved: 1, removed: ["Contacted"] });
      expect((await stageByKey("contacted")).name).toBe("Contacted");
      expect((await db.select().from(s.leads).where(eq(s.leads.id, lead.id)))[0].stageId).toBe(fresh.id);
      expect((await events(lead.id)).filter((e) => e.type === "STAGE").map((e) => e.message)).toContain("Moved from Contacted to Contacted (ACDRI's stages were put in place)");
    });

    describe("the mapping screen (issue #27)", () => {
      const countIn = async (stageId: string) => (await db.select({ n: sql<number>`count(*)::int` }).from(s.leads).where(eq(s.leads.stageId, stageId)))[0].n;
      const mk = async (name: string) => (await db.insert(s.crmStages).values({ name, color: "grey", type: "OPEN", probability: 5, sortOrder: 5 }).returning())[0];

      it("moves the enquiries of an old stage to the chosen stage, with a History line each, and removes the old stage only once it is empty", async () => {
        const old = await mk("Old Starter Stage");
        const target = await stageByKey("enquiry_generation");
        const a = await createLead(db, { ...base, title: "Map one", stageId: old.id });
        const b = await createLead(db, { ...base, title: "Map two", stageId: old.id });
        const res = await mapStages(db, [{ fromId: old.id, toId: target.id, expected: 2 }]);
        expect(res).toEqual({ moved: 2, removed: ["Old Starter Stage"] });
        expect((await db.select().from(s.crmStages).where(eq(s.crmStages.id, old.id))).length).toBe(0);
        for (const l of [a, b]) {
          const now = (await db.select().from(s.leads).where(eq(s.leads.id, l.id)))[0];
          expect(now.stageId).toBe(target.id);
          const ev = await db.select().from(s.leadEvents).where(and(eq(s.leadEvents.leadId, l.id), eq(s.leadEvents.type, "STAGE")));
          expect(ev.some((e) => /Moved from Old Starter Stage to/.test(e.message))).toBe(true);
        }
      });

      it("refuses, and changes nothing, when the number of enquiries is not the number that was shown", async () => {
        const old = await mk("Busy Starter Stage");
        const target = await stageByKey("enquiry_generation");
        await createLead(db, { ...base, title: "Late arrival", stageId: old.id });
        await expect(mapStages(db, [{ fromId: old.id, toId: target.id, expected: 0 }])).rejects.toThrow(/had 0 enquiries when you looked and has 1 now. Nothing was changed/);
        expect(await countIn(old.id)).toBe(1);
        expect((await db.select().from(s.crmStages).where(eq(s.crmStages.id, old.id))).length).toBe(1);
      });

      it("never maps an ACDRI stage, Won or Lost, nor onto a stage that is itself being replaced, nor onto Won or Lost", async () => {
        const old = await mk("Another Starter");
        const other = await mk("Second Starter");
        const won = (await db.select().from(s.crmStages).where(eq(s.crmStages.type, "WON")))[0];
        const target = await stageByKey("enquiry_generation");
        await expect(mapStages(db, [{ fromId: target.id, toId: old.id, expected: await countIn(target.id) }])).rejects.toThrow(/ACDRI's stages, or Won or Lost/);
        await expect(mapStages(db, [{ fromId: won.id, toId: target.id, expected: 0 }])).rejects.toThrow(/ACDRI's stages, or Won or Lost/);
        await expect(mapStages(db, [{ fromId: old.id, toId: won.id, expected: 0 }])).rejects.toThrow(/open stage/);
        await expect(mapStages(db, [{ fromId: old.id, toId: other.id, expected: 0 }, { fromId: other.id, toId: target.id, expected: 0 }])).rejects.toThrow(/itself being replaced/);
        await expect(mapStages(db, [])).rejects.toThrow(/at least one/);
        expect((await db.select().from(s.crmStages).where(eq(s.crmStages.id, old.id))).length).toBe(1);
      });

      it("a stage that still holds an enquiry that was deleted (and could be restored) keeps its place until that is moved too", async () => {
        const old = await mk("Has A Deleted One");
        const target = await stageByKey("enquiry_generation");
        const gone = await createLead(db, { ...base, title: "Deleted but restorable", stageId: old.id });
        await db.update(s.leads).set({ deletedAt: new Date() }).where(eq(s.leads.id, gone.id));
        const res = await mapStages(db, [{ fromId: old.id, toId: target.id, expected: 0 }]);
        expect(res.removed).toEqual(["Has A Deleted One"]); // moved with the rest, so the stage is empty and can go
        expect((await db.select().from(s.leads).where(eq(s.leads.id, gone.id)))[0].stageId).toBe(target.id);
      });

      it("the stage the quotation move points at follows the enquiries", async () => {
        const old = await mk("Quote Target Starter");
        const target = await stageByKey("quotation");
        await db.update(s.settings).set({ quoteCreatedMoveToStageId: old.id }).where(eq(s.settings.id, 1));
        await mapStages(db, [{ fromId: old.id, toId: target.id, expected: 0 }]);
        expect((await db.select().from(s.settings).where(eq(s.settings.id, 1)))[0].quoteCreatedMoveToStageId).toBe(target.id);
      });
    });

    it("an owner can be a level or a person, only a real level (1 to 13)", async () => {
      const st = await stageByKey(ACDRI_CRM_STAGES[1].key);
      await expect(setStageOwner(db, st.id, { level: 99, userId: null })).rejects.toThrow(/authority levels/);
      await setStageOwner(db, st.id, { level: 2, userId: null });
      expect((await stageByKey(ACDRI_CRM_STAGES[1].key)).ownerLevel).toBe(2);
    });
  });

  describe("a stage that asks something", () => {
    it("asks for GST and pending details before moving; once answered, they are saved and the move goes through", async () => {
      const target = await stageByName("Negotiation");
      await setStageAsks(db, target.id, ["gst", "pending"]);
      const l = await createLead(db, { ...base, companyName: "Sample Tooling", title: "Fixtures" });
      let caught: unknown;
      try {
        await moveLead(db, l.id, target.id);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(NeedsAnswers);
      expect((caught as NeedsAnswers).needs.sort()).toEqual(["gst", "pending"]);
      expect((await db.select().from(s.leads).where(eq(s.leads.id, l.id)))[0].stageId).not.toBe(target.id);
      await expect(moveLead(db, l.id, target.id, { gst: { registered: true, gstin: "bad" }, pending: "Drawings" })).rejects.toThrow();
      const r = await moveLead(db, l.id, target.id, { gst: { registered: false, stateCode: "27" }, pending: "Drawings and the sample part" });
      expect(r.changed).toBe(true);
      const [after] = await db.select().from(s.leads).where(eq(s.leads.id, l.id));
      expect(after.pendingDetails).toBe("Drawings and the sample part");
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, after.companyId!));
      expect(co.gstRegistered).toBe(false);
      await setStageAsks(db, target.id, []);
    });

    it("an order confirmation records how the customer confirmed (PO, email or advance) with a few words", async () => {
      const won = (await db.select().from(s.crmStages).where(eq(s.crmStages.type, "WON")))[0];
      await setStageAsks(db, won.id, ["confirmation"]);
      const l = await createLead(db, { ...base, title: "Order" });
      await expect(moveLead(db, l.id, won.id)).rejects.toBeInstanceOf(NeedsAnswers);
      await expect(moveLead(db, l.id, won.id, { confirmation: { kind: "SMS", note: "PO 4500123 dated 2 Dec" } })).rejects.toThrow(/PO, email or advance/);
      await expect(moveLead(db, l.id, won.id, { confirmation: { kind: "PO", note: "ok" } })).rejects.toThrow(/few words/);
      await moveLead(db, l.id, won.id, { confirmation: { kind: "PO", note: "PO 4500123 dated 2 Dec" } });
      const [after] = await db.select().from(s.leads).where(eq(s.leads.id, l.id));
      expect(after).toMatchObject({ confirmationKind: "PO", confirmationNote: "PO 4500123 dated 2 Dec" });
      expect(after.confirmedAt).toBeTruthy();
      expect((await events(l.id)).map((e) => e.type)).toContain("CONFIRMED");
      await setStageAsks(db, won.id, []);
    });

    it("Lost always needs a reason", async () => {
      const lost = (await db.select().from(s.crmStages).where(eq(s.crmStages.type, "LOST")))[0];
      const l = await createLead(db, { ...base, title: "Will be lost" });
      await expect(moveLead(db, l.id, lost.id)).rejects.toThrow(/why the enquiry was lost/);
    });
  });

  describe("the Project board hook", () => {
    it("only a won enquiry starts a project, once; in-house jobs stay off the outsourced-only steps", async () => {
      const won = (await db.select().from(s.crmStages).where(eq(s.crmStages.type, "WON")))[0];
      const l = await createLead(db, { ...base, title: "Project job" });
      await expect(startProject(db, l.id)).rejects.toThrow(/only when the enquiry is won/);
      await moveLead(db, l.id, won.id);
      const started = await startProject(db, l.id);
      await expect(startProject(db, l.id)).rejects.toThrow(/already started/);
      const steps = await projectStagesInOrder(db);
      const only = steps.find((x) => x.path === "OUTSOURCED")!;
      expect(steps.find((x) => x.id === started.stageId)!.path).toBe("ALL");
      await expect(moveProject(db, l.id, only.id)).rejects.toThrow(/only for outsourced/);
      await setOutsourced(db, l.id, true);
      await expect(moveProject(db, l.id, only.id)).resolves.toMatchObject({ changed: true });
      await closeProject(db, l.id);
      await expect(moveProject(db, l.id, steps[0].id)).rejects.toThrow(/closed/);
      await reopenProject(db, l.id);
      expect((await wonWithoutProject(db)).map((x) => x.id)).not.toContain(l.id);
      expect((await events(l.id)).filter((e) => e.type === "PROJECT").length).toBeGreaterThanOrEqual(3);
    });
  });

  describe("emails and reminders", () => {
    it("an email can be attached to one enquiry only, and can be removed again", async () => {
      const a = await createLead(db, { ...base, title: "Email one" });
      const b = await createLead(db, { ...base, title: "Email two" });
      const row = await attachEmailToLead(db, a.id, email("AAMkAD-demo-1"));
      await expect(attachEmailToLead(db, b.id, email("AAMkAD-demo-1"))).rejects.toThrow(/already attached to enquiry/);
      expect((await events(a.id)).map((e) => e.type)).toContain("EMAIL_ATTACHED");
      await removeEmailFromLead(db, row.id, "Attached to the wrong enquiry");
      expect((await events(a.id)).find((e) => e.type === "EMAIL_REMOVED")?.message).toContain("Attached to the wrong enquiry");
      await expect(attachEmailToLead(db, b.id, email("AAMkAD-demo-1"))).resolves.toBeTruthy();
    });

    it("a follow-up with 'remind others' also reminds the quotation person and the department head, never twice", async () => {
      await ensureDefaultRoles(db);
      await ensureFoundation(db);
      const mk = async (name: string) => {
        const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
        const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.com`, canSignIn: true }).returning({ id: s.appUsers.id });
        return { member: m.id, user: u.id };
      };
      const head = await mk("Reminder Head");
      const quote = await mk("Reminder Quote");
      const owner = await mk("Reminder Owner");
      const [lvl2] = await db.select().from(s.roles).where(eq(s.roles.authorityLevel, 2));
      await db.insert(s.userRoles).values({ userId: quote.user, roleId: lvl2.id });
      await saveDeptPeople(db, "RPT", { head: head.user, assistants: [] });
      const l = await createLead(db, { ...base, title: "Follow-up job", deptCodes: ["RPT"], assignedTo: owner.member });
      const who = await db.transaction((tx) => reminderPeople(tx, l.id));
      expect(who.map((w) => [w.memberId, w.why]).sort()).toEqual([[head.member, "HOD"], [quote.member, "quotation"]].sort());
      await planActivity(db, { leadId: l.id, type: "FOLLOW_UP", dueDate: "2999-01-01", note: "Call about drawings", remindOthers: true });
      const planned = await db.select().from(s.crmActivities).where(eq(s.crmActivities.leadId, l.id));
      expect(planned.map((p) => p.assignedTo).sort()).toEqual([owner.member, head.member, quote.member].sort());
      expect(planned.filter((p) => /^Reminder \(/.test(p.note ?? ""))).toHaveLength(2);
      // #132: a second follow-up on the same day adds nothing for people who already have one; the HOD's own takes the place of their reminder.
      await planActivity(db, { leadId: l.id, type: "FOLLOW_UP", dueDate: "2999-01-01", note: "Ask for the PO", assignedTo: head.member, remindOthers: true });
      const after = await db.select().from(s.crmActivities).where(eq(s.crmActivities.leadId, l.id));
      expect(after.map((p) => p.assignedTo).sort()).toEqual([owner.member, head.member, quote.member].sort());
      expect(after.find((p) => p.assignedTo === head.member)?.note).toBe("Ask for the PO");
      await expect(planActivity(db, { leadId: l.id, type: "FOLLOW_UP", dueDate: "2999-01-01", assignedTo: head.member })).rejects.toThrow(/already has a follow-up on this enquiry/);
      // Two planned at the same moment still leave one entry each; another day makes its own reminders.
      await Promise.all([head.member, quote.member].map((m) => planActivity(db, { leadId: l.id, type: "FOLLOW_UP", dueDate: "2999-02-01", assignedTo: m, remindOthers: true })));
      const next = (await db.select().from(s.crmActivities).where(eq(s.crmActivities.leadId, l.id))).filter((p) => p.dueDate === "2999-02-01");
      expect(next.map((p) => p.assignedTo).sort()).toEqual([head.member, quote.member].sort());
      // A plain follow-up (no tick), or any other kind of activity, reminds nobody.
      const plain = await createLead(db, { ...base, title: "Plain follow-up", deptCodes: ["RPT"], assignedTo: owner.member });
      await planActivity(db, { leadId: plain.id, type: "FOLLOW_UP", dueDate: "2999-01-01" });
      await planActivity(db, { leadId: plain.id, type: "CALL", dueDate: "2999-01-01", remindOthers: true });
      expect(await db.select().from(s.crmActivities).where(eq(s.crmActivities.leadId, plain.id))).toHaveLength(2);
    });
  });

  describe("quick add, the website and imports", () => {
    it("quick add by staff needs a mobile AND an email, and nothing else (no department)", async () => {
      await expect(createLead(db, { ...base, title: "Quick one", email: null, requireContact: true })).rejects.toThrow(/email/);
      await expect(createLead(db, { ...base, title: "Quick two", phone: null, requireContact: true })).rejects.toThrow(/mobile/);
      const ok = await createLead(db, { ...base, title: "Quick three", requireContact: true });
      expect(ok.phone).toBe("9822012345");
      expect(ok.email).toBe("meera@demolights.example");
    });

    it("website and imported records stay flexible, and are marked 'details missing' until completed", async () => {
      const web = await createLead(db, { title: "From the website", companyName: "Web Only Co", contactName: "Anil Web", phone: null, email: "anil@webonly.example" });
      const imported = await createLead(db, { title: "From Excel", companyName: "Excel Only Co", contactName: "Bina Excel", phone: "9811100011", email: null });
      const depts = async (id: string) => (await db.select().from(s.leadDepartments).where(eq(s.leadDepartments.leadId, id))).map((d) => d.deptCode);
      expect(missingDetails({ phone: web.phone, email: web.email, depts: await depts(web.id) })).toEqual(["mobile number", "department"]);
      expect(missingDetails({ phone: imported.phone, email: imported.email, depts: await depts(imported.id) })).toEqual(["email address", "department"]);
      const [dept] = await db.select().from(s.departments).limit(1);
      const full = await createLead(db, { ...base, title: "Complete one", deptCodes: [dept.code] });
      expect(missingDetails({ phone: full.phone, email: full.email, depts: await depts(full.id) })).toEqual([]);
    });
  });

  describe("the website and imports never change what already exists (issue #26)", () => {
    const phoneOf = async (id: string) => (await db.select().from(s.crmContactPhones).where(eq(s.crmContactPhones.contactId, id))).map((p) => p.number).sort();
    const emailOf = async (id: string) => (await db.select().from(s.crmContactEmails).where(eq(s.crmContactEmails.contactId, id))).map((e) => e.email).sort();
    const rowOf = async (id: string) => (await db.select().from(s.crmContacts).where(eq(s.crmContacts.id, id)))[0];

    it("a website enquiry naming an existing contact adds a NEW contact marked 'possible match', and the real one is untouched", async () => {
      const co = await createCompany(db, { name: "Match Test Works" });
      const realId = await saveContact(db, co.id, null, { name: "Ravi Patil", designation: "Head of tooling", phones: [{ number: "9000000111", kind: "MOBILE" }], emails: [{ email: "ravi@match.example" }] });
      const web = await createLead(db, { title: "From the website", companyName: "Match Test Works", contactName: "ravi  PATIL", phone: "9000000888", email: "someone-else@elsewhere.example" }, { untrusted: true });
      expect(web.companyId).toBe(co.id); // the enquiry still goes to the same company
      expect(web.contactId).not.toBe(realId);
      expect(await phoneOf(realId)).toEqual(["9000000111"]);
      expect(await emailOf(realId)).toEqual(["ravi@match.example"]);
      expect((await rowOf(realId)).name).toBe("Ravi Patil");
      const added = await rowOf(web.contactId!);
      expect(added.possibleMatchOf).toBe(realId);
      expect(await phoneOf(added.id)).toEqual(["9000000888"]);
      expect(await emailOf(added.id)).toEqual(["someone-else@elsewhere.example"]);
      // The same person writing again before staff looked: the marked contact is used again, nothing new is written to either contact.
      const again = await createLead(db, { title: "Website again", companyName: "Match Test Works", contactName: "Ravi Patil", phone: "9000000001", email: "third@elsewhere.example" }, { untrusted: true });
      expect(again.contactId).toBe(added.id);
      expect(await phoneOf(added.id)).toEqual(["9000000888"]);
      expect(await phoneOf(realId)).toEqual(["9000000111"]);
    });

    it("a different name with the same phone or email is also a possible match; a new name is just a new contact", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Match Test Works"));
      const real = (await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, co.id), eq(s.crmContacts.name, "Ravi Patil"))))[0];
      const sameEmail = await createLead(db, { title: "Same email", companyName: "Match Test Works", contactName: "R. Patil", phone: null, email: "RAVI@match.example" }, { untrusted: true });
      expect((await rowOf(sameEmail.contactId!)).possibleMatchOf).toBe(real.id);
      expect(await emailOf(real.id)).toEqual(["ravi@match.example"]);
      const stranger = await createLead(db, { title: "Stranger", companyName: "Match Test Works", contactName: "Zoya Stranger", phone: "9000001111", email: "zoya@zoya.example" }, { untrusted: true });
      expect((await rowOf(stranger.contactId!)).possibleMatchOf).toBeNull();
    });

    it("a website enquiry never links an existing company to a customer record", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Match Test Works"));
      const [cust] = await db.select().from(s.customers).limit(1);
      await createLead(db, { title: "With a GSTIN", companyName: "Match Test Works", contactName: "Nobody Special", phone: null, email: "n@n.example", customerId: cust.id }, { untrusted: true });
      expect((await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, co.id)))[0].customerId).toBeNull();
      // A person at the desk can still link it.
      await createLead(db, { title: "Staff link", companyName: "Match Test Works", contactName: "Nobody Special", phone: null, email: "n@n.example", customerId: cust.id });
      expect((await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, co.id)))[0].customerId).toBe(cust.id);
    });

    it("an Excel import does the same: new contact, marked, the existing one untouched", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Match Test Works"));
      const real = (await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, co.id), eq(s.crmContacts.name, "Ravi Patil"))))[0];
      const [stage] = await db.select().from(s.crmStages).orderBy(s.crmStages.sortOrder).limit(1);
      const [src] = await db.select().from(s.crmSources).limit(1);
      const made = await importLeads(db, [{ rowNo: 2, input: { title: "Imported", companyName: "Match Test Works", contactName: "Ravi Patil", phone: "9000000700", email: "imported@x.example", stageId: stage.id, sourceId: src.id } }], "old-enquiries.xlsx");
      const lead = (await db.select().from(s.leads).where(eq(s.leads.leadNo, made[0].leadNo)))[0];
      expect(lead.contactId).not.toBe(real.id);
      expect((await rowOf(lead.contactId!)).possibleMatchOf).toBe(real.id);
      expect(await phoneOf(real.id)).toEqual(["9000000111"]);
    });

    it("staff can still pick an existing contact for an enquiry, and a typed one adds to it as before", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Match Test Works"));
      const real = (await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, co.id), eq(s.crmContacts.name, "Ravi Patil"))))[0];
      const picked = await createLead(db, { title: "Picked at the desk", companyName: "Match Test Works", companyId: co.id, contactId: real.id, contactName: "Ravi Patil", phone: "9000000222", email: "ravi@match.example" });
      expect(picked.contactId).toBe(real.id);
      expect(await phoneOf(real.id)).toEqual(["9000000111", "9000000222"]);
    });

    it("Merge moves the phones, emails and enquiries to the real contact, removes the marked one, and keeps the reason in the History", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Match Test Works"));
      const real = (await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, co.id), eq(s.crmContacts.name, "Ravi Patil"))))[0];
      const marked = (await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.possibleMatchOf, real.id), isNull(s.crmContacts.deletedAt)))).find((c) => c.name.toLowerCase() === "ravi patil")!;
      const leadsBefore = await db.select().from(s.leads).where(eq(s.leads.contactId, marked.id));
      expect(leadsBefore.length).toBeGreaterThanOrEqual(2);
      const signOut = await signedInForLog("Log Tester Two");
      try {
        await mergeContact(db, marked.id, "Same Ravi, checked on the phone");
      } finally {
        signOut();
      }
      expect(await phoneOf(real.id)).toEqual(expect.arrayContaining(["9000000111", "9000000888"]));
      expect(await emailOf(real.id)).toEqual(expect.arrayContaining(["ravi@match.example", "someone-else@elsewhere.example"]));
      expect((await rowOf(marked.id)).deletedAt).not.toBeNull();
      expect((await db.select().from(s.leads).where(eq(s.leads.contactId, real.id))).length).toBeGreaterThanOrEqual(leadsBefore.length);
      expect(await db.select().from(s.leads).where(eq(s.leads.contactId, marked.id))).toHaveLength(0);
      const log = await db.execute<{ summary: string }>(sql`select summary from activity_log where entity_type = 'crm_company' and entity_id = ${co.id} and action = 'merged'`);
      expect(log.rows.some((r) => /Same Ravi, checked on the phone/.test(r.summary))).toBe(true);
      const events = await db.select().from(s.leadEvents).where(eq(s.leadEvents.leadId, leadsBefore[0].id));
      expect(events.some((e) => /merged into Ravi Patil/.test(e.message) && /Same Ravi/.test(e.message))).toBe(true);
      await expect(mergeContact(db, marked.id, "Again")).rejects.toThrow(/removed or merged already/);
      await expect(mergeContact(db, real.id, "It is not marked")).rejects.toThrow(/not marked/);
    });

    it("'Not the same person' keeps both contacts and clears the mark, with a reason in the History", async () => {
      const [co] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Match Test Works"));
      const marked = (await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, co.id), eq(s.crmContacts.name, "R. Patil"))))[0];
      expect(marked.possibleMatchOf).not.toBeNull();
      await clearContactMatch(db, marked.id, "Different Patil, in the stores");
      const after = await rowOf(marked.id);
      expect(after.possibleMatchOf).toBeNull();
      expect(after.deletedAt).toBeNull();
      await expect(clearContactMatch(db, marked.id, "Again")).rejects.toThrow(/not marked/);
    });
  });

  describe("the limited customer list (Skill Development)", () => {
    it("shows companies and their contact people only, and finds them by company, city or contact person", async () => {
      const { customerListRows } = await import("@/lib/crm-m3-data");
      const all = await customerListRows();
      expect(all.capped).toBe(false);
      const names = all.rows.map((r) => r.name);
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
      expect(names).not.toContain("Short Lived Tools"); // a removed company is not listed
      for (const row of all.rows) {
        expect(Object.keys(row).sort()).toEqual(["city", "contacts", "id", "name"]);
        for (const c of row.contacts) expect(Object.keys(c).sort()).toEqual(["designation", "emails", "id", "name", "phones"]);
      }
      const lights = all.rows.find((r) => r.name === "Demo Auto Lights Pvt Ltd")!;
      expect(lights.contacts).toEqual([expect.objectContaining({ name: "Meera Kulkarni", designation: "Purchase head", phones: ["9822012345", "9922011111"], emails: ["meera@demolights.example", "purchase@demolights.example"] })]);
      for (const q of ["lights", "CHAKAN", "meera", "kulk"]) expect((await customerListRows(q)).rows.map((r) => r.name), q).toContain("Demo Auto Lights Pvt Ltd");
      expect((await customerListRows("zzzz-no-such")).rows).toEqual([]);
      // Typing % or _ does not turn into a wildcard.
      expect((await customerListRows("%")).rows.length).toBe(all.rows.length);
      expect((await customerListRows("no_such%")).rows).toEqual([]);
    });

    it("is only for people holding crm.customer_list: the page's loader refuses everyone else", async () => {
      const { getCustomerList } = await import("@/lib/crm-m3-data");
      const as = (role: string): CurrentUser => {
        const r = DEFAULT_ROLES.find((x) => x.name === role)!;
        const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] });
        return { id: "00000000-0000-4000-8000-0000000000aa", authUserId: "t", sessionId: "t", name: "Test", email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: role }], grants } as unknown as CurrentUser;
      };
      const asSkill = (): CurrentUser => {
        const grants = buildGrants([{ scopeOwnDepartments: false, permissions: ["crm.customer_list"] }], { allDepartments: true, departments: [] });
        return { ...as("Operator"), grants } as CurrentUser;
      };
      current = asSkill();
      expect((await getCustomerList("")).rows.length).toBeGreaterThan(0);
      for (const role of ["Operator", "Sales", "HOD", "Viewer"]) {
        current = as(role);
        await expect(getCustomerList(""), role).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      }
      current = null;
    });
  });
});
