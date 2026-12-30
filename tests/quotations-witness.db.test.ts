/**
 * Issue #112, the witness charge on ACDRI's quotation, against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_witness npx vitest run --project db tests/quotations-witness.db.test.ts
 * Every name, rate and company here is made up.
 */
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { createLead } from "@/db/lead-writer";
import { ensureFoundation, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import { contentOfQuotation, createAcdriQuotation, ensureQuoteDefaults, reviseAcdriQuotation, updateAcdriQuotation, type QuoteSheetInput } from "@/db/quote-acdri-writer";
import { readWitnessSettings, trfSaysWitnessed } from "@/db/quote-witness";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { setActorResolver } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { buildSheet } from "@/lib/quotes/sheet";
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
let manager = "";
let settingsOnly = "";
const co = {} as Record<"home" | "away", { id: string; name: string }>;

const setSettings = (v: Partial<typeof s.settings.$inferInsert>) => db.update(s.settings).set(v).where(eq(s.settings.id, 1));
async function leadFor(c: { id: string; name: string }) {
  const lead = await createLead(db, { title: `Test of ${c.name}`, companyId: c.id, companyName: c.name, contactName: "Demo Contact", phone: "9000100001", email: "demo@witness.example", deptCodes: ["ENV"], items: [{ deptCode: "ENV", description: "Demo test", quantity: "1" }] } as never);
  await markFeasible(db, lead.id);
  const [stage] = await db.select().from(s.crmStages).where(eq(s.crmStages.key, "quotation"));
  await db.update(s.leads).set({ stageId: stage.id }).where(eq(s.leads.id, lead.id));
  return lead;
}
// One line: 1,000.00 rupees an hour for 10 hours = 10,000.00; a 10% discount (the STARTUP tick box) is 1,000.00.
const LINES: QuoteSheetInput["lines"] = [{ testDetails: "Demo test on a typed rig", facility: "Demo typed rig", ratePaise: 100_000, hours: 10 }];
const sheetFor = (leadId: string, c: { id: string }, over: Partial<QuoteSheetInput> = {}): QuoteSheetInput => ({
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
  lines: LINES,
  discountKinds: ["STARTUP"],
  specialDiscountPct: null,
  paymentTermId: null,
  terms: "1) Test terms.",
  termsOverridden: false,
  ...over,
});
const make = async (c: { id: string; name: string }, over: Partial<QuoteSheetInput> = {}) => {
  const lead = await leadFor(c);
  const input = sheetFor(lead.id, c, over);
  return { lead, input, made: await createAcdriQuotation(db, input, quoter) };
};
const row = async (id: string) => (await db.select().from(s.quotations).where(eq(s.quotations.id, id)))[0];
const items = async (id: string) => db.select().from(s.quotationItems).where(eq(s.quotationItems.quotationId, id)).orderBy(s.quotationItems.sortOrder);
const sheetOf = async (id: string) => {
  const q = await row(id);
  return buildSheet({ content: await contentOfQuotation(db, id), quoteNo: q.quoteNo, revLabel: q.revLabel, org: { isoLine: "", orgName: "Demo Institute", letterhead: "", website: "", registeredOffice: "", cin: "", chequePayee: "" }, signs: [], discountLabels: {} });
};
const settingsRow = async () => (await db.select().from(s.settings).where(eq(s.settings.id, 1)))[0];
const historyOf = () => db.select().from(s.activityLog).where(and(eq(s.activityLog.area, "Settings"), eq(s.activityLog.entityType, "settings"))).orderBy(desc(s.activityLog.id));

afterAll(async () => {
  current = null;
  setActorResolver(async () => null);
  await pool.end();
});

describe.skipIf(skip)("Quotations: the witness charge (Issue #112)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await import("@/lib/activity"); // registers the hook that forwards a writer's history line to the Activity log
    setActorResolver(async () => (current ? { userId: current.id, name: current.name, teamMemberId: current.teamMemberId } : null));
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
    await db.update(s.quoteDiscountKinds).set({ pct: "10" }).where(eq(s.quoteDiscountKinds.key, "STARTUP"));
    quoter = await person(db, "Quotation Tester");
    hod = await person(db, "Head Tester");
    admin = await person(db, "Admin Tester");
    manager = await person(db, "Manager Tester");
    settingsOnly = await person(db, "Settings Tester");
    await giveLevel(db, quoter, 2);
    await giveLevel(db, hod, 4);
    await giveRole(db, admin, "Admin");
    await giveRole(db, manager, "Manager");
    // A role that may open Settings but does not hold the witness permission.
    const [role] = await db.insert(s.roles).values({ name: "Settings Only", description: "Test role", scopeOwnDepartments: false }).returning({ id: s.roles.id });
    await db.insert(s.rolePermissions).values([{ roleId: role.id, permission: "settings.edit" }, { roleId: role.id, permission: "quotes.view" }]);
    await db.insert(s.userRoles).values({ userId: settingsOnly, roleId: role.id });
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [] });
    await saveLeaders(db, { AGM: [], MD: [] });
    const base = { addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019" };
    co.home = await createCompany(db, { name: "Demo Home State Works", ...base, stateCode: "27", typeIds: [] });
    co.away = await createCompany(db, { name: "Demo Other State Works", ...base, stateCode: "29", typeIds: [] });
  }, 180_000);

  describe("where the percentage lives", () => {
    it("starts at 10, taken on the amount after discounts, as the additive SQL and the schema both say", async () => {
      expect(await readWitnessSettings(db)).toEqual({ pct: 10, base: "AFTER_DISCOUNT" });
    });

    it("only the Admin role holds quotes.witness (Manager, Levels 2 and 4 and the others do not)", async () => {
      const rows = await db
        .select({ role: s.roles.name })
        .from(s.rolePermissions)
        .innerJoin(s.roles, eq(s.roles.id, s.rolePermissions.roleId))
        .where(eq(s.rolePermissions.permission, "quotes.witness"));
      expect(rows.map((r) => r.role)).toEqual(["Admin"]);
    });
  });

  describe("the default tick from the Test Request Form", () => {
    it("is ticked when the enquiry's latest Test Request Form says witnessed, and not otherwise", async () => {
      const lead = await leadFor(co.home);
      expect(await trfSaysWitnessed(db, lead.id)).toBe(false); // no form
      expect(await trfSaysWitnessed(db, null)).toBe(false);
      const trf = (witness: string, at: string) => db.insert(s.trfForms).values({ leadId: lead.id, data: { witness } as never, createdAt: new Date(at) });
      await trf("UNSET", "2026-12-01T10:00:00Z");
      expect(await trfSaysWitnessed(db, lead.id)).toBe(false); // not answered yet
      await trf("YES", "2026-12-02T10:00:00Z");
      expect(await trfSaysWitnessed(db, lead.id)).toBe(true);
      await trf("NO", "2026-12-03T10:00:00Z");
      expect(await trfSaysWitnessed(db, lead.id)).toBe(false); // the latest form wins
    });

    it("the form's loader hands the builder the answer and the settings, and a person who can only see settings still gets the values", async () => {
      const lead = await leadFor(co.home);
      await db.insert(s.trfForms).values({ leadId: lead.id, data: { witness: "YES" } as never });
      const { getBuilderData } = await import("@/lib/quotes-data");
      current = await userFor(db, quoter);
      const d = await getBuilderData({ leadId: lead.id, mode: "new", uploadEnv: "local" });
      expect("error" in d).toBe(false);
      if (!("error" in d)) expect(d.witness).toEqual({ pct: 10, base: "AFTER_DISCOUNT", trfWitnessed: true });
      const other = await leadFor(co.home);
      const d2 = await getBuilderData({ leadId: other.id, mode: "new", uploadEnv: "local" });
      if (!("error" in d2)) expect(d2.witness.trfWitnessed).toBe(false);
      current = null;
    });
  });

  describe("a quotation with the box ticked", () => {
    it("has the charge as its own row in the taxable value, with CGST + SGST for a customer in the home state", async () => {
      const { made, input } = await make(co.home, { witness: true });
      const q = await row(made.id);
      // 10,000.00 less 10% = 9,000.00; 10% of that is 900.00; taxable 9,900.00; 18% tax 1,782.00.
      expect(q).toMatchObject({ subtotal: "10000.00", discountTotal: "1000.00", witnessPct: "10.00", witnessBase: "AFTER_DISCOUNT", witnessCharge: "900.00", taxableValue: "9900.00", taxTotal: "1782.00", grandTotal: "11682.00" });
      expect(q).toMatchObject({ cgst: "891.00", sgst: "891.00", igst: "0.00" });
      expect((await items(made.id)).length).toBe(input.lines.length); // the charge is not a test line: nothing downstream (jobs, invoices) sees it as one
      const content = await contentOfQuotation(db, made.id);
      expect(content.witness).toEqual({ pct: 10, base: "AFTER_DISCOUNT" });
      const sheet = await sheetOf(made.id);
      expect(sheet.witness).toEqual({ label: "Witness charges (10% of the amount after discounts)", paise: 90_000 });
      expect(sheet.totals.totalPaise).toBe(1_168_200);
      const [first] = await db.select().from(s.quoteRevisions).where(eq(s.quoteRevisions.quotationId, made.id));
      expect(first.snapshot.witness).toEqual({ pct: 10, base: "AFTER_DISCOUNT" });
    });

    it("splits the tax as IGST for a customer in another state, charge included", async () => {
      const { made } = await make(co.away, { witness: true });
      expect(await row(made.id)).toMatchObject({ witnessCharge: "900.00", taxableValue: "9900.00", taxTotal: "1782.00", cgst: "0.00", sgst: "0.00", igst: "1782.00", grandTotal: "11682.00" });
    });

    it("the quotation's history says a witness charge was added, and later that it was removed", async () => {
      current = await userFor(db, quoter);
      const { made, input } = await make(co.home, { witness: true });
      const log = () => db.select().from(s.activityLog).where(and(eq(s.activityLog.entityType, "quotation"), eq(s.activityLog.entityId, made.id))).orderBy(s.activityLog.id);
      expect((await log())[0].summary).toContain("A witness charge was added (10%, Rs 900.00).");
      await updateAcdriQuotation(db, made.id, { ...input, witness: false }, quoter, "The customer will not witness it");
      const last = (await log()).at(-1)!;
      expect(last.summary).toContain("The witness charge was removed.");
      expect(last.summary).toContain("Reason: The customer will not witness it");
      current = null;
    });
  });

  describe("a quotation with the box unticked (and one made before the charge existed)", () => {
    it("has no charge, no row and the totals it always had", async () => {
      for (const over of [{ witness: false }, {}] as Partial<QuoteSheetInput>[]) {
        const { made } = await make(co.home, over);
        const q = await row(made.id);
        expect(q).toMatchObject({ witnessPct: null, witnessBase: null, witnessCharge: "0.00", taxableValue: "9000.00", taxTotal: "1620.00", grandTotal: "10620.00" });
        expect((await contentOfQuotation(db, made.id)).witness).toBeNull();
        expect((await sheetOf(made.id)).witness).toBeNull();
      }
    });

    it("can be ticked and unticked on a draft, with the charge following", async () => {
      const { made, input } = await make(co.home, { witness: false });
      await updateAcdriQuotation(db, made.id, { ...input, witness: true }, quoter, "Customer said the test is witnessed");
      expect(await row(made.id)).toMatchObject({ witnessCharge: "900.00", grandTotal: "11682.00" });
      await updateAcdriQuotation(db, made.id, { ...input, witness: false }, quoter, "The customer will not witness it");
      expect(await row(made.id)).toMatchObject({ witnessPct: null, witnessCharge: "0.00", grandTotal: "10620.00" });
    });
  });

  describe("only an Admin changes the settings, and every change is in the History with its reason", () => {
    it("an Admin saves a new percentage and base; the History keeps the reason, what it was and what it is now", async () => {
      const { saveWitnessSettingsAction } = await import("@/lib/actions/quote-settings");
      current = await userFor(db, admin);
      const before = (await historyOf()).length;
      const r = await saveWitnessSettingsAction({ pct: "12.5", base: "BEFORE_DISCOUNT", reason: "ACDRI confirmed the rate by email" });
      expect(r).toMatchObject({ ok: true });
      expect(await readWitnessSettings(db)).toEqual({ pct: 12.5, base: "BEFORE_DISCOUNT" });
      const log = await historyOf();
      expect(log.length).toBe(before + 1);
      expect(log[0].summary).toContain("10% of the amount after discounts");
      expect(log[0].summary).toContain("12.5% of the amount before discounts");
      expect(log[0].summary).toContain("Reason: ACDRI confirmed the rate by email");
      expect(log[0].userId).toBe(admin);
      expect(log[0].data).toMatchObject({ from: { pct: 10, base: "AFTER_DISCOUNT" }, to: { pct: 12.5, base: "BEFORE_DISCOUNT" }, reason: "ACDRI confirmed the rate by email" });
      current = null;
    });

    it("is refused, and nothing is written, for everyone who is not an Admin: Levels 2 and 4, the Manager, and a person who may open Settings", async () => {
      const { saveWitnessSettingsAction } = await import("@/lib/actions/quote-settings");
      const was = await settingsRow();
      const logged = (await historyOf()).length;
      for (const who of [quoter, hod, manager, settingsOnly]) {
        current = await userFor(db, who);
        const r = await saveWitnessSettingsAction({ pct: "99", base: "AFTER_DISCOUNT", reason: "Trying to change it" });
        expect(r.ok).toBe(false);
      }
      current = null;
      const now = await settingsRow();
      expect(now.quoteWitnessPct).toBe(was.quoteWitnessPct);
      expect(now.quoteWitnessBase).toBe(was.quoteWitnessBase);
      expect((await historyOf()).length).toBe(logged);
    });

    it("shows the values to a person who may open Settings but cannot change them, with no way to change them", async () => {
      const { getQuoteSettings } = await import("@/lib/quotes-data");
      current = await userFor(db, settingsOnly);
      expect((await getQuoteSettings()).witness).toEqual({ pct: "12.5", base: "BEFORE_DISCOUNT", canChange: false });
      current = await userFor(db, admin);
      expect((await getQuoteSettings()).witness).toEqual({ pct: "12.5", base: "BEFORE_DISCOUNT", canChange: true });
      current = null;
    });

    it("needs a reason, a sensible number and a real change, and writes nothing otherwise", async () => {
      const { saveWitnessSettingsAction } = await import("@/lib/actions/quote-settings");
      current = await userFor(db, admin);
      const logged = (await historyOf()).length;
      const bad = [
        { pct: "15", base: "AFTER_DISCOUNT", reason: "" },
        { pct: "15", base: "AFTER_DISCOUNT", reason: "no" },
        { pct: "0", base: "AFTER_DISCOUNT", reason: "A proper reason here" },
        { pct: "150", base: "AFTER_DISCOUNT", reason: "A proper reason here" },
        { pct: "abc", base: "AFTER_DISCOUNT", reason: "A proper reason here" },
        // Typed text is read strictly on the server too (Issue #112, retest): Number() used to let these through as 16, 10 and 5.
        { pct: "0x10", base: "AFTER_DISCOUNT", reason: "A proper reason here" },
        { pct: "1e1", base: "AFTER_DISCOUNT", reason: "A proper reason here" },
        { pct: "+5", base: "AFTER_DISCOUNT", reason: "A proper reason here" },
        { pct: "-5", base: "AFTER_DISCOUNT", reason: "A proper reason here" },
        { pct: "5%", base: "AFTER_DISCOUNT", reason: "A proper reason here" },
        { pct: "1.234", base: "AFTER_DISCOUNT", reason: "A proper reason here" },
        { pct: "15", base: "SOMETIMES", reason: "A proper reason here" },
        { pct: "12.5", base: "BEFORE_DISCOUNT", reason: "Same as now, so nothing changes" },
      ];
      for (const b of bad) expect((await saveWitnessSettingsAction(b)).ok).toBe(false);
      expect(await readWitnessSettings(db)).toEqual({ pct: 12.5, base: "BEFORE_DISCOUNT" });
      expect((await historyOf()).length).toBe(logged);
      current = null;
    });
  });

  describe("a saved quotation keeps what it was saved with", () => {
    it("is not moved by a later change in Settings: not on screen, not on a change of the draft, not on a revision", async () => {
      // Settings are 12.5% before discounts now. Put them back to 10% after discounts for a moment and save a quotation with them.
      await setSettings({ quoteWitnessPct: "10", quoteWitnessBase: "AFTER_DISCOUNT" });
      const { made, input } = await make(co.home, { witness: true });
      expect(await row(made.id)).toMatchObject({ witnessPct: "10.00", witnessBase: "AFTER_DISCOUNT", witnessCharge: "900.00" });
      // An Admin changes Settings afterwards.
      await setSettings({ quoteWitnessPct: "25", quoteWitnessBase: "BEFORE_DISCOUNT" });
      expect(await row(made.id)).toMatchObject({ witnessPct: "10.00", witnessBase: "AFTER_DISCOUNT", witnessCharge: "900.00", grandTotal: "11682.00" });
      expect((await sheetOf(made.id)).witness?.paise).toBe(90_000);
      // Saving the draft again (a new subject) keeps the percentage and base it holds.
      await updateAcdriQuotation(db, made.id, { ...input, subject: "Demo test, new subject", witness: true }, quoter, "Subject corrected");
      expect(await row(made.id)).toMatchObject({ witnessPct: "10.00", witnessBase: "AFTER_DISCOUNT", witnessCharge: "900.00", grandTotal: "11682.00" });
      // A revision of the sent quotation keeps them too: more hours, so the charge follows the lines, but at 10% after discounts.
      await db.update(s.quotations).set({ status: "SENT" }).where(eq(s.quotations.id, made.id));
      await reviseAcdriQuotation(db, made.id, { ...input, witness: true, lines: [{ ...LINES[0], hours: 20 }] }, quoter, { kind: "REVISION", reason: "The customer wants more hours" });
      // 20,000.00 less 10% = 18,000.00; 10% = 1,800.00; taxable 19,800.00; tax 3,564.00.
      expect(await row(made.id)).toMatchObject({ witnessPct: "10.00", witnessBase: "AFTER_DISCOUNT", witnessCharge: "1800.00", taxableValue: "19800.00", taxTotal: "3564.00", grandTotal: "23364.00" });
      const revisions = await db.select().from(s.quoteRevisions).where(eq(s.quoteRevisions.quotationId, made.id)).orderBy(s.quoteRevisions.no);
      expect(revisions.map((r) => r.snapshot.witness)).toEqual([{ pct: 10, base: "AFTER_DISCOUNT" }, { pct: 10, base: "AFTER_DISCOUNT" }]);
    });

    it("a new quotation, or a charge newly ticked on a draft, takes Settings as they are now", async () => {
      const { made, input } = await make(co.home, { witness: true }); // 25% of the amount before discounts
      expect(await row(made.id)).toMatchObject({ witnessPct: "25.00", witnessBase: "BEFORE_DISCOUNT", witnessCharge: "2500.00", taxableValue: "11500.00", taxTotal: "2070.00", grandTotal: "13570.00" });
      // Unticked, saved, then ticked again: it is a new charge, so it takes Settings of that day.
      await updateAcdriQuotation(db, made.id, { ...input, witness: false }, quoter, "Not witnessed after all");
      await setSettings({ quoteWitnessPct: "5", quoteWitnessBase: "AFTER_DISCOUNT" });
      await updateAcdriQuotation(db, made.id, { ...input, witness: true }, quoter, "Witnessed after all");
      expect(await row(made.id)).toMatchObject({ witnessPct: "5.00", witnessBase: "AFTER_DISCOUNT", witnessCharge: "450.00" });
    });
  });

  describe("only people who can edit a quotation tick or untick the box", () => {
    it("refuses the head of department (who may see quotations but not edit them) and changes nothing", async () => {
      const { updateQuotationAction } = await import("@/lib/actions/quotes-acdri");
      const { made, input } = await make(co.home, { witness: false });
      current = await userFor(db, hod);
      const r = await updateQuotationAction(made.id, { ...input, witness: true }, "Trying to add the charge");
      expect(r.ok).toBe(false);
      current = null;
      expect(await row(made.id)).toMatchObject({ witnessPct: null, witnessCharge: "0.00" });
    });
  });

  describe("no percentage set", () => {
    it("refuses a ticked box with a plain sentence and saves nothing; unticked still saves", async () => {
      await setSettings({ quoteWitnessPct: null });
      expect(await readWitnessSettings(db)).toMatchObject({ pct: null });
      const lead = await leadFor(co.home);
      const before = (await db.select().from(s.quotations)).length;
      await expect(createAcdriQuotation(db, sheetFor(lead.id, co.home, { witness: true }), quoter)).rejects.toThrow(/witness charge is not set up/i);
      expect((await db.select().from(s.quotations)).length).toBe(before);
      const ok = await createAcdriQuotation(db, sheetFor(lead.id, co.home, { witness: false }), quoter);
      expect(await row(ok.id)).toMatchObject({ witnessCharge: "0.00" });
    });

    it("an Admin can clear the percentage with a reason, and set it again", async () => {
      await setSettings({ quoteWitnessPct: "10", quoteWitnessBase: "AFTER_DISCOUNT" });
      const { saveWitnessSettingsAction } = await import("@/lib/actions/quote-settings");
      current = await userFor(db, admin);
      expect(await saveWitnessSettingsAction({ pct: "", base: "AFTER_DISCOUNT", reason: "No witness charge until ACDRI confirms" })).toMatchObject({ ok: true });
      expect(await readWitnessSettings(db)).toEqual({ pct: null, base: "AFTER_DISCOUNT" });
      expect((await historyOf())[0].summary).toContain("to no witness charge");
      expect(await saveWitnessSettingsAction({ pct: "10", base: "AFTER_DISCOUNT", reason: "ACDRI confirmed ten percent" })).toMatchObject({ ok: true });
      expect(await readWitnessSettings(db)).toEqual({ pct: 10, base: "AFTER_DISCOUNT" });
      current = null;
    });
  });
});
