/**
 * CRM workflow, Group 1 (enquiry and feasibility), against a real database:
 * - the feasibility form asks WHY a job is not feasible (a list from Settings that starts empty, plus Other with words);
 * - "Move to Outsource": the same enquiry stays open, is flagged, is not lost, the Purchase desk is told, and it can be taken back;
 *   only whoever signs off the feasibility result in the enquiry's department may do it, and a switched-off CRM refuses;
 * - lost reasons carry a kind (not feasible, not converted, other) and the one-Lost-stage rule is untouched.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_crm_g1 npx vitest run --project db tests/crm-group1.db.test.ts
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loseWithoutVendor, partsOfLead, SOME_PARTS, WHOLE_JOB } from "@/db/crm-outsource-writer";
import { createVendorEnquiry, recordReply, vendorsOfEnquiry } from "@/db/purchase-enquiry-writer";
import { WITH_VENDOR } from "@/lib/lab/feasibility-reason";
import { addListItem, updateListItem } from "@/db/crm-lists-writer";
import { approveFeasibility, checkFeasibility, openFeasibility, saveFeasibility, type FeasibilityInput } from "@/db/lab-feasibility-writer";
import { addListValue } from "@/db/lab-settings-writer";
import { createLead } from "@/db/lead-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import type { CurrentUser } from "@/lib/auth/current-user";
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

const base = { title: "Salt spray test of 12 coated panels", companyName: "Demo Panel Works", contactName: "Demo Contact", phone: "90001 01001", email: "contact@demo-panel.example", deptCodes: ["RPT"] };
let n = 0;
const newLead = async (over: Partial<typeof base> = {}) => {
  n += 1;
  return createLead(db, { ...base, companyName: `Demo Panel Works ${n}`, email: `contact${n}@demo-panel.example`, phone: `90001 0${String(1000 + n)}`, ...over });
};
const lead = (id: string) => db.select().from(s.leads).where(eq(s.leads.id, id)).then((r) => r[0]);
const events = (id: string) => db.select().from(s.leadEvents).where(eq(s.leadEvents.leadId, id)).orderBy(s.leadEvents.id);
const form = (over: Partial<FeasibilityInput> = {}): FeasibilityInput => ({
  formDate: "2026-12-28",
  deptCode: "RPT",
  customerName: "Demo Panel Works",
  customerAddress: "Demo address, Pune",
  contactPerson: "Demo Contact",
  contactNumber: "90001 01001",
  email: "contact@demo-panel.example",
  technicalRequirement: "Salt spray, 96 hours",
  decision: "",
  rows: [{ scopeOfWork: "Salt spray", technicalRequirement: "", capabilityAvailable: "", capabilityDetails: "", capabilitySpecification: "", specialRequirements: "", drawingFileId: null }],
  ...over,
});

let hod = ""; // Level 4 in RPT
let assistant = ""; // Level 5 in RPT
let otherHod = ""; // Level 4 in another department
let execution = ""; // Level 6 in RPT
let quoter = ""; // Level 2 in RPT
let desk = ""; // the Purchase desk
let outsider = ""; // a Level 10 (Admin department) person: not on the Purchase desk, no feasibility right

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("CRM workflow Group 1 (database)", () => {
  beforeAll(async () => {
    await freshDemoData(db);
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const depts = await db.select({ code: s.departments.code }).from(s.departments);
    const other = depts.map((d) => d.code).find((c) => c !== "RPT")!;
    hod = await person(db, "Demo Head Of Department");
    await giveLevel(db, hod, 4);
    await inDepartment(db, hod, "RPT");
    assistant = await person(db, "Demo Assistant Manager");
    await giveLevel(db, assistant, 5);
    await inDepartment(db, assistant, "RPT");
    otherHod = await person(db, "Demo Other Head");
    await giveLevel(db, otherHod, 4);
    await inDepartment(db, otherHod, other);
    execution = await person(db, "Demo Execution Person");
    await giveLevel(db, execution, 6);
    await inDepartment(db, execution, "RPT");
    quoter = await person(db, "Demo Quotation Person");
    await giveLevel(db, quoter, 2);
    await inDepartment(db, quoter, "RPT");
    desk = await person(db, "Demo Purchase Person");
    await giveLevel(db, desk, 9);
    outsider = await person(db, "Demo Admin Person");
    await giveLevel(db, outsider, 10);
  }, 300_000);

  describe("the feasibility form asks why a job is not feasible", () => {
    it("a not-feasible decision needs a reason; Other needs words; the list starts empty", async () => {
      const l = await newLead();
      const { id } = await openFeasibility(db, l.id, hod, "RPT");
      await expect(saveFeasibility(db, id, form({ decision: "Not feasible" }), hod)).rejects.toThrow(/why this is not feasible/);
      await expect(saveFeasibility(db, id, form({ decision: "Not feasible", reason: "Other", reasonNote: "  " }), hod)).rejects.toThrow(/few words/);
      await expect(saveFeasibility(db, id, form({ decision: "Not feasible", reason: "Made up" }), hod)).rejects.toThrow(/from the list/);
      expect((await db.select().from(s.labLists).where(eq(s.labLists.listKey, "feasibility_reason"))).length).toBe(0);
      await saveFeasibility(db, id, form({ decision: "Not feasible", reason: "Other", reasonNote: " needs a bigger chamber " }), hod);
      const [f] = await db.select().from(s.labFeasibility).where(eq(s.labFeasibility.id, id));
      expect([f.decision, f.reason, f.reasonNote]).toEqual(["Not feasible", "Other", "needs a bigger chamber"]);
    });

    it("a reason from the Settings list is kept without words; a feasible decision drops a reason typed before", async () => {
      await addListValue(db, "feasibility_reason", "Machine not available");
      const l = await newLead();
      const { id } = await openFeasibility(db, l.id, hod, "RPT");
      await saveFeasibility(db, id, form({ decision: "Not feasible", reason: "Machine not available", reasonNote: "ignored" }), hod);
      let [f] = await db.select().from(s.labFeasibility).where(eq(s.labFeasibility.id, id));
      expect([f.reason, f.reasonNote]).toEqual(["Machine not available", ""]);
      await saveFeasibility(db, id, form({ decision: "Feasible", reason: "Machine not available" }), hod);
      [f] = await db.select().from(s.labFeasibility).where(eq(s.labFeasibility.id, id));
      expect([f.decision, f.reason, f.reasonNote]).toEqual(["Feasible", "", ""]);
    });

    it("a form that says not feasible cannot be approved without a reason", async () => {
      const l = await newLead();
      const { id } = await openFeasibility(db, l.id, hod, "RPT");
      await db.update(s.labFeasibility).set({ decision: "Not feasible", reason: "", status: "CHECKED" }).where(eq(s.labFeasibility.id, id));
      await expect(approveFeasibility(db, id, hod)).rejects.toThrow(/why this is not feasible/);
    });
  });

  /** Fills in the form, has it checked and approved: what the head of department decides. */
  const decide = async (leadId: string, over: Partial<FeasibilityInput>, by = hod) => {
    const { id } = await openFeasibility(db, leadId, execution, "RPT");
    const [now] = await db.select({ st: s.labFeasibility.status }).from(s.labFeasibility).where(eq(s.labFeasibility.id, id));
    await saveFeasibility(db, id, form(over), execution, now.st === "DRAFT" ? null : "The customer changed the work");
    await checkFeasibility(db, id, assistant);
    return approveFeasibility(db, id, by);
  };
  const part = (scopeOfWork: string, withVendor: boolean) => ({ scopeOfWork, technicalRequirement: "", capabilityAvailable: "", capabilityDetails: "", capabilitySpecification: "", specialRequirements: "", withVendor, drawingFileId: null });
  const VENDOR = { decision: WITH_VENDOR, reason: "Other", reasonNote: "no plating line here" };
  const some = { ...VENDOR, rows: [part("Demo tensile test", false), part("Demo plating", true)] };
  const typeOf = async (id: string) => (await db.select({ t: s.crmStages.type }).from(s.leads).innerJoin(s.crmStages, eq(s.crmStages.id, s.leads.stageId)).where(eq(s.leads.id, id)))[0].t;
  const told = async (key: string) => (await db.select().from(hrNotifications).where(eq(hrNotifications.dedupeKey, `purchase:${key}`))).map((x) => x.userId);

  describe("the three answers of the feasibility check", () => {
    it("with vendor help needs a reason, at least one ticked part, and its scope of work; other answers keep no ticks", async () => {
      const l = await newLead();
      const { id } = await openFeasibility(db, l.id, hod, "RPT");
      await expect(saveFeasibility(db, id, form({ decision: WITH_VENDOR, rows: some.rows }), hod)).rejects.toThrow(/why a vendor is needed/);
      await expect(saveFeasibility(db, id, form({ ...VENDOR, rows: [part("Demo tensile test", false)] }), hod)).rejects.toThrow(/which parts go to a vendor/);
      await expect(saveFeasibility(db, id, form({ ...VENDOR, rows: [part("  ", true)] }), hod)).rejects.toThrow(/scope of work/);
      await saveFeasibility(db, id, form({ decision: "Feasible", rows: some.rows }), hod);
      expect((await db.select().from(s.labFeasibilityRows).where(eq(s.labFeasibilityRows.formId, id))).map((r) => r.withVendor)).toEqual([false, false]);
      expect((await lead(l.id)).isOutsourced).toBe(false);
    });

    it("some parts with a vendor: nothing happens until the HOD approves; then the enquiry stays open, is not lost, and Purchase is told", async () => {
      const l = await newLead();
      const { id } = await openFeasibility(db, l.id, execution, "RPT");
      await saveFeasibility(db, id, form(some), execution);
      await checkFeasibility(db, id, assistant);
      expect([(await lead(l.id)).isOutsourced, await partsOfLead(db, l.id)]).toEqual([false, []]);
      expect(await approveFeasibility(db, id, hod)).toEqual({ enquiry: "VENDOR" });
      const after = await lead(l.id);
      expect([after.isOutsourced, after.outsourcedReason, after.outsourcedDetail, after.outsourcedBy, after.lostAt, await typeOf(l.id)]).toEqual([true, SOME_PARTS, "Other: no plating line here", hod, null, "OPEN"]);
      expect(await partsOfLead(db, l.id)).toEqual([{ text: "Demo tensile test", withVendor: false }, { text: "Demo plating", withVendor: true }]);
      expect((await events(l.id)).filter((e) => e.type === "OUTSOURCED").map((e) => e.message)).toEqual([expect.stringContaining("1 of 2 parts go to a vendor")]);
      const to = await told(`outsource:${l.id}`);
      expect(to).toContain(desk);
      expect(to).not.toContain(outsider);
    });

    it("the whole job with a vendor", async () => {
      const l = await newLead();
      await decide(l.id, { ...VENDOR, rows: [part("Demo plating", true)] });
      expect((await lead(l.id)).outsourcedReason).toBe(WHOLE_JOB);
    });

    it("not feasible: Lost (Not feasible) with the reason of the form, on approval and not before", async () => {
      const l = await newLead();
      const { id } = await openFeasibility(db, l.id, execution, "RPT");
      await saveFeasibility(db, id, form({ decision: "Not feasible", reason: "Machine not available" }), execution);
      await checkFeasibility(db, id, assistant);
      expect(await typeOf(l.id)).toBe("OPEN");
      expect(await approveFeasibility(db, id, hod)).toEqual({ enquiry: "LOST" });
      const after = await lead(l.id);
      const [why] = await db.select().from(s.crmLostReasons).where(eq(s.crmLostReasons.id, after.lostReasonId!));
      expect([await typeOf(l.id), why.name, why.kind, after.lostNote]).toEqual(["LOST", "Not feasible", "NOT_FEASIBLE", "Machine not available"]);
      // A second one uses the same lost reason.
      const m = await newLead();
      await decide(m.id, { decision: "Not feasible", reason: "Machine not available" });
      expect((await lead(m.id)).lostReasonId).toBe(after.lostReasonId);
    });

    it("the form can be changed: back in-house clears the vendor flag and tells Purchase; a vendor again tells Purchase again", async () => {
      const l = await newLead();
      await decide(l.id, some);
      expect(await decide(l.id, { decision: "Feasible" })).toEqual({ enquiry: "IN_HOUSE" });
      const after = await lead(l.id);
      expect([after.isOutsourced, after.outsourcedReason, after.outsourcedDetail, after.outsourcedAt, after.outsourcedBy]).toEqual([false, null, null, null, null]);
      expect(await told(`outsource-back:${l.id}:1`)).toContain(desk);
      expect(await partsOfLead(db, l.id)).toEqual([]);
      await decide(l.id, some);
      expect(await told(`outsource:${l.id}:2`)).toContain(desk);
    });

    it("an enquiry that is lost or has a project is left as it is", async () => {
      const lost = await newLead();
      const [lostStage] = await db.select().from(s.crmStages).where(eq(s.crmStages.type, "LOST"));
      await db.update(s.leads).set({ stageId: lostStage.id }).where(eq(s.leads.id, lost.id));
      expect(await decide(lost.id, some)).toEqual({ enquiry: "NONE" });
      expect((await lead(lost.id)).isOutsourced).toBe(false);
      const running = await newLead();
      await db.insert(s.projects).values({ leadId: running.id, ref: `DEMO-P-${n}` });
      expect(await decide(running.id, { decision: "Not feasible", reason: "Other", reasonNote: "too late to say" })).toEqual({ enquiry: "NONE" });
      expect(await typeOf(running.id)).toBe("OPEN");
    });

    it("while CRM is switched off the form is approved and the enquiry is not touched", async () => {
      const l = await newLead();
      await db.update(s.settings).set({ disabledModules: ["crm"] }).where(eq(s.settings.id, 1));
      try {
        expect(await decide(l.id, some)).toEqual({ enquiry: "NONE" });
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      expect((await lead(l.id)).isOutsourced).toBe(false);
    });
  });

  describe("every vendor said no: Lost (Not feasible)", () => {
    it("only once all have answered no, and only the HOD or Assistant Manager of the department", async () => {
      const { loseWithoutVendorAction } = await import("@/lib/actions/crm-outsource");
      const l = await newLead();
      await decide(l.id, some);
      await expect(loseWithoutVendor(db, l.id)).rejects.toThrow(/Not every vendor has said no/);
      const v = await db.insert(s.vendors).values([{ name: "Demo Plater A" }, { name: "Demo Plater B" }]).returning({ id: s.vendors.id });
      const e = await createVendorEnquiry(db, l.id, { question: "Can you do the demo plating?", replyBy: null, vendorIds: v.map((x) => x.id), fileIds: [] }, desk);
      const rows = await vendorsOfEnquiry(db, e.id);
      const no = { feasible: "NO", price: "", leadDays: "", validTill: "", remark: "", fileId: null };
      await recordReply(db, rows[0].id, no, desk);
      await expect(loseWithoutVendor(db, l.id)).rejects.toThrow(/Not every vendor has said no/);
      await recordReply(db, rows[1].id, no, desk);
      const bodies = (await db.select().from(hrNotifications).where(eq(hrNotifications.userId, hod))).map((x) => x.body).filter((b) => b?.includes("Every vendor asked has now said no"));
      expect(bodies).toHaveLength(1);
      for (const who of [execution, quoter, otherHod, outsider]) {
        current = await userFor(db, who);
        expect((await loseWithoutVendorAction(l.id)).ok, who).toBe(false);
      }
      expect(await typeOf(l.id)).toBe("OPEN");
      current = await userFor(db, assistant);
      expect((await loseWithoutVendorAction(l.id)).ok).toBe(true);
      expect([await typeOf(l.id), (await lead(l.id)).lostNote]).toEqual(["LOST", "None of the 2 vendors asked can do it."]);
    });
  });

  describe("loss kinds", () => {
    it("the starting reasons of a new database carry a kind; a reason added later starts as other", async () => {
      const rows = await db.select().from(s.crmLostReasons);
      const kind = (name: string) => rows.find((r) => r.name === name)?.kind;
      expect(kind("Service not available")).toBe("NOT_FEASIBLE");
      expect(kind("Price too high")).toBe("NOT_CONVERTED");
      expect(kind("Other")).toBe("OTHER");
      const id = await addListItem(db, "lostReasons", { name: "Demo new reason" });
      expect((await db.select().from(s.crmLostReasons).where(eq(s.crmLostReasons.id, id)))[0].kind).toBe("OTHER");
    });

    it("an admin chooses the kind; an unknown kind is refused; other lists ignore a kind", async () => {
      const [r] = await db.select().from(s.crmLostReasons).where(eq(s.crmLostReasons.name, "Demo new reason"));
      await updateListItem(db, "lostReasons", r.id, { name: r.name, kind: "NOT_FEASIBLE" });
      expect((await db.select().from(s.crmLostReasons).where(eq(s.crmLostReasons.id, r.id)))[0].kind).toBe("NOT_FEASIBLE");
      await expect(updateListItem(db, "lostReasons", r.id, { name: r.name, kind: "SOMETHING" })).rejects.toThrow(/kind of loss/);
      // Renaming without a kind leaves the kind as it is.
      await updateListItem(db, "lostReasons", r.id, { name: "Demo renamed reason" });
      expect((await db.select().from(s.crmLostReasons).where(eq(s.crmLostReasons.id, r.id)))[0]).toMatchObject({ name: "Demo renamed reason", kind: "NOT_FEASIBLE" });
      const [src] = await db.select().from(s.crmSources).limit(1);
      await updateListItem(db, "sources", src.id, { name: src.name, kind: "NOT_FEASIBLE" });
      expect((await db.select().from(s.crmSources).where(eq(s.crmSources.id, src.id)))[0].name).toBe(src.name);
    });

    it("the database refuses a kind outside the three", async () => {
      await expect(db.update(s.crmLostReasons).set({ kind: "WHATEVER" }).where(and(eq(s.crmLostReasons.name, "Other")))).rejects.toThrow();
    });

    it("there is still exactly one Lost stage", async () => {
      expect((await db.select().from(s.crmStages).where(eq(s.crmStages.type, "LOST"))).length).toBe(1);
    });
  });
});
