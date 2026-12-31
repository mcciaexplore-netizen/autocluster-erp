/**
 * Admin's spaces, tenants and agreements (Module 10, part 1, stage A1): what is checked on save, who may change what, what the pages read,
 * and the "agreement about to end" reminders. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_admintenants npx vitest run --project db tests/admin-tenants.db.test.ts
 */
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getAdmSettings, saveAdmSettings } from "@/db/admin-common";
import { adminEvery15Minutes, sendAgreementReminders } from "@/db/admin-jobs";
import { addAgreement, endAgreement, periodsOf, saveSpace, saveTenant } from "@/db/admin-tenant-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admAgreements, admHistory, admSpaces, admTenants } from "@/db/schema-admin";
import { hrNotifications } from "@/db/schema-attendance";
import { setActivityHook, type WriterActivity } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, inDepartment, person, userFor } from "./maintenance-helpers";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const FORBIDDEN = { digest: "NEXT_HTTP_ERROR_FALLBACK;403" };
const NOT_FOUND = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };
const NO_PERMISSION = /^You don't have permission/;
const atIst = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`);

let adminRole = "";
let level10 = "";
let finance = "";
let md = "";
let agm = "";
let adminHod = "";
let adminAssistant = "";
let otherHod = "";
let execution = "";
let adminDept = "";
const reported: WriterActivity[] = [];
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};
const setAdmin = (on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["admin"] }).where(eq(s.settings.id, 1));
/** The data of a successful action result (fails the test, with the message, when it was refused). */
const ok = (r: { ok: boolean; message?: string }): { id: string } => {
  expect(r.ok ? "ok" : r.message).toBe("ok");
  return (r as unknown as { data: { id: string } }).data;
};
/** The plain sentence an action refused with ("" when it did not refuse). */
const sentence = (r: { ok: boolean; message?: string }) => (r.ok ? "" : (r.message ?? ""));
const history = async (kind: string, id: string) => (await db.select().from(admHistory).where(and(eq(admHistory.entityKind, kind), eq(admHistory.entityId, id))).orderBy(admHistory.id)).map((h) => h.detail);

// One pool for the whole file: closed after both describes below have run.
afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Admin: spaces, tenants and agreements (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    adminDept = d.code;
    adminRole = await person(db, "Admin Role Tester");
    level10 = await person(db, "Level Ten Tester");
    finance = await person(db, "Finance Tester");
    md = await person(db, "MD Tester");
    agm = await person(db, "AGM Tester");
    adminHod = await person(db, "Admin Head Tester");
    adminAssistant = await person(db, "Admin Assistant Tester");
    otherHod = await person(db, "Other Head Tester");
    execution = await person(db, "Execution Tester");
    await giveRole(db, adminRole, "Admin");
    await giveLevel(db, level10, 10);
    await giveLevel(db, finance, 11);
    await giveLevel(db, md, 13);
    await giveLevel(db, agm, 12);
    await giveLevel(db, adminHod, 4);
    await giveLevel(db, adminAssistant, 5);
    await giveLevel(db, otherHod, 4);
    await giveLevel(db, execution, 6);
    await inDepartment(db, adminHod, adminDept);
    await inDepartment(db, adminAssistant, adminDept);
    await inDepartment(db, otherHod, "ENV");
    await inDepartment(db, execution, adminDept);
    await setAdmin(true);
    setActivityHook(async (_conn, e) => void reported.push(e));
  }, 240_000);

  const actions = () => import("@/lib/actions/admin-tenants");
  let shop1 = "";
  let hallA = "";
  let tenantOne = "";
  let tenantTwo = "";
  let agreementOne = "";

  describe("spaces", () => {
    it("the Admin role adds a space; the name is needed, the area is a number, and the same name twice is refused", async () => {
      const { saveSpaceAction } = await actions();
      await as(adminRole);
      expect(sentence(await saveSpaceAction({ name: "   ", areaSqFt: "", location: "", notes: "", isActive: true }))).toMatch(/give the space a name/);
      expect(sentence(await saveSpaceAction({ name: "Shop 1", areaSqFt: "abc", location: "", notes: "", isActive: true }))).toMatch(/area/i);
      expect(sentence(await saveSpaceAction({ name: "Shop 1", areaSqFt: "-5", location: "", notes: "", isActive: true }))).toMatch(/area/i);
      shop1 = ok(await saveSpaceAction({ name: "Shop 1", areaSqFt: "250.5", location: "Ground floor", notes: "Near the gate", isActive: true })).id;
      hallA = ok(await saveSpaceAction({ name: "Hall A", areaSqFt: "", location: "", notes: "", isActive: true })).id;
      expect(sentence(await saveSpaceAction({ name: "shop 1", areaSqFt: "", location: "", notes: "", isActive: true }))).toMatch(/already a space with this name/);
      const [row] = await db.select().from(admSpaces).where(eq(admSpaces.id, shop1));
      expect(row).toMatchObject({ name: "Shop 1", areaSqFt: "250.50", location: "Ground floor", isActive: true });
      expect(await history("space", shop1)).toEqual(["Added the space Shop 1 (250.50 sq ft)."]);
      expect(reported.some((e) => e.area === "Admin" && e.entityType === "adm_space" && e.entityId === shop1)).toBe(true);
    });

    it("long text is refused, not cut", async () => {
      const { saveSpaceAction } = await actions();
      await as(adminRole);
      expect((await saveSpaceAction({ name: "x".repeat(200), areaSqFt: "", location: "", notes: "", isActive: true })).ok).toBe(false);
      expect((await saveSpaceAction({ name: "Long notes", areaSqFt: "", location: "", notes: "n".repeat(5000), isActive: true })).ok).toBe(false);
      expect(await db.select({ id: admSpaces.id }).from(admSpaces).where(eq(admSpaces.name, "Long notes"))).toHaveLength(0);
    });
  });

  describe("tenants", () => {
    it("adds a tenant with checked PAN, GSTIN, phone and email; the same name twice is refused", async () => {
      const { saveTenantAction } = await actions();
      await as(level10);
      const base = { name: "Demo Tenant One", contactName: "Demo Contact", phone: "90001 01234", email: "tenant.one@demo.example", pan: "AAAAA0000A", gstin: "27AAAAA0000A1Z5", address: "Demo address" };
      expect(sentence(await saveTenantAction({ ...base, name: "" }))).toMatch(/company's name/);
      expect(sentence(await saveTenantAction({ ...base, pan: "12345" }))).toMatch(/PAN/);
      expect(sentence(await saveTenantAction({ ...base, gstin: "27AAAAA0000A1" }))).toMatch(/GSTIN/);
      expect(sentence(await saveTenantAction({ ...base, phone: "call me" }))).toMatch(/phone/i);
      expect(sentence(await saveTenantAction({ ...base, email: "not-an-email" }))).toMatch(/email/i);
      tenantOne = ok(await saveTenantAction({ ...base, pan: "aaaaa0000a" })).id;
      tenantTwo = ok(await saveTenantAction({ ...base, name: "Demo Tenant Two", pan: "", gstin: "", email: "" })).id;
      expect(sentence(await saveTenantAction({ ...base, name: "demo tenant one" }))).toMatch(/already a tenant with this name/);
      const [t] = await db.select().from(admTenants).where(eq(admTenants.id, tenantOne));
      expect(t).toMatchObject({ pan: "AAAAA0000A", status: "ACTIVE" });
    });

    it("a change is kept in History with the names of what changed; saving the same details writes nothing", async () => {
      const { saveTenantAction } = await actions();
      await as(level10);
      const [t] = await db.select().from(admTenants).where(eq(admTenants.id, tenantOne));
      const same = { id: tenantOne, name: t.name, contactName: t.contactName, phone: t.phone, email: t.email, pan: t.pan, gstin: t.gstin, address: t.address };
      const before = (await history("tenant", tenantOne)).length;
      ok(await saveTenantAction(same));
      expect((await history("tenant", tenantOne)).length).toBe(before);
      ok(await saveTenantAction({ ...same, phone: "90001 09999", address: "New demo address" }));
      const lines = await history("tenant", tenantOne);
      expect(lines.at(-1)).toBe("Changed the details of Demo Tenant One: phone, address.");
    });

    it("a note is added with the writer's name; an empty note is refused", async () => {
      const { addTenantNoteAction } = await actions();
      await as(adminHod);
      expect((await addTenantNoteAction(tenantOne, "   ")).ok).toBe(false);
      ok(await addTenantNoteAction(tenantOne, "Asked for a second key"));
      const { getTenantDetail } = await import("@/lib/admin-module-data");
      const d = await getTenantDetail(tenantOne);
      expect(d.notes[0]).toMatchObject({ note: "Asked for a second key", by: "Admin Head Tester" });
    });
  });

  describe("agreements", () => {
    const input = (o: Record<string, unknown> = {}) => ({ tenantId: tenantOne, spaceId: shop1, agreementNo: "AG-1", startsOn: "2027-01-01", endsOn: "2027-12-31", areaSqFt: "", monthlyRent: "25,000", fileId: null, notes: "", ...o });

    it("adds an agreement: its first rent period is kept, the area comes from the space, and History has a line on the agreement and on the tenant", async () => {
      const { addAgreementAction } = await actions();
      await as(adminRole);
      agreementOne = ok(await addAgreementAction(input())).id;
      const [a] = await db.select().from(admAgreements).where(eq(admAgreements.id, agreementOne));
      expect(a).toMatchObject({ tenantId: tenantOne, spaceId: shop1, status: "ACTIVE", areaSqFt: "250.50", agreementNo: "AG-1" });
      const periods = await periodsOf(db, agreementOne);
      expect(periods).toHaveLength(1);
      expect(periods[0]).toMatchObject({ fromDate: "2027-01-01", toDate: "2027-12-31", monthlyRentPaise: 2_500_000 });
      expect((await history("agreement", agreementOne))[0]).toBe("Agreement of Demo Tenant One for Shop 1, 2027-01-01 to 2027-12-31, rent Rs 25,000.00 a month.");
      expect((await history("tenant", tenantOne)).at(-1)).toMatch(/New agreement for Shop 1/);
    });

    it("refuses bad rent, bad dates and unknown people, and says why in plain words", async () => {
      const { addAgreementAction } = await actions();
      await as(adminRole);
      const bad = async (o: Record<string, unknown>, re: RegExp) => expect(sentence(await addAgreementAction(input({ spaceId: hallA, ...o }))), JSON.stringify(o)).toMatch(re);
      await bad({ monthlyRent: "" }, /monthly rent/);
      await bad({ monthlyRent: "0" }, /monthly rent/);
      await bad({ monthlyRent: "-100" }, /monthly rent/);
      await bad({ monthlyRent: "abc" }, /monthly rent/);
      await bad({ monthlyRent: "99,99,99,999" }, /too large/);
      await bad({ startsOn: "" }, /start and end dates/);
      await bad({ startsOn: "2027-02-30" }, /start and end dates/);
      await bad({ startsOn: "2028-01-01", endsOn: "2027-12-31" }, /cannot end before it starts/);
      await bad({ tenantId: "00000000-0000-4000-8000-000000000000" }, /tenant could not be found/);
      await bad({ spaceId: "00000000-0000-4000-8000-000000000000" }, /space could not be found/);
      expect((await addAgreementAction(input({ spaceId: "not-an-id" }))).ok).toBe(false);
      expect(await db.select({ id: admAgreements.id }).from(admAgreements).where(eq(admAgreements.spaceId, hallA))).toHaveLength(0);
    });

    it("one space cannot be let twice for the same days, but the days after and before are fine", async () => {
      const { addAgreementAction } = await actions();
      await as(adminRole);
      expect(sentence(await addAgreementAction(input({ tenantId: tenantTwo, startsOn: "2027-06-01", endsOn: "2028-05-31" })))).toMatch(/Shop 1 is already let to Demo Tenant One from 2027-01-01 to 2027-12-31/);
      expect(sentence(await addAgreementAction(input({ tenantId: tenantTwo, startsOn: "2026-06-01", endsOn: "2027-01-01" })))).toMatch(/already let/);
      ok(await addAgreementAction(input({ tenantId: tenantTwo, agreementNo: "AG-2", startsOn: "2028-01-01", endsOn: "2028-12-31" })));
      ok(await addAgreementAction(input({ tenantId: tenantTwo, agreementNo: "AG-3", startsOn: "2026-01-01", endsOn: "2026-12-31" })));
    });

    it("a space with a running agreement cannot be made inactive; an inactive space gets no agreement", async () => {
      const { saveSpaceAction, addAgreementAction } = await actions();
      await as(adminRole);
      expect(sentence(await saveSpaceAction({ id: shop1, name: "Shop 1", areaSqFt: "250.5", location: "", notes: "", isActive: false }))).toMatch(/End the agreement first|agreement that has not ended/);
      const dormant = ok(await saveSpaceAction({ name: "Dormant room", areaSqFt: "", location: "", notes: "", isActive: true })).id;
      ok(await saveSpaceAction({ id: dormant, name: "Dormant room", areaSqFt: "", location: "", notes: "", isActive: false }));
      expect(sentence(await addAgreementAction(input({ spaceId: dormant })))).toMatch(/inactive/);
    });

    it("changing an agreement touches only its number, area, file and notes, and says so in History; its dates and rent stay", async () => {
      const { updateAgreementAction } = await actions();
      await as(level10);
      ok(await updateAgreementAction({ id: agreementOne, agreementNo: "AG-1/2027", areaSqFt: "260", fileId: null, notes: "Renewed once" }));
      const [a] = await db.select().from(admAgreements).where(eq(admAgreements.id, agreementOne));
      expect(a).toMatchObject({ agreementNo: "AG-1/2027", areaSqFt: "260.00", startsOn: "2027-01-01", endsOn: "2027-12-31" });
      expect((await periodsOf(db, agreementOne))[0].monthlyRentPaise).toBe(2_500_000);
      expect((await history("agreement", agreementOne)).at(-1)).toBe("Changed the agreement: agreement number, area 260.00, notes.");
    });

    it("an agreement file must be one uploaded through the CRM drag-and-drop box; a company's NDA or certificate file is refused", async () => {
      const { updateAgreementAction } = await actions();
      await as(level10);
      const change = (fileId: string | null) => ({ id: agreementOne, agreementNo: "AG-1/2027", areaSqFt: "260", fileId, notes: "Renewed once" });
      const [bill] = await db.insert(s.files).values({ kind: "BILL", blobPath: "local/adm-bill", fileName: "bill.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      expect(sentence(await updateAgreementAction(change(bill.id)))).toMatch(/could not be found/);
      const [crm] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/adm-agreement", fileName: "agreement.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      ok(await updateAgreementAction(change(crm.id)));
      expect((await history("agreement", agreementOne)).at(-1)).toBe("Changed the agreement: agreement file.");
      const [nda] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/adm-nda", fileName: "nda.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      const [company] = await db.insert(s.crmCompanies).values({ name: "Demo NDA Works Pvt Ltd" }).returning({ id: s.crmCompanies.id });
      await db.insert(s.crmNdas).values({ companyId: company.id, kind: "CUSTOMER", status: "ATTACHED", fileId: nda.id });
      expect(sentence(await updateAgreementAction(change(nda.id)))).toMatch(/NDA or certificate/);
    });

    it("ending an agreement needs a day and a reason; the last rent period is cut at that day, the space is free the day after, and it cannot be ended twice", async () => {
      const { endAgreementAction, addAgreementAction } = await actions();
      await as(adminRole);
      expect(sentence(await endAgreementAction(agreementOne, "2027-06-30", "  "))).toMatch(/write why/);
      expect(sentence(await endAgreementAction(agreementOne, "2026-12-31", "The tenant moved out"))).toMatch(/cannot end before it starts/);
      expect(sentence(await endAgreementAction(agreementOne, "2028-01-15", "The tenant moved out"))).toMatch(/on or before the agreement's end date/);
      expect(sentence(await endAgreementAction(agreementOne, "soon", "The tenant moved out"))).toMatch(/day the agreement ended/);
      ok(await endAgreementAction(agreementOne, "2027-06-30", "The tenant moved out"));
      const [a] = await db.select().from(admAgreements).where(eq(admAgreements.id, agreementOne));
      expect(a).toMatchObject({ status: "ENDED", endedOn: "2027-06-30", endReason: "The tenant moved out" });
      expect((await periodsOf(db, agreementOne))[0]).toMatchObject({ fromDate: "2027-01-01", toDate: "2027-06-30", monthlyRentPaise: 2_500_000 });
      expect(sentence(await endAgreementAction(agreementOne, "2027-06-30", "The tenant moved out"))).toMatch(/already been ended/);
      // the same space can now be let from the next day (the old end date, 31 December, no longer blocks it) ...
      ok(await addAgreementAction(input({ tenantId: tenantTwo, agreementNo: "AG-4", startsOn: "2027-07-01", endsOn: "2027-12-31" })));
      // ... but not on the day it ended
      expect(sentence(await addAgreementAction(input({ tenantId: tenantTwo, startsOn: "2027-06-30", endsOn: "2027-06-30" })))).toMatch(/already let/);
      expect((await history("agreement", agreementOne)).at(-1)).toBe("Ended the agreement on 2027-06-30 (it was to run to 2027-12-31).");
      const [h] = await db.select().from(admHistory).where(and(eq(admHistory.entityKind, "agreement"), eq(admHistory.entityId, agreementOne), eq(admHistory.action, "ended")));
      expect(h.reason).toBe("The tenant moved out");
    });

    it("a tenant cannot be marked Ended while an agreement is still running; after that it can, with a reason, and no agreement is added until they are Active again", async () => {
      const { setTenantStatusAction, addAgreementAction, endAgreementAction } = await actions();
      await as(adminRole);
      expect(sentence(await setTenantStatusAction(tenantTwo, "ENDED", "They have left"))).toMatch(/agreement/i);
      const open = await db.select({ id: admAgreements.id, startsOn: admAgreements.startsOn }).from(admAgreements).where(and(eq(admAgreements.tenantId, tenantTwo), eq(admAgreements.status, "ACTIVE")));
      expect(open.length).toBeGreaterThan(0);
      for (const a of open) ok(await endAgreementAction(a.id, a.startsOn, "Closing the tenant's file"));
      expect(sentence(await setTenantStatusAction(tenantTwo, "ENDED", " "))).toMatch(/write why/);
      ok(await setTenantStatusAction(tenantTwo, "ENDED", "They have left"));
      expect(sentence(await addAgreementAction(input({ tenantId: tenantTwo, spaceId: hallA, startsOn: "2030-01-01", endsOn: "2030-12-31" })))).toMatch(/marked Ended/);
      ok(await setTenantStatusAction(tenantTwo, "ACTIVE", "They came back"));
      ok(await addAgreementAction(input({ tenantId: tenantTwo, spaceId: hallA, startsOn: "2030-01-01", endsOn: "2030-12-31", agreementNo: "AG-HALL" })));
    });
  });

  describe("the yearly rise in rent, in Settings", () => {
    it("is empty to begin with; a value from 0 to 100 with at most two decimals is kept, left out keeps it, null clears it", async () => {
      const days = { expiryReminderFirstDays: 60, expiryReminderSecondDays: 30 };
      expect((await getAdmSettings(db)).annualEscalationPct).toBeNull();
      await saveAdmSettings(db, { ...days, annualEscalationPct: 7.5 });
      expect((await getAdmSettings(db)).annualEscalationPct).toBe("7.50");
      await saveAdmSettings(db, days);
      expect((await getAdmSettings(db)).annualEscalationPct).toBe("7.50");
      for (const bad of [-1, 100.01, 5.123, Number.NaN]) await expect(saveAdmSettings(db, { ...days, annualEscalationPct: bad }), String(bad)).rejects.toThrow(/percentage from 0 to 100/);
      await saveAdmSettings(db, { ...days, annualEscalationPct: 0 });
      expect((await getAdmSettings(db)).annualEscalationPct).toBe("0.00");
      await saveAdmSettings(db, { ...days, annualEscalationPct: null });
      expect((await getAdmSettings(db)).annualEscalationPct).toBeNull();
    });
  });

  describe("who may do what", () => {
    it("Admin, Level 10 and the Admin department's own head and assistant change things; Accounts, the AGM, the MD, another department's head and an executive cannot", async () => {
      const { saveSpaceAction, saveTenantAction, addTenantNoteAction } = await actions();
      for (const who of [adminRole, level10, adminHod, adminAssistant]) {
        await as(who);
        expect((await saveSpaceAction({ name: `Space by ${who}`, areaSqFt: "", location: "", notes: "", isActive: true })).ok, who).toBe(true);
      }
      const refused = [finance, agm, md, otherHod];
      for (const who of refused) {
        await as(who);
        const r = await saveSpaceAction({ name: `Refused ${who}`, areaSqFt: "", location: "", notes: "", isActive: true });
        expect(r.ok, who).toBe(false);
        expect((await saveTenantAction({ name: `Refused tenant ${who}`, contactName: "", phone: "", email: "", pan: "", gstin: "", address: "" })).ok, who).toBe(false);
        expect((await addTenantNoteAction(tenantOne, "should not be saved")).ok, who).toBe(false);
      }
      // an executive in the Admin department holds no Admin right at all
      await as(execution);
      expect(sentence(await saveSpaceAction({ name: "Refused execution", areaSqFt: "", location: "", notes: "", isActive: true }))).toMatch(NO_PERMISSION);
      expect(await db.select({ id: admSpaces.id }).from(admSpaces).where(inArray(admSpaces.name, [...refused.map((w) => `Refused ${w}`), "Refused execution"]))).toHaveLength(0);
      expect(await db.select({ id: admTenants.id }).from(admTenants).where(inArray(admTenants.name, refused.map((w) => `Refused tenant ${w}`)))).toHaveLength(0);
    });

    it("the right to change needs the Admin department: a head of another department holds admin.manage for their own department only", async () => {
      const { saveSpaceAction, endAgreementAction, setTenantStatusAction, addAgreementAction, updateAgreementAction } = await actions();
      await as(otherHod);
      expect(current!.grants["admin.manage"]).toBeTruthy();
      expect(sentence(await saveSpaceAction({ name: "Other dept space", areaSqFt: "", location: "", notes: "", isActive: true }))).toMatch(/Only the Admin department/);
      expect((await endAgreementAction(agreementOne, "2027-06-30", "Trying anyway")).ok).toBe(false);
      expect((await setTenantStatusAction(tenantOne, "ENDED", "Trying anyway")).ok).toBe(false);
      expect((await addAgreementAction({ tenantId: tenantOne, spaceId: hallA, agreementNo: "", startsOn: "2031-01-01", endsOn: "2031-12-31", areaSqFt: "", monthlyRent: "1000", fileId: null, notes: "" })).ok).toBe(false);
      expect((await updateAgreementAction({ id: agreementOne, agreementNo: "X", areaSqFt: "", fileId: null, notes: "" })).ok).toBe(false);
      expect(await db.select({ id: admSpaces.id }).from(admSpaces).where(eq(admSpaces.name, "Other dept space"))).toHaveLength(0);
    });

    it("the pages: the people who may look see them, the change buttons follow the right to change, and everyone else gets the no-access page", async () => {
      const { getTenantList, getTenantDetail, getSpaceList, getAdminHome, getTenantForm } = await import("@/lib/admin-module-data");
      for (const who of [adminRole, level10, adminHod]) {
        await as(who);
        expect((await getTenantList()).can.manage, who).toBe(true);
        expect((await getSpaceList()).can.manage, who).toBe(true);
        expect((await getTenantDetail(tenantOne)).can.manage, who).toBe(true);
        await expect(getTenantForm(tenantOne)).resolves.toMatchObject({ id: tenantOne });
      }
      for (const who of [finance, agm, md]) {
        await as(who);
        expect((await getTenantList()).can.manage, who).toBe(false);
        expect((await getSpaceList()).can.manage, who).toBe(false);
        const d = await getTenantDetail(tenantOne);
        expect(d.can.manage, who).toBe(false);
        expect(d.spaces, who).toEqual([]);
        expect(d.agreements.every((a) => a.file === null), who).toBe(true);
        await expect(getTenantForm(tenantOne), who).rejects.toMatchObject(FORBIDDEN);
        await expect(getAdminHome()).resolves.toBeDefined();
      }
      for (const who of [otherHod, execution]) {
        await as(who);
        for (const f of [getTenantList, getSpaceList, getAdminHome]) await expect(f(), who).rejects.toMatchObject(FORBIDDEN);
        await expect(getTenantDetail(tenantOne), who).rejects.toMatchObject(FORBIDDEN);
      }
      await as(level10);
      await expect(getTenantDetail("not-an-id")).rejects.toMatchObject(NOT_FOUND);
      await expect(getTenantDetail("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject(NOT_FOUND);
      await expect(getTenantForm("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject(NOT_FOUND);
      await expect(getTenantForm(null)).resolves.toBeNull();
    });

    it("when Admin is switched off, the pages and every action refuse", async () => {
      const { saveSpaceAction, saveTenantAction } = await actions();
      const { getTenantList } = await import("@/lib/admin-module-data");
      await setAdmin(false);
      try {
        await as(adminRole);
        expect((await saveSpaceAction({ name: "While off", areaSqFt: "", location: "", notes: "", isActive: true })).ok).toBe(false);
        expect((await saveTenantAction({ name: "While off", contactName: "", phone: "", email: "", pan: "", gstin: "", address: "" })).ok).toBe(false);
        await expect(getTenantList()).rejects.toMatchObject(FORBIDDEN);
        expect(await db.select({ id: admSpaces.id }).from(admSpaces).where(eq(admSpaces.name, "While off"))).toHaveLength(0);
      } finally {
        await setAdmin(true);
      }
    });
  });

  describe("what the pages read", () => {
    it("the tenant list shows only running agreements; the detail keeps the ended one with its rent and History; the space list and the home page count", async () => {
      const { getTenantList, getSpaceList, getAdminHome, getTenantDetail } = await import("@/lib/admin-module-data");
      await as(level10);
      const one = (await getTenantList()).tenants.find((t) => t.id === tenantOne)!;
      expect(one.agreements).toEqual([]); // its only agreement was ended
      const detail = await getTenantDetail(tenantOne);
      expect(detail.agreements).toHaveLength(1);
      expect(detail.agreements[0]).toMatchObject({ status: "ENDED", endedOn: "2027-06-30", spaceName: "Shop 1", rentNowPaise: 2_500_000 });
      expect(detail.agreements[0].state.key).toBe("ENDED");
      expect(detail.history.length).toBeGreaterThan(3);
      expect((await getSpaceList()).spaces.find((x) => x.id === shop1)).toMatchObject({ name: "Shop 1", isActive: true });
      const home = await getAdminHome();
      expect(home.counts.spaces).toBeGreaterThanOrEqual(2);
      expect(home.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });
});

describe.skipIf(skip)("Admin: the 'agreement about to end' reminders (database)", () => {
  // Fixed days in 2040, so the test does not depend on today's date: "today" is passed to the job.
  let tenant = "";
  let soon = "";
  let later = "";
  let ended = "";
  const bell = (key: string) => db.select().from(hrNotifications).where(eq(hrNotifications.dedupeKey, `admin:${key}`));
  const marks = async (id: string) => {
    const [r] = await db.select({ first: admAgreements.reminderFirstAt, second: admAgreements.reminderSecondAt }).from(admAgreements).where(eq(admAgreements.id, id));
    return { first: r.first !== null, second: r.second !== null };
  };
  let by = "";

  const mk = async (name: string, startsOn: string, endsOn: string) => {
    const space = (await saveSpace(db, by, { name, areaSqFt: "", location: "", notes: "", isActive: true })).id;
    return (await addAgreement(db, by, { tenantId: tenant, spaceId: space, agreementNo: name, startsOn, endsOn, areaSqFt: "", monthlyRent: "1000", fileId: null, notes: "" })).id;
  };

  beforeAll(async () => {
    [{ id: by }] = await db.select({ id: s.appUsers.id }).from(s.appUsers).limit(1);
    tenant = (await saveTenant(db, by, { name: "Demo Reminder Tenant", contactName: "", phone: "", email: "", pan: "", gstin: "", address: "" })).id;
    soon = await mk("Reminder Shop A", "2040-01-01", "2040-03-10"); // 54 days after 16 January: inside the first 60
    later = await mk("Reminder Shop B", "2040-01-01", "2040-12-31"); // far away
    ended = await mk("Reminder Shop C", "2040-01-01", "2040-03-05");
    await endAgreement(db, by, ended, "2040-02-01", "Ended early for the test");
  }, 120_000);

  it("sends nothing before 09:00 India time", async () => {
    expect(await sendAgreementReminders(db, atIst("2040-01-16", "08:59"))).toEqual({ first: 0, second: 0 });
    expect(await bell(`agreement:${soon}:FIRST`)).toHaveLength(0);
    expect(await marks(soon)).toEqual({ first: false, second: false });
  });

  it("when nobody is named in the Admin department yet, nothing is marked as sent, so it still goes out once someone is", async () => {
    const people = await db.select().from(s.deptPeople).where(inArray(s.deptPeople.deptCode, [...ADMIN_DEPT_CODES]));
    const members = await db.select().from(s.userDepartments).where(inArray(s.userDepartments.deptCode, [...ADMIN_DEPT_CODES]));
    await db.delete(s.deptPeople).where(inArray(s.deptPeople.deptCode, [...ADMIN_DEPT_CODES]));
    await db.delete(s.userDepartments).where(inArray(s.userDepartments.deptCode, [...ADMIN_DEPT_CODES]));
    try {
      expect(await sendAgreementReminders(db, atIst("2040-01-16", "09:00"))).toEqual({ first: 0, second: 0 });
      expect(await marks(soon)).toEqual({ first: false, second: false });
    } finally {
      if (people.length) await db.insert(s.deptPeople).values(people);
      if (members.length) await db.insert(s.userDepartments).values(members);
    }
  });

  it("from 09:00 the Admin department hears about an agreement ending within the first reminder's days, once; nobody else does", async () => {
    expect(await sendAgreementReminders(db, atIst("2040-01-16", "09:00"))).toEqual({ first: 1, second: 0 });
    const heard = (await bell(`agreement:${soon}:FIRST`)).map((n) => n.userId);
    expect(heard).toEqual(expect.arrayContaining([adminHod, adminAssistant, execution]));
    expect(heard).not.toContain(otherHod);
    expect(heard).not.toContain(finance);
    const [n] = await bell(`agreement:${soon}:FIRST`);
    expect(n).toMatchObject({ kind: "admin", link: `/admin/tenants/${tenant}` });
    expect(n.title).toMatch(/^Demo Reminder Tenant: agreement for Reminder Shop A ends on \d{1,2} \w{3} 2040$/);
    for (const id of [later, ended]) expect(await bell(`agreement:${id}:FIRST`), id).toHaveLength(0);
    expect(await marks(soon)).toEqual({ first: true, second: false });
  });

  it("not again later that day or the next; not while it is still outside the second window; the second goes out once when it is that close", async () => {
    expect(await sendAgreementReminders(db, atIst("2040-01-16", "09:15"))).toEqual({ first: 0, second: 0 });
    expect(await sendAgreementReminders(db, atIst("2040-01-17", "09:00"))).toEqual({ first: 0, second: 0 });
    expect(await sendAgreementReminders(db, atIst("2040-02-08", "09:00"))).toEqual({ first: 0, second: 0 }); // 31 days left: not inside 30 yet
    expect(await sendAgreementReminders(db, atIst("2040-02-10", "09:00"))).toEqual({ first: 0, second: 1 }); // 29 days left
    expect(await sendAgreementReminders(db, atIst("2040-02-10", "09:15"))).toEqual({ first: 0, second: 0 });
    expect(await bell(`agreement:${soon}:SECOND`)).not.toHaveLength(0);
    expect(await marks(soon)).toEqual({ first: true, second: true });
    // after its end date nothing more is sent (the agreement is shown as "past its end date" on the page instead)
    expect(await sendAgreementReminders(db, atIst("2040-03-12", "09:00"))).toEqual({ first: 0, second: 0 });
  });

  it("the days come from Settings: wider days send a first reminder earlier, and an agreement already inside the second window gets only the second", async () => {
    const jump = await mk("Reminder Shop D", "2040-01-01", "2040-03-20"); // 64 days after 16 January: outside 60, inside 100
    const settingsOne = await mk("Reminder Shop E", "2040-01-01", "2040-05-01"); // 106 days: outside 100, inside 120
    expect(await sendAgreementReminders(db, atIst("2040-01-16", "10:00"))).toEqual({ first: 0, second: 0 }); // with the usual 60 and 30 days, neither is due
    await saveAdmSettings(db, { expiryReminderFirstDays: 120, expiryReminderSecondDays: 100, annualEscalationPct: null });
    try {
      expect(await sendAgreementReminders(db, atIst("2040-01-16", "10:00"))).toEqual({ first: 1, second: 1 });
      expect(await marks(settingsOne)).toEqual({ first: true, second: false }); // 106 days: first window only
      expect(await marks(jump)).toEqual({ first: false, second: true }); // 64 days: straight to the second
      expect(await bell(`agreement:${jump}:FIRST`)).toHaveLength(0);
    } finally {
      await saveAdmSettings(db, { expiryReminderFirstDays: 60, expiryReminderSecondDays: 30, annualEscalationPct: null });
    }
  });

  it("an agreement ended early never gets a reminder, and the 15-minute job runs the same reminders", async () => {
    for (const w of ["FIRST", "SECOND"]) expect(await bell(`agreement:${ended}:${w}`), w).toHaveLength(0);
    expect(await marks(ended)).toEqual({ first: false, second: false });
    expect(await adminEvery15Minutes(db, atIst("2040-01-16", "07:00"))).toEqual({ first: 0, second: 0, rentDrafts: 0 });
  });
});
