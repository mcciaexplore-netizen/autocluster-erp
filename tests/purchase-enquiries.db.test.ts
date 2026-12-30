/**
 * Vendor enquiries (CRM workflow, Outsource case), against a real database:
 * - Purchase asks several vendors at once whether they can do the work of an enquiry flagged Outsource; nothing is bought, so no approval row;
 * - each vendor's question waits as "Waiting to be sent" (email is not connected), is marked sent, and the vendor's answer is kept;
 * - several enquiries for one enquiry are numbered V1, V2; an answer can be corrected while the enquiry is open; closing and cancelling;
 * - only Purchase's quotation right does it; a switched-off Purchase or CRM refuses.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_pur_enq npx vitest run --project db tests/purchase-enquiries.db.test.ts
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { applyFeasibility } from "@/db/crm-outsource-writer";
import { approveFeasibility } from "@/db/lab-feasibility-writer";
import { WITH_VENDOR } from "@/lib/lab/feasibility-reason";
import { createLead } from "@/db/lead-writer";
import { ensureFoundation } from "@/db/org-writer";
import { addEnquiryFiles, addEnquiryVendors, cancelVendorEnquiry, closeVendorEnquiry, createVendorEnquiry, markSent, recordReply, removeEnquiryFile, vendorsOfEnquiry } from "@/db/purchase-enquiry-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { purEnquiries, purEnquiryFiles } from "@/db/schema-purchase";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { ReplyInput } from "@/lib/purchase/enquiries";
import { giveLevel, inDepartment, person, userFor } from "./maintenance-helpers";
import { freshDemoData, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

const base = { title: "Plating of 40 demo brackets", companyName: "Demo Bracket Works", contactName: "Demo Contact", phone: "90001 02001", email: "contact@demo-bracket.example", deptCodes: ["RPT"] };
let n = 0;
const newLead = async () => {
  n += 1;
  return createLead(db, { ...base, companyName: `Demo Bracket Works ${n}`, email: `contact${n}@demo-bracket.example`, phone: `90001 0${String(2000 + n)}` });
};
/** An enquiry that is flagged Outsource, ready for the vendors to be asked. */
const outsourcedLead = async (by: string) => {
  const l = await newLead();
  const [f] = await db.insert(s.labFeasibility).values({ leadId: l.id, formDate: "2026-12-30", deptCode: "RPT", decision: WITH_VENDOR, reason: "Other", reasonNote: "no plating line here", status: "CHECKED" }).returning();
  await db.insert(s.labFeasibilityRows).values([{ formId: f.id, sortOrder: 0, scopeOfWork: "Demo tensile test" }, { formId: f.id, sortOrder: 1, scopeOfWork: "Plating of brackets", withVendor: true }]);
  await approveFeasibility(db, f.id, by);
  return l;
};
const vendor = async (name: string, active = true) => (await db.insert(s.vendors).values({ name, isActive: active }).returning({ id: s.vendors.id }))[0].id;
const file = async (kind: "CRM" | "BILL", name: string) =>
  (await db.insert(s.files).values({ kind, blobPath: `local/enq/${name}`, fileName: name, size: 10, mime: "application/pdf" }).returning({ id: s.files.id }))[0].id;
const reply = (over: Partial<ReplyInput> = {}): ReplyInput => ({ feasible: "YES", price: "25000", leadDays: "10", validTill: "2099-01-01", remark: "", fileId: null, ...over });
const asking = { question: "Can you do the plating of 40 brackets? Please tell us the price and the days you need.", replyBy: null as string | null };
const events = (id: string) => db.select().from(s.leadEvents).where(eq(s.leadEvents.leadId, id));
const notices = (userId: string) => db.select().from(hrNotifications).where(eq(hrNotifications.userId, userId));

let hod = "";
let desk = "";
let execution = "";
let vA = "";
let vB = "";
let vC = "";
let vOff = "";

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Vendor enquiries (database)", () => {
  beforeAll(async () => {
    await freshDemoData(db);
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    hod = await person(db, "Demo Head Of Department");
    await giveLevel(db, hod, 4);
    await inDepartment(db, hod, "RPT");
    desk = await person(db, "Demo Purchase Person");
    await giveLevel(db, desk, 9);
    execution = await person(db, "Demo Execution Person");
    await giveLevel(db, execution, 6);
    await inDepartment(db, execution, "RPT");
    vA = await vendor("Demo Vendor A");
    vB = await vendor("Demo Vendor B");
    vC = await vendor("Demo Vendor C");
    vOff = await vendor("Demo Vendor Off", false);
  }, 300_000);

  describe("making an enquiry", () => {
    it("asks every chosen vendor at once; each waits to be sent; the enquiry's history says so", async () => {
      const l = await outsourcedLead(hod);
      const made = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA, vB, vA] }, desk);
      expect([made.no, made.vendorCount, made.ref]).toEqual([1, 2, `${l.leadNo}/V1`]);
      const rows = await vendorsOfEnquiry(db, made.id);
      expect(rows.map((r) => r.status)).toEqual(["TO_SEND", "TO_SEND"]);
      expect(new Set(rows.map((r) => r.vendorId))).toEqual(new Set([vA, vB]));
      expect((await events(l.id)).filter((e) => e.type === "VENDOR_ENQUIRY")).toHaveLength(1);
      const [stage] = await db.select({ type: s.crmStages.type }).from(s.leads).innerJoin(s.crmStages, eq(s.crmStages.id, s.leads.stageId)).where(eq(s.leads.id, l.id));
      expect(stage.type).toBe("OPEN"); // still the same open enquiry
      const [row] = await db.select().from(s.leads).where(eq(s.leads.id, l.id));
      expect(row.isOutsourced).toBe(true);
    });

    it("the page shows who does each part, and the question starts from the vendor's parts only", async () => {
      const l = await outsourcedLead(hod);
      const { getEnquiryPage } = await import("@/lib/purchase-enquiry-data");
      current = await userFor(db, desk);
      const page = (await getEnquiryPage(l.id))!;
      expect(page.parts).toEqual([{ text: "Demo tensile test", withVendor: false }, { text: "Plating of brackets", withVendor: true }]);
      expect(page.draft).toContain("Plating of brackets");
      expect(page.draft).not.toContain("tensile");
      current = null;
    });

    it("a second enquiry for the same job is V2", async () => {
      const l = await outsourcedLead(hod);
      await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA] }, desk);
      const second = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vB, vC] }, desk);
      expect([second.no, second.ref]).toEqual([2, `${l.leadNo}/V2`]);
    });

    it("refuses an enquiry not flagged Outsource, one taken back in-house, a lost one, and bad input", async () => {
      const plain = await newLead();
      await expect(createVendorEnquiry(db, plain.id, { ...asking, vendorIds: [vA] }, desk)).rejects.toThrow(/does not need a vendor/);
      const back = await outsourcedLead(hod);
      // The form is changed to in-house and approved again.
      await db.update(s.labFeasibility).set({ decision: "Feasible", status: "CHECKED", amendNo: 1 }).where(eq(s.labFeasibility.leadId, back.id));
      await db.transaction((tx) => applyFeasibility(tx, back.id, hod));
      await expect(createVendorEnquiry(db, back.id, { ...asking, vendorIds: [vA] }, desk)).rejects.toThrow(/does not need a vendor/);
      const lost = await outsourcedLead(hod);
      const [lostStage] = await db.select().from(s.crmStages).where(eq(s.crmStages.type, "LOST"));
      await db.update(s.leads).set({ stageId: lostStage.id }).where(eq(s.leads.id, lost.id));
      await expect(createVendorEnquiry(db, lost.id, { ...asking, vendorIds: [vA] }, desk)).rejects.toThrow(/already won or lost/);
      const l = await outsourcedLead(hod);
      await expect(createVendorEnquiry(db, l.id, { ...asking, vendorIds: [] }, desk)).rejects.toThrow(/at least one vendor/);
      await expect(createVendorEnquiry(db, l.id, { ...asking, question: "no", vendorIds: [vA] }, desk)).rejects.toThrow(/in a few words/);
      await expect(createVendorEnquiry(db, l.id, { ...asking, replyBy: "2020-01-01", vendorIds: [vA] }, desk)).rejects.toThrow(/cannot be in the past/);
      await expect(createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA, vOff] }, desk)).rejects.toThrow(/switched off/);
      await expect(createVendorEnquiry(db, l.id, { ...asking, vendorIds: ["00000000-0000-4000-8000-000000000009"] }, desk)).rejects.toThrow(/could not be found/);
      expect(await db.select().from(purEnquiries).where(eq(purEnquiries.leadId, l.id))).toHaveLength(0); // nothing half-made
    });

    it("more vendors can be added while it is open, but not the same vendor twice", async () => {
      const l = await outsourcedLead(hod);
      const e = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA] }, desk);
      await expect(addEnquiryVendors(db, e.id, [vA], desk)).rejects.toThrow(/already asked/);
      expect(await addEnquiryVendors(db, e.id, [vA, vB], desk)).toEqual({ added: 1 });
      expect(await vendorsOfEnquiry(db, e.id)).toHaveLength(2);
      await expect(addEnquiryVendors(db, e.id, [vOff], desk)).rejects.toThrow(/switched off/);
    });
  });

  describe("design files", () => {
    const filesOf = async (id: string) => (await db.select().from(purEnquiryFiles).where(eq(purEnquiryFiles.enquiryId, id))).map((f) => f.fileId).sort();
    it("go with the question, can be added and removed (with a reason) while it is open, and not after", async () => {
      const l = await outsourcedLead(hod);
      const [a, b] = [await file("CRM", "demo-bracket.step"), await file("CRM", "demo-bracket.stl")];
      const e = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA], fileIds: [a, a] }, desk);
      expect(await filesOf(e.id)).toEqual([a]);
      expect(await addEnquiryFiles(db, e.id, [a, b], desk)).toEqual({ added: 1 });
      await expect(addEnquiryFiles(db, e.id, [a], desk)).rejects.toThrow(/choose a file/);
      await expect(removeEnquiryFile(db, e.id, a, desk, "")).rejects.toThrow();
      expect(await removeEnquiryFile(db, e.id, a, desk, "an older version of the drawing")).toEqual({ name: "demo-bracket.step" });
      await expect(removeEnquiryFile(db, e.id, a, desk, "an older version of the drawing")).rejects.toThrow(/not with the enquiry/);
      expect(await filesOf(e.id)).toEqual([b]);
      await closeVendorEnquiry(db, e.id, desk);
      await expect(addEnquiryFiles(db, e.id, [a], desk)).rejects.toThrow(/closed/);
      await expect(removeEnquiryFile(db, e.id, b, desk, "no longer needed")).rejects.toThrow(/closed/);
    });

    it("refuses a file that is not from the upload box, a company's NDA, and more than ten; nothing is half-made", async () => {
      const l = await outsourcedLead(hod);
      const nda = await file("CRM", "demo-nda.pdf");
      const [c] = await db.insert(s.crmCompanies).values({ name: "Demo Nda Works" }).returning();
      await db.insert(s.crmNdas).values({ companyId: c.id, kind: "CUSTOMER", status: "ATTACHED", fileId: nda });
      for (const [bad, words] of [[await file("BILL", "demo-bill.pdf"), /could not be found/], ["00000000-0000-4000-8000-000000000009", /could not be found/], [nda, /NDA or certificate/]] as const)
        await expect(createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA], fileIds: [bad] }, desk)).rejects.toThrow(words);
      const many = await Promise.all(Array.from({ length: 11 }, (_, i) => file("CRM", `demo-part-${i}.stl`)));
      await expect(createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA], fileIds: many }, desk)).rejects.toThrow(/Up to 10/);
      expect(await db.select().from(purEnquiries).where(eq(purEnquiries.leadId, l.id))).toHaveLength(0);
    });

    it("open for whoever sees Purchase and nobody else; the page lists them and the print copy only counts them", async () => {
      const l = await outsourcedLead(hod);
      const f = await file("CRM", "demo-housing.iges");
      const e = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA], fileIds: [f] }, desk);
      const { mayOpenPurchaseFile } = await import("@/lib/purchase/file-access");
      const [buyer, worker] = [await userFor(db, desk), await userFor(db, execution)];
      expect(await mayOpenPurchaseFile(db, buyer, f)).toBe(true);
      expect(await mayOpenPurchaseFile(db, { ...worker, grants: {} as typeof worker.grants }, f)).toBe(false);
      current = buyer;
      const { getEnquiryPage, getEnquirySheet } = await import("@/lib/purchase-enquiry-data");
      expect((await getEnquiryPage(l.id))?.enquiries[0].files).toEqual([{ id: f, name: "demo-housing.iges" }]);
      const sheet = await getEnquirySheet(l.id, (await vendorsOfEnquiry(db, e.id))[0].id);
      expect(sheet?.fileCount).toBe(1);
      expect(JSON.stringify(sheet)).not.toContain("demo-housing");
      current = null;
    });
  });

  describe("sending and the answers", () => {
    it("marks the waiting questions as sent, all at once or one vendor at a time", async () => {
      const l = await outsourcedLead(hod);
      const e = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA, vB, vC] }, desk);
      const rows = await vendorsOfEnquiry(db, e.id);
      expect(await markSent(db, e.id, desk, [rows[0].id])).toEqual({ marked: 1 });
      expect(await markSent(db, e.id, desk)).toEqual({ marked: 2 });
      await expect(markSent(db, e.id, desk)).rejects.toThrow(/Nothing is waiting/);
      const after = await vendorsOfEnquiry(db, e.id);
      expect(after.every((r) => r.status === "SENT" && r.sentBy === desk && r.sentAt)).toBe(true);
    });

    it("keeps a vendor's answer (price, days, file); the person who moved it to Outsource is told, without the price", async () => {
      const l = await outsourcedLead(hod);
      const e = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA, vB] }, desk);
      const [a, b] = await vendorsOfEnquiry(db, e.id);
      const f = await file("CRM", "vendor-quote.pdf");
      const done = await recordReply(db, a.id, reply({ price: "25,000.50", fileId: f, remark: "  needs the drawing " }), desk);
      expect(done.corrected).toBe(false);
      const [row] = await db.select().from(s.vendors).where(eq(s.vendors.id, a.vendorId));
      expect(done.vendorName).toBe(row.name);
      const [kept] = (await vendorsOfEnquiry(db, e.id)).filter((r) => r.id === a.id);
      expect([kept.status, kept.feasible, kept.pricePaise, kept.leadDays, kept.validTill, kept.replyFileId, kept.remark, kept.repliedBy]).toEqual(["REPLIED", "YES", 2500050, 10, "2099-01-01", f, "needs the drawing", desk]);
      expect(kept.sentAt).not.toBeNull(); // an answer by phone also counts as asked
      const told = (await notices(hod)).filter((x) => x.dedupeKey?.includes(`enquiry-reply:${a.id}`));
      expect(told).toHaveLength(1);
      expect(`${told[0].title} ${told[0].body}`).not.toMatch(/25,?000/);
      expect((await notices(desk)).filter((x) => x.dedupeKey?.includes("enquiry-reply"))).toHaveLength(0); // not told about their own entry
      // the other vendor is still waiting
      expect((await vendorsOfEnquiry(db, e.id)).find((r) => r.id === b.id)?.status).toBe("TO_SEND");
    });

    it("an answer can be corrected while the enquiry is open (no second notice)", async () => {
      const l = await outsourcedLead(hod);
      const e = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA] }, desk);
      const [a] = await vendorsOfEnquiry(db, e.id);
      await recordReply(db, a.id, reply({ price: "30000" }), desk);
      const again = await recordReply(db, a.id, reply({ price: "28000", leadDays: "8" }), desk);
      expect(again.corrected).toBe(true);
      const [kept] = await vendorsOfEnquiry(db, e.id);
      expect([kept.pricePaise, kept.leadDays]).toEqual([2800000, 8]);
      expect((await notices(hod)).filter((x) => x.dedupeKey?.includes(`enquiry-reply:${a.id}`))).toHaveLength(1);
    });

    it("refuses a price from a vendor that cannot do it, an unknown answer, a past date, a file that is not an upload of this kind", async () => {
      const l = await outsourcedLead(hod);
      const e = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA] }, desk);
      const [a] = await vendorsOfEnquiry(db, e.id);
      await expect(recordReply(db, a.id, reply({ feasible: "NO" }), desk)).rejects.toThrow(/no price or days/);
      await expect(recordReply(db, a.id, reply({ feasible: "" }), desk)).rejects.toThrow(/whether the vendor can do/);
      await expect(recordReply(db, a.id, reply({ validTill: "2020-01-01" }), desk)).rejects.toThrow(/cannot be in the past/);
      await expect(recordReply(db, a.id, reply({ price: "twenty" }), desk)).rejects.toThrow(/price in rupees/);
      const bill = await file("BILL", "bill.pdf");
      await expect(recordReply(db, a.id, reply({ fileId: bill }), desk)).rejects.toThrow(/could not be found/);
      await recordReply(db, a.id, reply({ feasible: "NO", price: "", leadDays: "", validTill: "", remark: "no line for this" }), desk);
      const [kept] = await vendorsOfEnquiry(db, e.id);
      expect([kept.feasible, kept.pricePaise, kept.leadDays, kept.validTill]).toEqual(["NO", null, null, null]);
    });
  });

  describe("closing and cancelling", () => {
    it("closing keeps everything; a closed enquiry takes no more answers, vendors or sending", async () => {
      const l = await outsourcedLead(hod);
      const e = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA, vB] }, desk);
      const [a] = await vendorsOfEnquiry(db, e.id);
      await recordReply(db, a.id, reply(), desk);
      await closeVendorEnquiry(db, e.id, desk, " chose vendor A ");
      const [row] = await db.select().from(purEnquiries).where(eq(purEnquiries.id, e.id));
      expect([row.status, row.closedNote]).toEqual(["CLOSED", "chose vendor A"]);
      await expect(recordReply(db, a.id, reply({ price: "1" }), desk)).rejects.toThrow(/is closed/);
      await expect(addEnquiryVendors(db, e.id, [vC], desk)).rejects.toThrow(/is closed/);
      await expect(markSent(db, e.id, desk)).rejects.toThrow(/is closed/);
      await expect(closeVendorEnquiry(db, e.id, desk)).rejects.toThrow(/is closed/);
      expect(await vendorsOfEnquiry(db, e.id)).toHaveLength(2);
      // a new enquiry can be made for the same job
      expect((await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vC] }, desk)).no).toBe(2);
    });

    it("cancelling needs a reason and ends the enquiry", async () => {
      const l = await outsourcedLead(hod);
      const e = await createVendorEnquiry(db, l.id, { ...asking, vendorIds: [vA] }, desk);
      await expect(cancelVendorEnquiry(db, e.id, desk, "no")).rejects.toThrow(/at least 5 letters/);
      await cancelVendorEnquiry(db, e.id, desk, "asked the wrong vendors");
      const [row] = await db.select().from(purEnquiries).where(and(eq(purEnquiries.id, e.id)));
      expect([row.status, row.closedNote]).toEqual(["CANCELLED", "asked the wrong vendors"]);
      await expect(markSent(db, e.id, desk)).rejects.toThrow(/was cancelled/);
      await expect(cancelVendorEnquiry(db, e.id, desk, "cancel it again")).rejects.toThrow(/was cancelled/);
    });
  });

  describe("who may do it, through the real actions", () => {
    it("the Purchase desk may; the Execution team may not; no approval request is made", async () => {
      const a = await import("@/lib/actions/purchase-enquiries");
      const l = await outsourcedLead(hod);
      const input = { ...asking, vendorIds: [vA, vB] };
      current = await userFor(db, execution);
      expect((await a.createVendorEnquiryAction(l.id, input)).ok).toBe(false);
      const approvalsBefore = await db.select().from(s.flowRequests);
      current = await userFor(db, desk);
      const r = await a.createVendorEnquiryAction(l.id, input);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect((await db.select().from(s.flowRequests)).length).toBe(approvalsBefore.length);
      const rows = await vendorsOfEnquiry(db, r.data.id);
      expect((await a.markEnquirySentAction(r.data.id)).ok).toBe(true);
      expect((await a.recordEnquiryReplyAction(rows[0].id, reply())).ok).toBe(true);
      current = await userFor(db, execution);
      expect((await a.recordEnquiryReplyAction(rows[1].id, reply())).ok).toBe(false);
      expect((await a.closeVendorEnquiryAction(r.data.id, "")).ok).toBe(false);
      expect((await a.cancelVendorEnquiryAction(r.data.id, "not allowed anyway")).ok).toBe(false);
      expect((await a.addEnquiryVendorsAction(r.data.id, [vC])).ok).toBe(false);
      current = await userFor(db, desk);
      expect((await a.closeVendorEnquiryAction(r.data.id, "done")).ok).toBe(true);
    });

    it("refuses in plain words while Purchase or CRM is switched off", async () => {
      const a = await import("@/lib/actions/purchase-enquiries");
      const l = await outsourcedLead(hod);
      current = await userFor(db, desk);
      for (const off of ["purchase", "crm"]) {
        await db.update(s.settings).set({ disabledModules: [off] }).where(eq(s.settings.id, 1));
        const r = await a.createVendorEnquiryAction(l.id, { ...asking, vendorIds: [vA] });
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
        expect(r.ok, off).toBe(false);
        if (!r.ok) expect(r.message).toMatch(/switched off|permission|not allowed/i);
      }
      expect(await db.select().from(purEnquiries).where(eq(purEnquiries.leadId, l.id))).toHaveLength(0);
    });
  });
});
