/**
 * Quotations (Module 4), against a real database. Run it on its OWN test database, because database tests drop and rebuild the one
 * they use and other sessions share the default one:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_quotes npx vitest run tests/quotes-module4.db.test.ts
 *
 * - the approval flow: who may ask, first approval then final approval, a reason every time, nobody approves their own request,
 *   one waiting request per subject, only the person who asked can withdraw it;
 * - quotations on ACDRI's sheet: made only from an enquiry at a quoting step, numbers that are never reused, a reason for a backdated
 *   date, a payment term that is never picked for staff, the draft customer a quotation hangs on;
 * - rates and discounts: a rate that differs from the authorised one waits for approval (row 1), an approval or a rejection moves the
 *   quotation on, MCCIA/MSME ticks need a current certificate, ticked discounts combine up to the maximum, a special discount needs row 1;
 * - revisions R1, R2 (approval only when a rate is below the approved one or the payment terms change), supplementary quotations S1,
 *   cancelling, negotiation rounds, marking accepted or rejected;
 * - the red flag on a suspicious customer, only after the escalation is approved;
 * - the Test Request Form: built once for an enquiry, queued in the outbox, the HOD told, sent and received dates, the reminder.
 */
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany, saveCertificate } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { cancelFlow, decideFlow, mayAsk, raiseFlow } from "@/db/flow-writer";
import { createLead } from "@/db/lead-writer";
import { ensureFoundation, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import {
  addCompanyIssue,
  addNegotiation,
  askQuotationApproval,
  cancelAcdriQuotation,
  contentOfQuotation,
  createAcdriQuotation,
  ensureQuoteDefaults,
  reviseAcdriQuotation,
  setAcdriStatus,
  STAGE_NOT_QUOTABLE,
  takeQuoteNumber,
  updateAcdriQuotation,
  type QuoteSheetInput,
} from "@/db/quote-acdri-writer";
import { loadToAsk } from "@/db/quote-to-ask";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { moduleIsOn } from "@/db/module-switch";
import { afterMoveForQuotes, buildTrf, markTrf, sendOutboxItem, sendTrfReminders } from "@/db/trf-writer";
import { buildGrants } from "@/lib/auth/can";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { mayOpenFile } from "@/lib/file-access";
import { setActivityHook } from "@/lib/auth/actor";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb, markFeasible } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it (some imports reach @/db before this file has made its database)
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const today = todayInIndia();
let neha = ""; // Level 2, the quotation person
let hod = ""; // Level 4 and the head of Environmental Testing
let agm = "";
let md = "";
let company: { id: string; name: string };
let lead: { id: string };
let termA = "";
let termB = "";

const person = async (name: string) => {
  const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
  const [u] = await db
    .insert(s.appUsers)
    .values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.test`, canSignIn: true })
    .returning({ id: s.appUsers.id });
  return u.id;
};
const giveLevel = async (userId: string, level: number) => {
  const [r] = await db.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.authorityLevel, level));
  await db.insert(s.userRoles).values({ userId, roleId: r.id });
};
const stageByKey = async (key: string) => (await db.select().from(s.crmStages).where(eq(s.crmStages.key, key)))[0];
/** ACDRI's Test Request Form stage (a stage of its own after "NDA, if required", issue #99); made here only if the database somehow lacks it. */
async function trfStage() {
  const found = await stageByKey("test_request_form");
  if (found) return found;
  const [row] = await db.insert(s.crmStages).values({ key: "test_request_form", name: "Test Request Form (kept)", color: "grey", type: "OPEN", probability: 15, sortOrder: 99 }).returning();
  return row;
}
const quote = async (id: string) => (await db.select().from(s.quotations).where(eq(s.quotations.id, id)))[0];
const request = async (id: string | null) => (await db.select().from(s.flowRequests).where(eq(s.flowRequests.id, id ?? "00000000-0000-4000-8000-000000000000")))[0];
const seqOf = (no: string) => Number(no.split("/").at(-1));

const sheet = (over: Partial<QuoteSheetInput> = {}): QuoteSheetInput => ({
  leadId: lead.id,
  companyId: company.id,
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
const line = (ratePaise: number, hours = 10) => [{ testDetails: "Salt spray, 96 hours", facility: "Salt spray chamber", ratePaise, hours }];

/** The AGM, then the MD, approve a row-1 request. */
async function approveRow1(requestId: string) {
  await decideFlow(db, requestId, agm, "APPROVE", "Rates are fine for this customer.");
  return decideFlow(db, requestId, md, "APPROVE", "Approved for this quotation.");
}

describe.skipIf(skip)("Quotations (Module 4, database)", () => {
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
    // ACDRI's stages are in place, so making a quotation must not push the enquiry to one of the older, plain stages (the starting choice
    // for "move the enquiry after a quotation is made"): it would leave the quoting steps and the next quotation would be refused.
    await db.update(s.settings).set({ quoteCreatedMoveToStageId: null }).where(eq(s.settings.id, 1));
    await db.update(s.settings).set({ quoteNumberPrefix: "TST", quoteTaxRate: null, quoteMaxDiscountPct: null, trfReminderDays: null, quoteCounterScope: "INSTITUTE", quoteCounterReset: "YEAR" }).where(eq(s.settings.id, 1));

    neha = await person("Neha Quote-Test");
    hod = await person("Hari HOD-Test");
    agm = await person("Asha AGM-Test");
    md = await person("Mohan MD-Test");
    await giveLevel(neha, 2);
    await giveLevel(hod, 4);
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [] });
    await saveLeaders(db, { AGM: [agm], MD: [md] });

    const terms = await db.select().from(s.crmPaymentTerms).orderBy(s.crmPaymentTerms.sortOrder);
    expect(terms.length, "the starting payment terms").toBeGreaterThanOrEqual(2);
    termA = terms[0].id;
    termB = terms[1].id;

    // The customer has a type (OEM): a facility with list rates needs it to tell which rate applies (Issue #113).
    const [oemType] = await db.select().from(s.crmCustomerTypes).where(eq(s.crmCustomerTypes.name, "OEM"));
    company = await createCompany(db, { name: "Quote Test Works Pvt Ltd", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", gstRegistered: true, gstin: "27AABCU9603R1ZM", typeIds: [oemType.id] });
    lead = await createLead(db, { title: "Salt spray test of 12 housings", companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000000001", email: "asha@quote-test.example", deptCodes: ["ENV"] });
    await markFeasible(db, lead.id);
  }, 240_000);
  afterAll(() => pool.end());

  describe("the approval flow", () => {
    it("every request needs a reason, a known action, and a person the table lets ask", async () => {
      const base = { ruleKey: "quote_special_rate", subjectKind: "general", subjectLabel: "A special rate", summary: "A special rate for a customer", deptCode: "ENV" };
      await expect(raiseFlow(db, { ...base, reason: "no", requestedBy: hod })).rejects.toThrow(/at least 5 letters/);
      await expect(raiseFlow(db, { ...base, ruleKey: "no_such_action", reason: "A good reason", requestedBy: hod })).rejects.toThrow(/not in the approval table/);
      // Row 1 is asked by Level 4 (HOD): the quotation person is not listed for it.
      await expect(raiseFlow(db, { ...base, reason: "A good reason", requestedBy: neha })).rejects.toThrow(/does not list you/);
      const ok = await raiseFlow(db, { ...base, reason: "A good reason", requestedBy: hod });
      expect(ok).toMatchObject({ status: "WAITING", stage: "FIRST" });
      expect(ok.firstTokens).toEqual(["agm"]);
      expect(ok.finalTokens).toEqual(["md"]);
      await cancelFlow(db, ok.id, hod, "Asked by mistake");
    });

    it("rows 1, 17 and 23 are asked for by the people the table lists, and nobody else: not the quotation person, not the AGM", async () => {
      const ninth = await person("Nina Level-Nine");
      await giveLevel(ninth, 9);
      for (const ruleKey of ["quote_special_rate", "rate_contract", "suspicious_party_escalation"]) {
        expect(await mayAsk(db, ruleKey, neha), `${ruleKey}: not the quotation person`).toBe(false);
        expect(await mayAsk(db, ruleKey, agm), `${ruleKey}: not the AGM`).toBe(false);
        expect(await mayAsk(db, ruleKey, hod), `${ruleKey}: the HOD`).toBe(true);
      }
      expect(await mayAsk(db, "rate_contract", ninth), "row 17 is also asked by Level 9").toBe(true);
      expect(await mayAsk(db, "quote_special_rate", ninth)).toBe(false);
      expect(await mayAsk(db, "suspicious_party_escalation", ninth)).toBe(false);
      const common = { subjectKind: "general", subjectLabel: "A request", summary: "A request for a test", reason: "A good reason", deptCode: "ENV" };
      await expect(raiseFlow(db, { ...common, ruleKey: "rate_contract", requestedBy: neha })).rejects.toThrow(/does not list you/);
      await expect(raiseFlow(db, { ...common, ruleKey: "suspicious_party_escalation", requestedBy: neha })).rejects.toThrow(/does not list you/);
      const contract = await raiseFlow(db, { ...common, ruleKey: "rate_contract", requestedBy: ninth });
      expect(contract.status).toBe("WAITING");
      await cancelFlow(db, contract.id, ninth, "Asked by mistake");
    });

    it("first approval, then final approval; each needs a reason, the wrong person is refused, and the answer is kept", async () => {
      const r = await raiseFlow(db, { ruleKey: "quote_special_rate", subjectKind: "general", subjectLabel: "Rate A", summary: "Rate A for a customer", reason: "Customer buys every month", requestedBy: hod, deptCode: "ENV" });
      await expect(decideFlow(db, r.id, md, "APPROVE", "Looks fine to me")).rejects.toThrow(/not asked of you/); // the MD comes second
      await expect(decideFlow(db, r.id, agm, "APPROVE", "ok")).rejects.toThrow(/at least 5 letters/);
      const first = await decideFlow(db, r.id, agm, "APPROVE", "The rate is within what we allow");
      expect(first).toMatchObject({ status: "WAITING", stage: "FINAL" });
      await expect(decideFlow(db, r.id, agm, "APPROVE", "Approving a second time")).rejects.toThrow();
      const done = await decideFlow(db, r.id, md, "APPROVE", "Approved for this customer");
      expect(done.status).toBe("APPROVED");
      expect(done.decidedAt).not.toBeNull();
      const steps = await db.select().from(s.flowSteps).where(eq(s.flowSteps.requestId, r.id)).orderBy(s.flowSteps.id);
      expect(steps.map((x) => x.action)).toEqual(["RAISE", "APPROVE", "APPROVE"]);
      expect(steps.every((x) => x.reason.length >= 5)).toBe(true);
      await expect(decideFlow(db, r.id, md, "APPROVE", "Once more please")).rejects.toThrow(/already approved/);
    });

    it("one rejection ends it; nobody decides their own request; one waiting request per subject; only the asker withdraws", async () => {
      const subject = "00000000-0000-4000-8000-0000000000a1";
      const mk = (requestedBy: string, checkRequester?: boolean) =>
        raiseFlow(db, { ruleKey: "quote_special_rate", subjectKind: "general", subjectId: subject, subjectLabel: "Rate B", summary: "Rate B for a customer", reason: "Customer asked for it", requestedBy, deptCode: "ENV", checkRequester });
      const r = await mk(hod);
      await expect(mk(hod)).rejects.toThrow(/already a request waiting/);
      await expect(cancelFlow(db, r.id, agm, "Not mine to withdraw")).rejects.toThrow(/Only the person who asked/);
      expect((await decideFlow(db, r.id, agm, "REJECT", "The rate is too low for this test")).status).toBe("REJECTED");
      await expect(decideFlow(db, r.id, md, "APPROVE", "Changing my mind later")).rejects.toThrow(/already rejected/);
      // A new request for the same subject can be asked once the first is finished; the AGM may not decide their own.
      const own = await mk(agm, false); // a module that checked its own permission first
      await expect(decideFlow(db, own.id, agm, "APPROVE", "Approving my own request")).rejects.toThrow(/own request/);
      const gone = await cancelFlow(db, own.id, agm, "I do not need it any more");
      expect(gone.status).toBe("CANCELLED");
      await expect(decideFlow(db, own.id, md, "APPROVE", "Too late for this one")).rejects.toThrow(/already cancelled/);
    });
  });

  describe("quotations on ACDRI's sheet", () => {
    let q1 = { id: "", quoteNo: "" };

    it("are made only from an enquiry at a quoting step", async () => {
      await expect(createAcdriQuotation(db, sheet(), neha)).rejects.toThrow(STAGE_NOT_QUOTABLE);
      const quotation = await stageByKey("quotation");
      expect(quotation, "ACDRI's Quotation step").toBeTruthy();
      await db.update(s.leads).set({ stageId: quotation.id }).where(eq(s.leads.id, lead.id));
      q1 = await createAcdriQuotation(db, sheet(), neha);
      expect(q1.quoteNo).toMatch(/^TST\/ENV\/\d{4}\/\d+$/);
    });

    it("hang on a draft customer that is never listed, and keep a copy of the company as it was", async () => {
      const q = await quote(q1.id);
      expect(q).toMatchObject({ layout: "ACDRI", status: "DRAFT", approvalState: "NONE", deptCode: "ENV" });
      const [cust] = await db.select().from(s.customers).where(eq(s.customers.id, q.customerId));
      expect(cust.crmCompanyId).toBe(company.id);
      expect(q.companySnapshot).toMatchObject({ name: "Quote Test Works Pvt Ltd", gstin: "27AABCU9603R1ZM" });
      const revs = await db.select().from(s.quoteRevisions).where(eq(s.quoteRevisions.quotationId, q1.id));
      expect(revs.map((r) => r.label)).toEqual(["Original"]);
    });

    it("numbers run on and are never reused, even after a quotation is cancelled", async () => {
      const second = await createAcdriQuotation(db, sheet(), neha);
      expect(seqOf(second.quoteNo)).toBe(seqOf(q1.quoteNo) + 1);
      await cancelAcdriQuotation(db, second.id, neha, "Made for the wrong customer");
      const third = await createAcdriQuotation(db, sheet(), neha);
      expect(seqOf(third.quoteNo)).toBe(seqOf(q1.quoteNo) + 2);
      const cancelled = await quote(second.id);
      expect(cancelled.cancelledAt).not.toBeNull();
      expect(cancelled.cancelReason).toBe("Made for the wrong customer");
      await expect(updateAcdriQuotation(db, second.id, sheet(), neha, "Trying to change it")).rejects.toThrow(/was cancelled/);
      await expect(cancelAcdriQuotation(db, third.id, neha, "no")).rejects.toThrow(/at least 5 letters/);
    });

    it("refuse to make a quotation while the running number has not been chosen in Settings", async () => {
      await db.update(s.settings).set({ quoteCounterScope: null, quoteCounterReset: null }).where(eq(s.settings.id, 1));
      try {
        await expect(createAcdriQuotation(db, sheet(), neha)).rejects.toThrow(/not set up yet|not been chosen|choose/i);
        await db.update(s.settings).set({ quoteCounterScope: "INSTITUTE" }).where(eq(s.settings.id, 1));
        await expect(createAcdriQuotation(db, sheet(), neha)).rejects.toThrow(/not set up yet|not been chosen|choose/i);
      } finally {
        await db.update(s.settings).set({ quoteCounterScope: "INSTITUTE", quoteCounterReset: "YEAR" }).where(eq(s.settings.id, 1));
      }
    });

    it("count as chosen: per department or institute-wide, and again each month or each financial year", async () => {
      const base = { quoteNumberPattern: "{prefix}/{dept}/{mm}{yy}/{seq}", quoteNumberPrefix: "CNT" };
      const take = async (scope: string, reset: string, dept: string, date: string) =>
        db.transaction((tx) => takeQuoteNumber(tx, { ...base, quoteCounterScope: scope, quoteCounterReset: reset }, dept, date));
      // Every combination uses its own counters, so they cannot disturb the other tests or each other.
      const a1 = await take("DEPARTMENT", "MONTH", "AAA", "2031-05-10");
      const a2 = await take("DEPARTMENT", "MONTH", "AAA", "2031-05-20");
      const b1 = await take("DEPARTMENT", "MONTH", "BBB", "2031-05-21");
      expect([a1.seq, a2.seq, b1.seq], "each department counts on its own").toEqual([1, 2, 1]);
      const a3 = await take("DEPARTMENT", "MONTH", "AAA", "2031-06-02");
      expect(a3.seq, "a new month starts again").toBe(1);
      expect(a3.quoteNo).toBe("CNT/AAA/0631/1");
      const i1 = await take("INSTITUTE", "MONTH", "AAA", "2031-05-10");
      const i2 = await take("INSTITUTE", "MONTH", "BBB", "2031-05-11");
      expect([i1.seq, i2.seq], "one counter for the whole institute").toEqual([1, 2]);
      const y1 = await take("INSTITUTE", "YEAR", "AAA", "2031-05-10"); // financial year 2031-32
      const y2 = await take("INSTITUTE", "YEAR", "AAA", "2032-02-10"); // still 2031-32
      const y3 = await take("INSTITUTE", "YEAR", "AAA", "2032-04-02"); // 2032-33 starts on 1 April
      expect([y1.seq, y2.seq, y3.seq]).toEqual([1, 2, 1]);
      // The counter key is kept on the quotation (the counter and its number must stay unique together).
      expect(new Set([a1.fy, b1.fy, a3.fy, i1.fy, y1.fy, y3.fy]).size).toBe(6);
    });

    it("never use a number twice, even when the counter is reset or the choice changed later", async () => {
      const first = await createAcdriQuotation(db, sheet(), neha);
      // Wind the counter back to hand out the same number again: the used number is skipped.
      const { fy, seq } = await quote(first.id);
      await db.execute(sql`update quote_counters set last_seq = ${seq - 1} where fy = ${fy}`);
      const next = await createAcdriQuotation(db, sheet(), neha);
      expect(next.quoteNo).not.toBe(first.quoteNo);
    });

    it("check the lines in plain words, and a past date needs a reason", async () => {
      await expect(createAcdriQuotation(db, sheet({ lines: [] }), neha)).rejects.toThrow(/at least one line/);
      await expect(createAcdriQuotation(db, sheet({ lines: line(45_000, 0) }), neha)).rejects.toThrow(/Line 1: Please enter the number of hours/);
      await expect(createAcdriQuotation(db, sheet({ subject: "  " }), neha)).rejects.toThrow(/subject/);
      await expect(createAcdriQuotation(db, sheet({ validUntil: addDays(today, -1) }), neha)).rejects.toThrow(/Valid until/);
      const past = addDays(today, -3);
      await expect(createAcdriQuotation(db, sheet({ quoteDate: past, validUntil: addDays(past, 30) }), neha)).rejects.toThrow(/dated in the past/);
      const ok = await createAcdriQuotation(db, sheet({ quoteDate: past, validUntil: addDays(past, 30) }), neha, "The customer asked for the earlier date");
      expect((await quote(ok.id)).quoteDate).toBe(past);
    });

    it("the payment term is never picked for staff: sending needs one, and only a sent quotation can be accepted", async () => {
      await expect(setAcdriStatus(db, q1.id, "SENT", neha)).rejects.toThrow(/choose the payment terms/);
      await expect(setAcdriStatus(db, q1.id, "ACCEPTED", neha, "Customer said yes")).rejects.toThrow(/Only a quotation that was sent/);
      await updateAcdriQuotation(db, q1.id, sheet({ paymentTermId: termA }), neha, "Chose the payment terms");
      await setAcdriStatus(db, q1.id, "SENT", neha);
      expect((await quote(q1.id)).status).toBe("SENT");
      await expect(setAcdriStatus(db, q1.id, "DRAFT", neha)).rejects.toThrow(/cannot go back to a draft/);
      await expect(setAcdriStatus(db, q1.id, "ACCEPTED", neha)).rejects.toThrow(/at least 5 letters/);
      await expect(updateAcdriQuotation(db, q1.id, sheet({ paymentTermId: termA }), neha, "Changing a sent one")).rejects.toThrow();
    });

    it("payment terms can be written by hand (Other): printed, enough to send, and kept in History", async () => {
      const q = await createAcdriQuotation(db, sheet({ lines: line(45_000), paymentTermsOther: "  50% advance,  rest on delivery " }), neha);
      expect(await quote(q.id)).toMatchObject({ paymentTermId: null, paymentTermsText: "50% advance, rest on delivery" });
      const said: string[] = [];
      setActivityHook(async (_c, e) => void said.push(e.summary));
      await updateAcdriQuotation(db, q.id, sheet({ lines: line(45_000), paymentTermsOther: "Full advance" }), neha, "The customer agreed");
      setActivityHook(async () => {});
      expect(said.at(-1)).toMatch(/Payment terms \(Other\): "Full advance", before "50% advance, rest on delivery"/);
      await expect(updateAcdriQuotation(db, q.id, sheet({ lines: line(45_000), paymentTermsOther: "x".repeat(301) }), neha, "Too long a text")).rejects.toThrow(/under 300/);
      await setAcdriStatus(db, q.id, "SENT", neha);
      // Something chosen from the list wins over words left behind in the box.
      const listed = await createAcdriQuotation(db, sheet({ lines: line(45_000), paymentTermId: termA, paymentTermsOther: "Ignored" }), neha);
      expect((await quote(listed.id)).paymentTermsText).not.toBe("Ignored");
    });

    it("negotiation rounds are numbered 1, 2, 3", async () => {
      await expect(addNegotiation(db, q1.id, { heldOn: today, note: "x" }, neha)).rejects.toThrow(/what was discussed/);
      const a = await addNegotiation(db, q1.id, { heldOn: addDays(today, -2), note: "The customer asked for a lower rate." }, neha);
      const b = await addNegotiation(db, q1.id, { heldOn: today, note: "We offered a longer payment term instead." }, neha);
      expect([a.roundNo, b.roundNo]).toEqual([1, 2]);
    });

    it("a customer issue is noted for later quotations", async () => {
      await expect(addCompanyIssue(db, company.id, "late", neha)).rejects.toThrow(/few words/);
      await addCompanyIssue(db, company.id, "Paid the last invoice two months late.", neha);
      const issues = await db.select().from(s.companyIssues).where(eq(s.companyIssues.companyId, company.id));
      expect(issues.map((i) => i.note)).toEqual(["Paid the last invoice two months late."]);
    });
  });

  describe("rates, deviations and discounts", () => {
    beforeAll(async () => {
      await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Salt spray chamber", ratePerHour: "450.00", sortOrder: 0 });
    });

    /** A quotation made by the quotation person, then asked for by the head of the department (row 1 is asked by Level 4). */
    const askedByHod = async (id: string, reason = "The customer buys every month") => (await askQuotationApproval(db, id, hod, reason)).id;

    it("a rate that matches the authorised one needs no approval; a different one waits for the HOD to ask, then the AGM, then the MD (row 1)", async () => {
      const same = await createAcdriQuotation(db, sheet({ lines: line(45_000) }), neha);
      expect(same).toMatchObject({ approvalRequestId: null, needsAsk: false });
      expect(await quote(same.id)).toMatchObject({ approvalState: "NONE" });
      const low = await createAcdriQuotation(db, sheet({ lines: line(40_000) }), neha);
      // The quotation person is not listed for row 1: nothing is raised yet, and the HOD is told.
      expect(low).toMatchObject({ approvalRequestId: null, needsAsk: true });
      expect(await quote(low.id)).toMatchObject({ approvalState: "TO_ASK", approvalRequestId: null });
      const told = await db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, hod), eq(hrNotifications.kind, "approval")));
      expect(told.some((n) => n.link === `/quotations/${low.id}`), "the HOD is told it waits for their request").toBe(true);
      await expect(setAcdriStatus(db, low.id, "SENT", neha)).rejects.toThrow(/needs approval first/);
      // Only a person the table lists may ask; the reason is needed.
      await expect(askQuotationApproval(db, low.id, neha, "Please approve this rate")).rejects.toThrow(/does not list you/);
      await expect(askQuotationApproval(db, low.id, hod, "no")).rejects.toThrow(/at least 5 letters/);
      const requestId = await askedByHod(low.id);
      expect(await quote(low.id)).toMatchObject({ approvalState: "WAITING", approvalRequestId: requestId });
      expect(await request(requestId)).toMatchObject({ ruleKey: "quote_special_rate", status: "WAITING", stage: "FIRST", subjectKind: "quote_rate", requestedBy: hod });
      await expect(askedByHod(low.id)).rejects.toThrow(/Nothing on this quotation is waiting|already a request waiting/);
      await expect(updateAcdriQuotation(db, low.id, sheet({ lines: line(40_000), paymentTermId: termA }), neha, "Changing it while it waits")).rejects.toThrow(/waiting for approval/);
      await expect(setAcdriStatus(db, low.id, "SENT", neha)).rejects.toThrow(/waiting for approval/);
      await decideFlow(db, requestId, agm, "APPROVE", "Within what we allow");
      expect((await quote(low.id)).approvalState).toBe("WAITING"); // the MD is still to answer
      await decideFlow(db, requestId, md, "APPROVE", "Approved for this customer");
      expect((await quote(low.id)).approvalState).toBe("APPROVED");
    });

    it("a quotation waiting for the HOD to ask is listed in My approvals for the HOD of its department only, until it is asked", async () => {
      const hod2 = await person("Hema HOD-Other");
      await giveLevel(hod2, 4);
      await saveDeptPeople(db, "RPL", { head: hod2, assistants: [] });
      const low = await createAcdriQuotation(db, sheet({ lines: line(39_000) }), neha);
      const mine = await loadToAsk(db, hod);
      expect(mine.canAsk).toBe(true);
      const item = mine.items.find((i) => i.quotationId === low.id);
      expect(item).toMatchObject({ label: "", quoteNo: low.quoteNo, deptCode: "ENV", company: company.name });
      expect(item?.madeBy).toBe("Neha Quote-Test");
      // A Level 4 person of another department may ask in general, but is not the one told for an Environmental Testing quotation.
      const other = await loadToAsk(db, hod2);
      expect(other.canAsk).toBe(true);
      expect(other.items.some((i) => i.quotationId === low.id)).toBe(false);
      // The quotation person and the AGM are not listed for row 1: no section for them.
      expect(await loadToAsk(db, neha)).toEqual({ canAsk: false, items: [] });
      expect(await loadToAsk(db, agm)).toEqual({ canAsk: false, items: [] });
      await askQuotationApproval(db, low.id, hod, "Regular customer, the rate was agreed");
      expect((await loadToAsk(db, hod)).items.some((i) => i.quotationId === low.id), "gone once asked").toBe(false);
    });

    it("when the HOD saves a quotation with a different rate, the request is raised at once", async () => {
      const q = await createAcdriQuotation(db, sheet({ lines: line(41_000) }), hod);
      expect(q.needsAsk).toBe(false);
      expect(q.approvalRequestId).not.toBeNull();
      expect(await quote(q.id)).toMatchObject({ approvalState: "WAITING" });
      expect(await request(q.approvalRequestId)).toMatchObject({ requestedBy: hod, status: "WAITING" });
    });

    it("a rejection stops the quotation being sent until it is changed and asked for again by the HOD", async () => {
      const low = await createAcdriQuotation(db, sheet({ lines: line(30_000), paymentTermId: termA }), neha);
      const requestId = await askedByHod(low.id);
      await decideFlow(db, requestId, agm, "REJECT", "Too far below the list rate");
      expect((await quote(low.id)).approvalState).toBe("REJECTED");
      await expect(setAcdriStatus(db, low.id, "SENT", neha)).rejects.toThrow(/not given/);
      await expect(askQuotationApproval(db, low.id, neha, "Asking again please")).rejects.toThrow(/does not list you/);
      const again = await askQuotationApproval(db, low.id, hod, "The customer will order twice as much");
      expect(again.id).not.toBe(requestId);
      expect(await quote(low.id)).toMatchObject({ approvalState: "WAITING", approvalRequestId: again.id });
    });

    it("a customer's rate card is the authorised rate for that customer, only while it is in force", async () => {
      await db.insert(s.quoteRates).values({ companyId: company.id, kind: "CARD", deptCode: "ENV", facility: "Salt spray chamber", ratePerHour: "420.00", validFrom: addDays(today, -10), validTo: null, note: "Test rate card", status: "ACTIVE" });
      const onCard = await createAcdriQuotation(db, sheet({ lines: line(42_000) }), neha);
      expect(onCard.approvalRequestId, "the card rate is what is authorised").toBeNull();
      const onList = await createAcdriQuotation(db, sheet({ lines: line(45_000) }), neha);
      expect(onList.needsAsk, "the list rate now differs from the card").toBe(true);
      await db.update(s.quoteRates).set({ validTo: addDays(today, -1) }).where(eq(s.quoteRates.companyId, company.id));
      const ended = await createAcdriQuotation(db, sheet({ lines: line(45_000) }), neha);
      expect(ended.needsAsk, "an ended card is ignored").toBe(false);
      expect(ended.approvalRequestId).toBeNull();
    });

    it("MCCIA and MSME ticks need a certificate that has not run out; Startup and Incubatee do not", async () => {
      await expect(createAcdriQuotation(db, sheet({ discountKinds: ["MSME"] }), neha)).rejects.toThrow(/no MSME certificate/);
      await expect(createAcdriQuotation(db, sheet({ discountKinds: ["MCCIA"] }), neha)).rejects.toThrow(/no MCCIA certificate/);
      await expect(createAcdriQuotation(db, sheet({ discountKinds: ["FREE"] }), neha)).rejects.toThrow(/not one of the tick boxes/);
      const certId = await saveCertificate(db, company.id, null, { kind: "MSME", number: "UDYAM-MH-01-0000001", expiresOn: addDays(today, -5) });
      await expect(createAcdriQuotation(db, sheet({ discountKinds: ["MSME"] }), neha)).rejects.toThrow(/ran out on/);
      await saveCertificate(db, company.id, certId, { kind: "MSME", number: "UDYAM-MH-01-0000001", expiresOn: addDays(today, 200) }, "Renewed");
      expect((await createAcdriQuotation(db, sheet({ discountKinds: ["MSME"] }), neha)).quoteNo).toBeTruthy();
      expect((await createAcdriQuotation(db, sheet({ discountKinds: ["STARTUP", "INCUBATEE"] }), neha)).quoteNo).toBeTruthy();
    });

    it("ticked discounts combine, cut to the maximum when one is set; empty percentages give nothing", async () => {
      const percent = (key: string, pct: string | null) => db.update(s.quoteDiscountKinds).set({ pct }).where(eq(s.quoteDiscountKinds.key, key));
      const pctOf = async (kinds: string[]) => (await contentOfQuotation(db, (await createAcdriQuotation(db, sheet({ discountKinds: kinds }), neha)).id)).discountPct;
      expect(await pctOf(["MSME", "STARTUP"]), "no percentages set yet").toBe(0);
      await percent("MSME", "5");
      await percent("STARTUP", "3");
      expect(await pctOf(["MSME", "STARTUP"])).toBe(8);
      await db.update(s.settings).set({ quoteMaxDiscountPct: "5" }).where(eq(s.settings.id, 1));
      expect(await pctOf(["MSME", "STARTUP"])).toBe(5);
      await db.update(s.settings).set({ quoteMaxDiscountPct: null }).where(eq(s.settings.id, 1));
    });

    it("a special discount always goes to row 1, asked by the HOD", async () => {
      const q = await createAcdriQuotation(db, sheet({ specialDiscountPct: 4 }), neha);
      expect(q.needsAsk).toBe(true);
      expect(await quote(q.id)).toMatchObject({ approvalState: "TO_ASK" });
      const requestId = (await askQuotationApproval(db, q.id, hod, "A big customer, asked by the MD")).id;
      expect((await request(requestId)).ruleKey).toBe("quote_special_rate");
      await expect(createAcdriQuotation(db, sheet({ specialDiscountPct: 150 }), neha)).rejects.toThrow(/more than 100/);
    });
  });

  describe("revisions and supplementary quotations", () => {
    let id = "";

    it("a draft is changed directly, so a revision of it is refused", async () => {
      const q = await createAcdriQuotation(db, sheet({ lines: line(45_000), paymentTermId: termA }), neha);
      id = q.id;
      await expect(reviseAcdriQuotation(db, id, sheet({ lines: line(45_000, 8) }), neha, { kind: "REVISION", reason: "Fewer hours" })).rejects.toThrow(/not been sent yet/);
      await setAcdriStatus(db, id, "SENT", neha);
    });

    it("R1: nothing below the approved rate and the same payment terms, so no approval and it applies at once", async () => {
      await expect(reviseAcdriQuotation(db, id, sheet({ lines: line(45_000, 8), paymentTermId: termA }), neha, { kind: "REVISION", reason: "no" })).rejects.toThrow(/at least 5 letters/);
      const r = await reviseAcdriQuotation(db, id, sheet({ lines: line(45_000, 8), paymentTermId: termA }), neha, { kind: "REVISION", reason: "The customer needs fewer hours" });
      expect(r).toMatchObject({ label: "R1", applied: true, requestId: null });
      expect(await quote(id)).toMatchObject({ revLabel: "R1", revisionNo: 1 });
      expect((await contentOfQuotation(db, id)).lines[0].hours).toBe(8);
    });

    it("R2: a rate below the approved one waits for row 2 (the HOD, then the AGM or MD) and applies only when approved", async () => {
      const r = await reviseAcdriQuotation(db, id, sheet({ lines: line(40_000, 8), paymentTermId: termA }), neha, { kind: "REVISION", reason: "Customer asked for a better rate" });
      expect(r).toMatchObject({ label: "R2", applied: false });
      expect((await quote(id)).revLabel, "the quotation still says R1").toBe("R1");
      expect((await contentOfQuotation(db, id)).lines[0].ratePaise).toBe(45_000);
      expect(await request(r.requestId)).toMatchObject({ ruleKey: "quote_revision", status: "WAITING" });
      await expect(reviseAcdriQuotation(db, id, sheet({ lines: line(41_000, 8), paymentTermId: termA }), neha, { kind: "REVISION", reason: "Another try" })).rejects.toThrow(/already waiting for approval/);
      await expect(decideFlow(db, r.requestId as string, agm, "APPROVE", "Skipping the HOD")).rejects.toThrow(/not asked of you/);
      await decideFlow(db, r.requestId as string, hod, "APPROVE", "The rate is acceptable");
      await decideFlow(db, r.requestId as string, agm, "APPROVE", "Approved");
      expect(await quote(id)).toMatchObject({ revLabel: "R2", revisionNo: 2 });
      expect((await contentOfQuotation(db, id)).lines[0].ratePaise).toBe(40_000);
    });

    it("R3: changed payment terms also need approval; a withdrawn revision leaves the quotation as it was and its number is not reused", async () => {
      const r = await reviseAcdriQuotation(db, id, sheet({ lines: line(40_000, 8), paymentTermId: termB }), neha, { kind: "REVISION", reason: "Customer wants other payment terms" });
      expect(r).toMatchObject({ label: "R3", applied: false });
      await cancelFlow(db, r.requestId as string, neha, "The customer withdrew the request");
      const revs = await db.select().from(s.quoteRevisions).where(and(eq(s.quoteRevisions.quotationId, id), eq(s.quoteRevisions.label, "R3")));
      expect(revs[0].status).toBe("CANCELLED");
      expect((await quote(id)).paymentTermId).toBe(termA);
      const next = await reviseAcdriQuotation(db, id, sheet({ lines: line(40_000, 6), paymentTermId: termA }), neha, { kind: "REVISION", reason: "Fewer hours again" });
      expect(next).toMatchObject({ label: "R4", applied: true });
    });

    it("a revision with a special discount (row 1) waits for the HOD to ask, and applies only when approved", async () => {
      const r = await reviseAcdriQuotation(db, id, sheet({ lines: line(40_000, 6), paymentTermId: termA, specialDiscountPct: 3 }), neha, { kind: "REVISION", reason: "The customer wants a special discount" });
      expect(r).toMatchObject({ applied: false, needsAsk: true, requestId: null });
      const [rev] = await db.select().from(s.quoteRevisions).where(and(eq(s.quoteRevisions.quotationId, id), eq(s.quoteRevisions.label, r.label)));
      expect(rev, "the revision is kept").toBeTruthy();
      expect(rev.status).toBe("TO_ASK");
      expect((await loadToAsk(db, hod)).items.find((i) => i.quotationId === id)).toMatchObject({ label: rev.label, what: "A special discount in a revision" });
      await expect(askQuotationApproval(db, id, neha, "Please ask for this one")).rejects.toThrow(/does not list you/);
      const asked = await askQuotationApproval(db, id, hod, "A special discount for a regular customer");
      expect(await request(asked.id)).toMatchObject({ ruleKey: "quote_special_rate", subjectKind: "quote_revision", status: "WAITING", requestedBy: hod });
      const [after] = await db.select().from(s.quoteRevisions).where(eq(s.quoteRevisions.id, rev.id));
      expect(after).toMatchObject({ status: "WAITING", requestId: asked.id });
      expect((await loadToAsk(db, hod)).items.some((i) => i.quotationId === id), "gone once asked").toBe(false);
      await cancelFlow(db, asked.id, hod, "The customer changed their mind");
    });

    it("the customer's yes is not recorded while a revision waits; it can be once the revision is approved, refused or withdrawn", async () => {
      const sent = async () => {
        const q = await createAcdriQuotation(db, sheet({ lines: line(45_000, 8), paymentTermId: termA }), neha);
        await setAcdriStatus(db, q.id, "SENT", neha);
        return q.id;
      };
      const lower = (qid: string, over = {}) => reviseAcdriQuotation(db, qid, sheet({ lines: line(40_000, 8), paymentTermId: termA, ...over }), neha, { kind: "REVISION", reason: "Customer asked for a better rate" });
      const accept = (qid: string) => setAcdriStatus(db, qid, "ACCEPTED", neha, "Accepted by phone");

      const approved = await sent();
      const r = await lower(approved);
      await expect(accept(approved)).rejects.toThrow(/Revision R1 is waiting for approval/);
      await decideFlow(db, r.requestId as string, hod, "APPROVE", "The rate is acceptable");
      await expect(accept(approved), "the final approval is still to come").rejects.toThrow(/waiting for approval/);
      expect((await quote(approved)).status).toBe("SENT");
      await decideFlow(db, r.requestId as string, agm, "APPROVE", "Approved");
      const before = (await quote(approved)).grandTotal;
      await accept(approved);
      expect(await quote(approved)).toMatchObject({ status: "ACCEPTED", revLabel: "R1", grandTotal: before });

      const refused = await sent();
      const total = (await quote(refused)).grandTotal;
      await decideFlow(db, (await lower(refused)).requestId as string, hod, "REJECT", "The rate is too low");
      await accept(refused);
      expect(await quote(refused)).toMatchObject({ status: "ACCEPTED", grandTotal: total });

      const withdrawn = await sent();
      const w = await lower(withdrawn);
      await cancelFlow(db, w.requestId as string, neha, "Not needed any more");
      await accept(withdrawn);
      expect((await quote(withdrawn)).status).toBe("ACCEPTED");

      // A special discount the head has not asked for yet waits too. "Customer did not accept" is never blocked.
      const toAsk = await sent();
      expect(await lower(toAsk, { lines: line(45_000, 8), specialDiscountPct: 3 })).toMatchObject({ needsAsk: true, requestId: null });
      await expect(accept(toAsk)).rejects.toThrow(/waiting for approval/);
      await setAcdriStatus(db, toAsk, "REJECTED", neha, "Too expensive");
      expect((await quote(toAsk)).status).toBe("REJECTED");
    });

    it("S1: a supplementary quotation is kept beside the quotation and does not change it", async () => {
      // The rig is not on the department's list: the customer's rate card gives its rate, so nothing needs approval (Issue #113).
      await db.insert(s.quoteRates).values({ companyId: company.id, kind: "CARD", deptCode: "ENV", facility: "Vibration rig", ratePerHour: "500.00", validFrom: addDays(today, -1), validTo: null, status: "ACTIVE" });
      const before = await quote(id);
      const r = await reviseAcdriQuotation(db, id, sheet({ lines: [...line(40_000, 6), { testDetails: "Vibration test, 2 hours", facility: "Vibration rig", ratePaise: 50_000, hours: 2 }], paymentTermId: termA }), neha, { kind: "SUPPLEMENTARY", reason: "Customer sent a revised PO for extra work" });
      expect(r).toMatchObject({ label: "S1", applied: true });
      const after = await quote(id);
      expect(after.revLabel).toBe(before.revLabel);
      expect(after.grandTotal).toBe(before.grandTotal);
      const supp = await db.select().from(s.quoteRevisions).where(and(eq(s.quoteRevisions.quotationId, id), eq(s.quoteRevisions.kind, "SUPPLEMENTARY")));
      expect(supp).toHaveLength(1);
      expect(supp[0].snapshot.lines).toHaveLength(2);
    });

    it("S2 (issue #32): the customer's email and the revised PO are kept with the supplementary quotation, and only a CRM upload that is not a company document can be attached", async () => {
      const upload = async (name: string, kind: "CRM" | "PO" = "CRM") => (await db.insert(s.files).values({ kind, blobPath: `local/${kind.toLowerCase()}/${name}`, fileName: name, size: 1200, mime: "application/pdf" }).returning())[0].id;
      const more = [...line(40_000, 6), { testDetails: "Shock test, 1 hour", facility: "Vibration rig", ratePaise: 50_000, hours: 1 }];
      const email = await upload("customer-request.eml");
      const po = await upload("revised-po.pdf");
      const r = await reviseAcdriQuotation(db, id, sheet({ lines: more, paymentTermId: termA }), neha, { kind: "SUPPLEMENTARY", reason: "More tests, as the customer's email says", emailFileId: email, poFileId: po });
      expect(r).toMatchObject({ label: "S2", applied: true });
      const [kept] = await db.select().from(s.quoteRevisions).where(and(eq(s.quoteRevisions.quotationId, id), eq(s.quoteRevisions.label, "S2")));
      expect(kept).toMatchObject({ kind: "SUPPLEMENTARY", emailFileId: email, poFileId: po });
      // Both are optional, and a revision that has none keeps none.
      const bare = await reviseAcdriQuotation(db, id, sheet({ lines: more, paymentTermId: termA }), neha, { kind: "SUPPLEMENTARY", reason: "A phone call this time" });
      const [none] = await db.select().from(s.quoteRevisions).where(and(eq(s.quoteRevisions.quotationId, id), eq(s.quoteRevisions.label, bare.label)));
      expect(none).toMatchObject({ emailFileId: null, poFileId: null });
      // A file that is not there, not a CRM upload, or a company's own NDA or certificate cannot be attached; nothing is saved then.
      const count = async () => (await db.select().from(s.quoteRevisions).where(eq(s.quoteRevisions.quotationId, id))).length;
      const before = await count();
      const attempt = (extra: { emailFileId?: string; poFileId?: string }) => reviseAcdriQuotation(db, id, sheet({ lines: more, paymentTermId: termA }), neha, { kind: "SUPPLEMENTARY", reason: "Trying a bad file", ...extra });
      await expect(attempt({ poFileId: "00000000-0000-4000-8000-0000000000aa" })).rejects.toThrow(/revised PO could not be found/);
      await expect(attempt({ emailFileId: await upload("a-po.pdf", "PO") })).rejects.toThrow(/email file could not be found/);
      const ndaFile = await upload("their-nda.pdf");
      await db.insert(s.crmNdas).values({ companyId: company.id, kind: "CUSTOMER", status: "ATTACHED", fileId: ndaFile });
      await expect(attempt({ poFileId: ndaFile })).rejects.toThrow(/cannot be a company's NDA or certificate/);
      const certFile = await upload("msme-certificate.pdf");
      await saveCertificate(db, company.id, null, { kind: "MCCIA", number: "MCCIA-TEST-0001", expiresOn: addDays(today, 400), fileId: certFile });
      await expect(attempt({ emailFileId: certFile })).rejects.toThrow(/cannot be a company's NDA or certificate/);
      expect(await count()).toBe(before);
    });

    it("the files a quotation keeps open for whoever may see quotations (a signature picture: whoever may change settings), and for nobody else (issue #32)", async () => {
      const as = (roleName: string) => {
        const r = DEFAULT_ROLES.find((x) => x.name === roleName)!;
        return { id: "00000000-0000-4000-8000-0000000000ee", teamMemberId: "t", grants: buildGrants([{ scopeOwnDepartments: !!r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] }) };
      };
      const opens = (roleName: string, fileId: string) => mayOpenFile(db, as(roleName), { id: fileId, kind: "CRM" });
      const upload = async (name: string) => (await db.insert(s.files).values({ kind: "CRM", blobPath: `local/crm/${name}`, fileName: name, size: 1200, mime: "application/pdf" }).returning())[0].id;
      const [s2] = await db.select().from(s.quoteRevisions).where(and(eq(s.quoteRevisions.quotationId, id), eq(s.quoteRevisions.label, "S2")));
      const contractFile = await upload("rate-contract.pdf");
      await db.insert(s.quoteRateContracts).values({ companyId: company.id, title: "File access check", validFrom: today, fileId: contractFile });
      const signature = await upload("signature.png");
      await db.update(s.quoteSignoffs).set({ signatureFileId: signature }).where(eq(s.quoteSignoffs.position, 1));
      const stranger = await upload("not-on-any-quotation.pdf");

      const kept = [s2.emailFileId!, s2.poFileId!, contractFile];
      for (const r of DEFAULT_ROLES) {
        for (const f of kept) expect(await opens(r.name, f), `${r.name}: a file a quotation keeps`).toBe(r.permissions.includes("quotes.view"));
        expect(await opens(r.name, signature), `${r.name}: a signature picture`).toBe(r.permissions.includes("settings.edit"));
        // A CRM file that nothing keeps stays closed, whatever the role.
        expect(await opens(r.name, stranger), `${r.name}: a file nothing keeps`).toBe(false);
      }
      expect(DEFAULT_ROLES.filter((r) => !r.permissions.includes("quotes.view")).length, "some role must not see quotations, or this checks nothing").toBeGreaterThan(0);
      expect(await opens("Sales", s2.poFileId!)).toBe(true);
      expect(await opens("Admin", s2.emailFileId!)).toBe(true);

      // A company's NDA or certificate stays a company document even if it is also kept by a quotation (the writer refuses it, but be sure).
      const [cert] = await db.select({ fileId: s.crmCertificates.fileId }).from(s.crmCertificates).where(sql`${s.crmCertificates.fileId} is not null and ${s.crmCertificates.companyId} = ${company.id}`).limit(1);
      await db.update(s.quoteRevisions).set({ poFileId: cert.fileId }).where(eq(s.quoteRevisions.id, s2.id));
      expect(await opens("Sales", cert.fileId!), "Sales may see quotations, but not a company's certificate").toBe(false);
      await db.update(s.quoteRevisions).set({ poFileId: s2.poFileId }).where(eq(s.quoteRevisions.id, s2.id));
      await db.update(s.quoteSignoffs).set({ signatureFileId: null }).where(eq(s.quoteSignoffs.position, 1));
    });

    it("a sent quotation can be marked accepted with a note, and it stays accepted", async () => {
      await setAcdriStatus(db, id, "ACCEPTED", neha, "Accepted by phone, PO to follow");
      expect((await quote(id)).status).toBe("ACCEPTED");
    });
  });

  describe("the red flag on a suspicious customer", () => {
    it("is set only after the escalation (row 23: HOD, then AGM, then MD) is approved", async () => {
      const r = await raiseFlow(db, { ruleKey: "suspicious_party_escalation", subjectKind: "company_flag", subjectId: company.id, subjectLabel: company.name, summary: `Escalation: ${company.name} looks suspicious`, reason: "Two cheques bounced this year", requestedBy: hod, link: `/crm/companies/${company.id}` });
      const flagged = async () => (await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, company.id)))[0];
      expect((await flagged()).redFlag).toBe(false);
      await decideFlow(db, r.id, agm, "APPROVE", "The cheques did bounce");
      expect((await flagged()).redFlag, "not yet: the MD is still to answer").toBe(false);
      await decideFlow(db, r.id, md, "APPROVE", "Flag the customer");
      expect(await flagged()).toMatchObject({ redFlag: true, redFlagReason: "Two cheques bounced this year", redFlagRequestId: r.id });
    });

    it("a rejected escalation sets nothing", async () => {
      const other = await createCompany(db, { name: "Another Test Works" });
      const r = await raiseFlow(db, { ruleKey: "suspicious_party_escalation", subjectKind: "company_flag", subjectId: other.id, subjectLabel: other.name, summary: "Escalation: Another Test Works looks suspicious", reason: "A rumour only", requestedBy: hod });
      await decideFlow(db, r.id, agm, "REJECT", "There is no proof of anything");
      expect((await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, other.id)))[0].redFlag).toBe(false);
    });
  });

  describe("the Test Request Form", () => {
    let trfLead = { id: "" };

    it("is built once when the enquiry reaches the Test Request Form step, queued for the customer, and the HOD is told", async () => {
      trfLead = await createLead(db, { title: "Thermal shock test", companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000000001", email: "asha@quote-test.example", deptCodes: ["ENV"] });
      const step = await trfStage();
      expect(step, "a stage that makes the Test Request Form on arrival").toBeTruthy();
      const first = await afterMoveForQuotes(db, trfLead.id, step.id, neha);
      expect(first).toMatchObject({ trfBuilt: true, quoteStage: false });
      expect(first.trfMessage).toMatch(/outbox/);
      const forms = await db.select().from(s.trfForms).where(eq(s.trfForms.leadId, trfLead.id));
      expect(forms).toHaveLength(1);
      expect(forms[0].data.customerName).toBe(company.name);
      const outbox = await db.select().from(s.trfOutbox).where(eq(s.trfOutbox.leadId, trfLead.id));
      expect(outbox).toHaveLength(1);
      expect(outbox[0].toEmail).toContain("@");
      const told = await db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, hod), eq(hrNotifications.kind, "trf")));
      expect(told.length).toBeGreaterThanOrEqual(1);
      // A second move into the step does not make a second form.
      const again = await afterMoveForQuotes(db, trfLead.id, step.id, neha);
      expect(again.trfBuilt).toBe(false);
      expect(again.trfMessage).toMatch(/already made/);
      await expect(buildTrf(db, trfLead.id, neha)).rejects.toThrow(/already made/);
      expect((await buildTrf(db, trfLead.id, neha, { again: true })).id).toBeTruthy();
    });

    it("moving an enquiry into Contacted builds no form; moving into the Test Request Form stage builds it once; moving into it again makes no second form; the button still makes it again (issue #99)", async () => {
      const contacted = await stageByKey("contacted");
      const trfStep = await stageByKey("test_request_form");
      expect(contacted, "ACDRI's Contacted stage").toBeTruthy();
      expect(trfStep, "ACDRI's Test Request Form stage").toBeTruthy();
      const lead = await createLead(db, { title: "Salt spray test, contacted", companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000000001", email: "asha@quote-test.example", deptCodes: ["ENV"] });
      // Contacted no longer builds the form.
      expect(await afterMoveForQuotes(db, lead.id, contacted.id, neha)).toEqual({ quoteStage: false, trfBuilt: false, trfMessage: null });
      expect(await db.select().from(s.trfForms).where(eq(s.trfForms.leadId, lead.id))).toHaveLength(0);
      expect(await db.select().from(s.trfOutbox).where(eq(s.trfOutbox.leadId, lead.id))).toHaveLength(0);
      // The Test Request Form stage does, once.
      const first = await afterMoveForQuotes(db, lead.id, trfStep.id, neha);
      expect(first).toMatchObject({ trfBuilt: true, quoteStage: false });
      expect(first.trfMessage).toMatch(/outbox/);
      expect(await db.select().from(s.trfForms).where(eq(s.trfForms.leadId, lead.id))).toHaveLength(1);
      const again = await afterMoveForQuotes(db, lead.id, trfStep.id, neha);
      expect(again).toMatchObject({ trfBuilt: false, quoteStage: false });
      expect(again.trfMessage).toMatch(/already made/);
      expect(await db.select().from(s.trfForms).where(eq(s.trfForms.leadId, lead.id))).toHaveLength(1);
      // Going back to Contacted and on again changes nothing either.
      expect(await afterMoveForQuotes(db, lead.id, contacted.id, neha)).toEqual({ quoteStage: false, trfBuilt: false, trfMessage: null });
      expect((await buildTrf(db, lead.id, neha, { again: true })).id).toBeTruthy(); // "Make it again"
      expect(await db.select().from(s.trfForms).where(eq(s.trfForms.leadId, lead.id))).toHaveLength(2);
      // The "Make the form now" button works before any move, once.
      const other = await createLead(db, { title: "Hardness test, by button", companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000000001", email: "asha@quote-test.example", deptCodes: ["ENV"] });
      expect((await buildTrf(db, other.id, neha)).id).toBeTruthy();
      await expect(buildTrf(db, other.id, neha)).rejects.toThrow(/already made/);
    });

    it("a move to any other step builds nothing; a quoting step is reported so the page can offer 'Create quotation'", async () => {
      const other = await stageByKey("quotation");
      const r = await afterMoveForQuotes(db, trfLead.id, other.id, neha);
      expect(r).toMatchObject({ quoteStage: true, quotation: null, trfBuilt: false, trfMessage: null });
      // With a quotation in use, that one is offered, never a new one; a cancelled one does not count (Issue #134).
      await db.update(s.leads).set({ stageId: other.id }).where(eq(s.leads.id, trfLead.id));
      expect(await afterMoveForQuotes(db, trfLead.id, other.id, neha)).toMatchObject({ quoteBlock: { message: expect.stringMatching(/no feasibility form yet/), link: `/crm/enquiries/${trfLead.id}` } });
      await markFeasible(db, trfLead.id);
      expect(await afterMoveForQuotes(db, trfLead.id, other.id, neha)).toMatchObject({ quoteBlock: null });
      const made = await createAcdriQuotation(db, sheet({ leadId: trfLead.id }), neha);
      expect(await afterMoveForQuotes(db, trfLead.id, other.id, neha)).toMatchObject({ quoteStage: true, quotation: { id: made.id, quoteNo: made.quoteNo } });
      await cancelAcdriQuotation(db, made.id, neha, "Made only for this check");
      expect(await afterMoveForQuotes(db, trfLead.id, other.id, neha)).toMatchObject({ quoteStage: true, quotation: null });
    });
    it("with Quotations switched off, a move builds no form and sends no notice, and offers no quotation; switched on again, it builds the form (issue #29)", async () => {
      const off = await createLead(db, { title: "Switched-off check", companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000000001", email: "asha@quote-test.example", deptCodes: ["ENV"] });
      const step = await trfStage();
      const quoting = await stageByKey("quotation");
      const noticesBefore = (await db.select().from(hrNotifications).where(eq(hrNotifications.kind, "trf"))).length;
      await db.update(s.settings).set({ disabledModules: ["quotations"] }).where(eq(s.settings.id, 1));
      try {
        expect(await moduleIsOn(db, "quotations")).toBe(false);
        expect(await moduleIsOn(db, "crm")).toBe(true);
        expect(await afterMoveForQuotes(db, off.id, step.id, neha)).toEqual({ quoteStage: false, trfBuilt: false, trfMessage: null });
        expect(await afterMoveForQuotes(db, off.id, quoting.id, neha)).toEqual({ quoteStage: false, trfBuilt: false, trfMessage: null });
        expect(await db.select().from(s.trfForms).where(eq(s.trfForms.leadId, off.id))).toHaveLength(0);
        expect(await db.select().from(s.trfOutbox).where(eq(s.trfOutbox.leadId, off.id))).toHaveLength(0);
        expect(await db.select().from(s.leadEvents).where(and(eq(s.leadEvents.leadId, off.id), eq(s.leadEvents.type, "TRF")))).toHaveLength(0);
        expect((await db.select().from(hrNotifications).where(eq(hrNotifications.kind, "trf"))).length).toBe(noticesBefore);
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      expect(await moduleIsOn(db, "quotations")).toBe(true);
      expect(await afterMoveForQuotes(db, off.id, step.id, neha)).toMatchObject({ trfBuilt: true });
      expect(await afterMoveForQuotes(db, off.id, quoting.id, neha)).toMatchObject({ quoteStage: true, trfBuilt: false });
    });


    it("records when it was sent and received, in order, with a reason to change a date", async () => {
      await expect(markTrf(db, trfLead.id, "RECEIVED", today, neha)).rejects.toThrow(/sent first/);
      await expect(markTrf(db, trfLead.id, "SENT", addDays(today, 2), neha)).rejects.toThrow(/cannot be in the future/);
      const sent = addDays(today, -5);
      await markTrf(db, trfLead.id, "SENT", sent, neha);
      expect((await db.select().from(s.leads).where(eq(s.leads.id, trfLead.id)))[0].trfSentOn).toBe(sent);
      await expect(markTrf(db, trfLead.id, "SENT", addDays(today, -4), neha)).rejects.toThrow(/give a reason/);
      await markTrf(db, trfLead.id, "SENT", addDays(today, -4), neha, "Entered the wrong day the first time");
      await expect(markTrf(db, trfLead.id, "RECEIVED", addDays(today, -9), neha)).rejects.toThrow(/cannot come back before it was sent/);
    });

    it("reminds the quotation person and the HOD once when the form has not come back, and not at all with no number of days set", async () => {
      await db.update(s.settings).set({ trfReminderDays: null }).where(eq(s.settings.id, 1));
      expect((await sendTrfReminders(db)).reminded).toBe(0);
      await db.update(s.settings).set({ trfReminderDays: 3 }).where(eq(s.settings.id, 1));
      expect((await sendTrfReminders(db)).reminded).toBe(1);
      expect((await sendTrfReminders(db)).reminded, "once per enquiry").toBe(0);
      const told = await db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, hod), sql`${hrNotifications.title} like 'TRF not back%'`));
      expect(told).toHaveLength(1);
      await db.update(s.settings).set({ trfReminderDays: null }).where(eq(s.settings.id, 1));
    });

    it("once the form is back it says so, and sending from the outbox needs the mailbox to be connected", async () => {
      await markTrf(db, trfLead.id, "RECEIVED", today, neha);
      const [form] = await db.select().from(s.trfForms).where(eq(s.trfForms.leadId, trfLead.id)).orderBy(sql`created_at desc`).limit(1);
      expect(form.status).toBe("RECEIVED");
      const saved = { ...process.env };
      for (const k of ["OUTLOOK_TENANT_ID", "OUTLOOK_CLIENT_ID", "OUTLOOK_CLIENT_SECRET", "OUTLOOK_MAILBOX"]) delete process.env[k];
      try {
        const [o] = await db.select().from(s.trfOutbox).where(eq(s.trfOutbox.leadId, trfLead.id)).limit(1);
        await expect(sendOutboxItem(db, o.id, neha)).rejects.toThrow(/not connected yet/);
      } finally {
        Object.assign(process.env, saved);
      }
    });
  });
});
