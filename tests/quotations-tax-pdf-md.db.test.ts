/**
 * Issues #100, #101 and #102 on ACDRI's quotation, against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_quote_tax npx vitest run --project db tests/quotations-tax-pdf-md.db.test.ts
 *
 * - #100: a default GST line from Settings (the standard rate when "Tax rate" is empty), split into CGST + SGST for a customer in the home
 *   state and IGST for another state or abroad; a customer whose state is not known is refused in plain words, never guessed; the three
 *   amounts are saved on the quotation and add up to the paisa; the sheet gets the rows.
 * - #101: no PDF before the rate or discount is approved (the route says 409 with a sentence), for the quotation and for a version of it.
 * - #102: the MD cannot be taken out of the special-discount sign-off, by the save or by an old saved row.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { decideFlow, raiseFlow, cancelFlow } from "@/db/flow-writer";
import { createLead } from "@/db/lead-writer";
import { ensureFoundation, saveApprovalRule, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import { askQuotationApproval, contentOfQuotation, createAcdriQuotation, ensureQuoteDefaults, reviseAcdriQuotation, setAcdriStatus, updateAcdriQuotation, type QuoteSheetInput } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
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
let quoter = ""; // Level 2
let hod = ""; // Level 4, head of Environmental Testing
let agm = "";
let md = "";
let admin = "";
const companies = {} as Record<"same" | "gstinOnly" | "other" | "noState" | "abroad", { id: string; name: string }>;

const quote = async (id: string) => (await db.select().from(s.quotations).where(eq(s.quotations.id, id)))[0];
const paise = (v: string | null) => Math.round(Number(v ?? 0) * 100);
const setSettings = (v: Partial<typeof s.settings.$inferInsert>) => db.update(s.settings).set(v).where(eq(s.settings.id, 1));

async function leadFor(co: { id: string; name: string }) {
  const lead = await createLead(db, { title: `Test of ${co.name}`, companyId: co.id, companyName: co.name, contactName: "Demo Contact", phone: "9000100001", email: "demo@quote-tax.example", deptCodes: ["ENV"] });
  await markFeasible(db, lead.id);
  const [stage] = await db.select().from(s.crmStages).where(eq(s.crmStages.key, "quotation"));
  await db.update(s.leads).set({ stageId: stage.id }).where(eq(s.leads.id, lead.id));
  return lead;
}
const sheetFor = (leadId: string, co: { id: string }, over: Partial<QuoteSheetInput> = {}): QuoteSheetInput => ({
  leadId,
  companyId: co.id,
  contactId: null,
  deptCode: "ENV",
  subject: "Salt spray test",
  quoteDate: today,
  validUntil: addDays(today, 30),
  sacCode: "",
  leadTimeDays: null,
  kindAttention: "",
  contactDetails: "",
  contactEmail: "",
  refEmailSubject: "",
  refEmailDate: null,
  lines: [{ testDetails: "Salt spray, 96 hours", facility: "Salt spray chamber", ratePaise: 45_000, hours: 10 }],
  discountKinds: [],
  specialDiscountPct: null,
  paymentTermId: null,
  terms: "1) Test terms.",
  termsOverridden: false,
  ...over,
});
const make = async (co: { id: string; name: string }, over: Partial<QuoteSheetInput> = {}) => {
  const lead = await leadFor(co);
  return createAcdriQuotation(db, sheetFor(lead.id, co, over), quoter);
};

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Quotations: GST split, no PDF before approval, MD fixed (Issues #100, #101, #102)", () => {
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
    agm = await person(db, "Assistant GM Tester");
    md = await person(db, "Managing Director Tester");
    admin = await person(db, "Admin Tester");
    await giveLevel(db, quoter, 2);
    await giveLevel(db, hod, 4);
    await giveRole(db, admin, "Admin");
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [] });
    await saveLeaders(db, { AGM: [agm], MD: [md] });
    // Five customers: in the home state (state set), in the home state (only the GST number says so), in another state, with no state at all, and abroad.
    const base = { addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019" };
    companies.same = await createCompany(db, { name: "Demo Same State Works", ...base, stateCode: "27" });
    companies.gstinOnly = await createCompany(db, { name: "Demo Gst Number Works", ...base, gstRegistered: true, gstin: "27AABCU9603R1ZM" });
    companies.other = await createCompany(db, { name: "Demo Other State Works", ...base, city: "Bengaluru", pincode: "560001", stateCode: "29" });
    companies.noState = await createCompany(db, { name: "Demo No State Works" });
    companies.abroad = await createCompany(db, { name: "Demo Abroad Works", country: "Germany", city: "Berlin", pincode: "10115" });
  }, 300_000);

  describe("#100: the GST line and its split", () => {
    it("with no tax rate in Settings > Quotations the standard GST rate is used, and a customer in the home state gets CGST + SGST that add up to the tax", async () => {
      const q = await make(companies.same);
      const row = await quote(q.id);
      // 450000 paise of tests at 18% = 81000 paise of tax, half each.
      expect(paise(row.subtotal)).toBe(450_000);
      expect(paise(row.taxTotal)).toBe(81_000);
      expect([paise(row.cgst), paise(row.sgst), paise(row.igst)]).toEqual([40_500, 40_500, 0]);
      expect(paise(row.grandTotal)).toBe(531_000);
      expect(Number(row.taxRate)).toBe(18);
      const content = await contentOfQuotation(db, q.id);
      expect(content.taxMode).toBe("CGST_SGST");
    });

    it("the state is also read from the GST number when the company has no state of its own", async () => {
      const row = await quote((await make(companies.gstinOnly)).id);
      expect([paise(row.cgst), paise(row.sgst), paise(row.igst)]).toEqual([40_500, 40_500, 0]);
    });

    it("a customer in another state, or abroad, gets IGST for all of it", async () => {
      for (const co of [companies.other, companies.abroad]) {
        const row = await quote((await make(co)).id);
        expect([paise(row.cgst), paise(row.sgst), paise(row.igst)], co.name).toEqual([0, 0, 81_000]);
        expect(paise(row.taxTotal) + 450_000).toBe(paise(row.grandTotal));
      }
    });

    it("CGST and SGST are equal, each 9% of the taxable value rounded, and the tax is the two together (Pratik, 29 Dec 2026)", async () => {
      const q = await make(companies.same, { lines: [{ testDetails: "Odd amount", facility: "Salt spray chamber", ratePaise: 100_005, hours: 1 }] });
      const row = await quote(q.id);
      // 9% of 1,000.05 = 90.0045 -> 90.00 each (18% worked out once would be 180.01, which does not halve)
      expect(paise(row.taxTotal)).toBe(18_000);
      expect(paise(row.cgst)).toBe(9_000);
      expect(paise(row.sgst)).toBe(9_000);
      expect(paise(row.cgst) + paise(row.sgst)).toBe(paise(row.taxTotal));
    });

    it("a customer whose state is not known is refused in plain words, the tax is not guessed, and nothing is saved", async () => {
      const lead = await leadFor(companies.noState);
      const before = (await db.select().from(s.quotations)).length;
      await expect(createAcdriQuotation(db, sheetFor(lead.id, companies.noState), quoter)).rejects.toThrow(/customer's state is not known.*CGST \+ SGST or IGST.*add the state/i);
      expect((await db.select().from(s.quotations)).length).toBe(before);
    });

    it("with the tax rate set to 0 there is no tax, so no state is needed either", async () => {
      await setSettings({ quoteTaxRate: "0" });
      try {
        const row = await quote((await make(companies.noState)).id);
        expect([paise(row.taxTotal), paise(row.cgst), paise(row.sgst), paise(row.igst)]).toEqual([0, 0, 0, 0]);
        expect(paise(row.grandTotal)).toBe(450_000);
      } finally {
        await setSettings({ quoteTaxRate: null });
      }
    });

    it("the tax rate in Settings > Quotations wins over the standard rate, and changing a draft re-splits it", async () => {
      const q = await make(companies.same);
      await setSettings({ quoteTaxRate: "12" });
      try {
        const lead = (await quote(q.id)).leadId as string;
        await updateAcdriQuotation(db, q.id, sheetFor(lead, companies.same), quoter, "Settings changed");
        const row = await quote(q.id);
        expect(paise(row.taxTotal)).toBe(54_000);
        expect([paise(row.cgst), paise(row.sgst)]).toEqual([27_000, 27_000]);
        expect(Number(row.taxRate)).toBe(12);
      } finally {
        await setSettings({ quoteTaxRate: null });
      }
    });

    it("the sheet prints CGST and SGST rows, or one IGST row; an older quotation keeps its single tax row", async () => {
      const labels = async (id: string) => {
        const c = await contentOfQuotation(db, id);
        const sh = buildSheet({ content: c, quoteNo: "X/1", revLabel: "", org: { isoLine: "", orgName: "", letterhead: "", website: "", registeredOffice: "", cin: "", chequePayee: "" }, signs: [], discountLabels: {} });
        return { rows: sh.taxLines.map((t) => `${t.label}=${t.paise}`), total: sh.totals.totalPaise };
      };
      expect(await labels((await make(companies.same)).id)).toEqual({ rows: ["CGST @ 9%=40500", "SGST @ 9%=40500"], total: 531_000 });
      expect(await labels((await make(companies.other)).id)).toEqual({ rows: ["IGST @ 18%=81000"], total: 531_000 });
      const older = await make(companies.same);
      await db.update(s.quotations).set({ cgst: "0", sgst: "0", igst: "0" }).where(eq(s.quotations.id, older.id)); // as saved before the split existed
      expect((await labels(older.id)).rows).toEqual(["Tax at 18%=81000"]);
    });
  });

  describe("#101: no PDF before the rate or discount is approved", () => {
    const callPdf = async (id: string, qs = "") => {
      const { GET } = await import("@/app/(app)/quotations/[id]/pdf/route");
      return GET(new Request(`http://erp.test/quotations/${id}/pdf${qs}`), { params: Promise.resolve({ id }) } as never);
    };

    it("a quotation with a special discount is refused (409 and a plain sentence) until it is approved, then the PDF is given", async () => {
      const q = await make(companies.same, { specialDiscountPct: 4 });
      current = await userFor(db, admin);
      try {
        expect((await quote(q.id)).approvalState).toBe("TO_ASK");
        let r = await callPdf(q.id);
        expect(r.status).toBe(409);
        expect(await r.text()).toMatch(/needs approval first.*once it is approved/);
        expect((await callPdf(q.id, "?download=1")).status).toBe(409);
        const original = (await db.select().from(s.quoteRevisions).where(eq(s.quoteRevisions.quotationId, q.id)))[0];
        expect((await callPdf(q.id, `?version=${original.id}`)).status, "the first issue is the same unapproved content").toBe(409);

        const asked = await askQuotationApproval(db, q.id, hod, "A large customer, asked by the MD");
        expect((await quote(q.id)).approvalState).toBe("WAITING");
        r = await callPdf(q.id);
        expect(r.status).toBe(409);
        expect(await r.text()).toMatch(/waiting for the approval/);

        await decideFlow(db, asked.id, agm, "REJECT", "Not for this customer");
        expect((await quote(q.id)).approvalState).toBe("REJECTED");
        r = await callPdf(q.id);
        expect(r.status).toBe(409);
        expect(await r.text()).toMatch(/not given/);

        // Ask again after a change, approve it, and the PDF is given.
        await updateAcdriQuotation(db, q.id, sheetFor((await quote(q.id)).leadId as string, companies.same, { specialDiscountPct: 4, subject: "Salt spray test, changed" }), quoter, "Changed after the answer");
        const again = await askQuotationApproval(db, q.id, hod, "Asking again with a new subject");
        await decideFlow(db, again.id, agm, "APPROVE", "Fine for this customer");
        await decideFlow(db, again.id, md, "APPROVE", "Approved for this customer");
        expect((await quote(q.id)).approvalState).toBe("APPROVED");
        r = await callPdf(q.id);
        expect(r.status).toBe(200);
        expect(r.headers.get("Content-Type")).toBe("application/pdf");
        expect(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
      } finally {
        current = null;
      }
    });

    it("a quotation that needs no approval is given at once, and a revision still waiting for approval is refused while the quotation itself is not", async () => {
      const [term] = await db.select().from(s.crmPaymentTerms).orderBy(s.crmPaymentTerms.sortOrder);
      const q = await make(companies.same, { paymentTermId: term.id });
      current = await userFor(db, admin);
      try {
        expect((await callPdf(q.id)).status).toBe(200);
        await setAcdriStatus(db, q.id, "SENT", quoter);
        const lead = (await quote(q.id)).leadId as string;
        const rev = await reviseAcdriQuotation(db, q.id, sheetFor(lead, companies.same, { specialDiscountPct: 3, paymentTermId: term.id }), quoter, { kind: "REVISION", reason: "The customer wants a special discount" });
        const [row] = await db.select().from(s.quoteRevisions).where(eq(s.quoteRevisions.quotationId, q.id)).orderBy(s.quoteRevisions.createdAt);
        const waiting = (await db.select().from(s.quoteRevisions).where(eq(s.quoteRevisions.quotationId, q.id))).find((x) => x.no > 0);
        expect(["TO_ASK", "WAITING"]).toContain(waiting?.status);
        expect(rev.applied).toBe(false);
        const r = await callPdf(q.id, `?version=${waiting?.id}`);
        expect(r.status).toBe(409);
        expect(await r.text()).toMatch(/revision is waiting for approval/);
        expect((await callPdf(q.id)).status, "the quotation as it stands is still approved").toBe(200);
        expect((await callPdf(q.id, `?version=${row.id}`)).status, "and so is its first issue").toBe(200);
      } finally {
        current = null;
      }
    });
  });

  describe("#102: the MD stays in the special-discount sign-off", () => {
    const row1 = async () => (await db.select().from(s.approvalRules).where(eq(s.approvalRules.key, "quote_special_rate")))[0];

    it("a save that takes the MD out of the final approval is refused with a plain sentence and changes nothing; adding people is fine", async () => {
      const before = await row1();
      expect(before.finalApprovers).toContain("md");
      const input = { requestedBy: before.requestedBy, first: before.firstApprovers, note: before.note };
      await expect(saveApprovalRule(db, "quote_special_rate", { ...input, final: ["agm"] }, admin)).rejects.toThrow("The MD always approves a special discount. You can add people, but not remove the MD.");
      expect((await row1()).finalApprovers).toEqual(before.finalApprovers);
      await expect(saveApprovalRule(db, "quote_special_rate", { ...input, final: ["agm", "level:11"] }, admin)).rejects.toThrow(/MD always approves/);
      await saveApprovalRule(db, "quote_special_rate", { ...input, final: ["md", "level:11"] }, admin);
      expect((await row1()).finalApprovers).toEqual(["md", "level:11"]);
      await saveApprovalRule(db, "quote_special_rate", { ...input, final: before.finalApprovers }, admin);
      // Other rows can still be changed freely.
      const [other] = await db.select().from(s.approvalRules).where(eq(s.approvalRules.key, "quote_revision"));
      await saveApprovalRule(db, "quote_revision", { requestedBy: other.requestedBy, first: other.firstApprovers, final: other.finalApprovers, note: other.note }, admin);
    });

    it("the Settings action says the same, and a row that was already saved without the MD still asks the MD when an approval is raised", async () => {
      const { saveApprovalRuleAction } = await import("@/lib/actions/org");
      current = await userFor(db, admin);
      const before = await row1();
      try {
        const r = await saveApprovalRuleAction({ key: "quote_special_rate", requestedBy: before.requestedBy, first: before.firstApprovers, final: ["agm"], note: before.note, reason: "Trying to take the MD out" });
        expect(r).toMatchObject({ ok: false, message: "The MD always approves a special discount. You can add people, but not remove the MD." });
      } finally {
        current = null;
      }
      // Data that is already wrong (saved before this rule): the approval is still asked of the MD.
      await db.update(s.approvalRules).set({ finalApprovers: ["agm"] }).where(eq(s.approvalRules.key, "quote_special_rate"));
      try {
        const flow = await raiseFlow(db, { ruleKey: "quote_special_rate", subjectKind: "general", subjectLabel: "A special rate", summary: "A special rate for a customer", reason: "A good reason for it", requestedBy: hod, deptCode: "ENV" });
        expect(flow.finalTokens).toContain("md");
        await cancelFlow(db, flow.id, hod, "Asked by mistake");
      } finally {
        await db.update(s.approvalRules).set({ finalApprovers: before.finalApprovers }).where(eq(s.approvalRules.key, "quote_special_rate"));
      }
    });
  });
});
