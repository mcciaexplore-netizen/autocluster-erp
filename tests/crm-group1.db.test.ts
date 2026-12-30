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
import { moveBackInHouse, moveToOutsource, NOT_FEASIBLE_IN_HOUSE } from "@/db/crm-outsource-writer";
import { addListItem, updateListItem } from "@/db/crm-lists-writer";
import { approveFeasibility, openFeasibility, saveFeasibility, type FeasibilityInput } from "@/db/lab-feasibility-writer";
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
  isOutsourced: false,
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

  /** An enquiry whose feasibility form says Not feasible. */
  const noLead = async () => {
    const l = await newLead();
    const { id } = await openFeasibility(db, l.id, hod, "RPT");
    await db.update(s.labFeasibility).set({ decision: "Not feasible", reason: "Other", reasonNote: "too large" }).where(eq(s.labFeasibility.id, id));
    return l;
  };

  describe("Move to Outsource: the same enquiry stays open", () => {
    it("flags it, keeps it open and not lost, writes History and tells the Purchase desk only", async () => {
      const l = await noLead();
      await expect(moveToOutsource(db, l.id, hod, { reason: "", note: "" })).rejects.toThrow(/why this goes to Outsource/);
      const r = await moveToOutsource(db, l.id, hod, { reason: "Other", note: "needs a vendor with a larger chamber" });
      expect(r.noticed).toBeGreaterThanOrEqual(1);
      const after = await lead(l.id);
      expect([after.isOutsourced, after.outsourcedReason, after.outsourcedDetail, after.outsourcedBy]).toEqual([true, NOT_FEASIBLE_IN_HOUSE, "Other: needs a vendor with a larger chamber", hod]);
      expect(after.outsourcedAt).not.toBeNull();
      // Open, not lost.
      const [stage] = await db.select().from(s.crmStages).where(eq(s.crmStages.id, after.stageId));
      expect(stage.type).toBe("OPEN");
      expect([after.lostAt, after.lostReasonId]).toEqual([null, null]);
      const ev = (await events(l.id)).filter((e) => e.type === "OUTSOURCED");
      expect(ev).toHaveLength(1);
      expect(ev[0].message).toContain("Not feasible in-house");
      const notices = await db.select().from(hrNotifications).where(eq(hrNotifications.dedupeKey, `purchase:outsource:${l.id}`));
      const to = notices.map((x) => x.userId);
      expect(to).toContain(desk);
      expect(to).not.toContain(outsider);
      expect(to).not.toContain(hod);
      expect(notices[0].link).toBe(`/purchase/enquiries/${l.id}`);
      await expect(moveToOutsource(db, l.id, hod, { reason: "Other", note: "again please" })).rejects.toThrow(/already marked Outsource/);
    });

    it("feasibility comes first: not from Contacted without a form, nor while the form is undecided or says Feasible (#146)", async () => {
      const [contacted] = await db.select().from(s.crmStages).where(eq(s.crmStages.name, "Contacted"));
      const l = await newLead();
      await db.update(s.leads).set({ stageId: contacted.id }).where(eq(s.leads.id, l.id));
      const move = () => moveToOutsource(db, l.id, assistant, { reason: "Other", note: "a vendor always does this work" });
      await expect(move()).rejects.toThrow(/feasibility check comes first/);
      const { id } = await openFeasibility(db, l.id, hod, "RPT");
      await expect(move()).rejects.toThrow(/feasibility check comes first/);
      await db.update(s.labFeasibility).set({ decision: "Feasible" }).where(eq(s.labFeasibility.id, id));
      await expect(move()).rejects.toThrow(/feasibility check comes first/);
      expect((await lead(l.id)).isOutsourced).toBe(false);
    });

    it("takes a reason from the Settings list", async () => {
      await addListValue(db, "feasibility_reason", "Beyond our testing scope");
      const l = await noLead();
      await moveToOutsource(db, l.id, assistant, { reason: "Beyond our testing scope", note: "" });
      expect((await lead(l.id)).outsourcedDetail).toBe("Beyond our testing scope");
      await expect(moveToOutsource(db, (await noLead()).id, hod, { reason: "Not on the list", note: "" })).rejects.toThrow(/from the list/);
    });

    it("can be taken back in-house with a reason, and the flag and its words are cleared", async () => {
      const l = await noLead();
      await moveToOutsource(db, l.id, hod, { reason: "Other", note: "vendor needed for now" });
      await expect(moveBackInHouse(db, l.id, hod, "no")).rejects.toThrow(/few words/);
      await moveBackInHouse(db, l.id, hod, "the lab found a fixture");
      const after = await lead(l.id);
      expect([after.isOutsourced, after.outsourcedReason, after.outsourcedDetail, after.outsourcedAt, after.outsourcedBy]).toEqual([false, null, null, null, null]);
      expect((await events(l.id)).filter((e) => e.type === "OUTSOURCED")).toHaveLength(2);
      await expect(moveBackInHouse(db, l.id, hod, "it was never outsourced")).rejects.toThrow(/not marked Outsource/);
    });

    it("refuses a lost enquiry, one that already has a project, and one that is not there", async () => {
      const lost = await noLead();
      const [lostStage] = await db.select().from(s.crmStages).where(eq(s.crmStages.type, "LOST"));
      await db.update(s.leads).set({ stageId: lostStage.id }).where(eq(s.leads.id, lost.id));
      await expect(moveToOutsource(db, lost.id, hod, { reason: "Other", note: "should not work" })).rejects.toThrow(/open enquiry/);
      const withProject = await noLead();
      await db.insert(s.projects).values({ leadId: withProject.id, ref: `DEMO-P-${n}` });
      await expect(moveToOutsource(db, withProject.id, hod, { reason: "Other", note: "should not work" })).rejects.toThrow(/already has a project/);
      await expect(moveToOutsource(db, "00000000-0000-4000-8000-000000000009", hod, { reason: "Other", note: "nothing here" })).rejects.toThrow(/could not be found/);
    });

    it("the flag follows the enquiry into its project (an outsourced job)", async () => {
      const l = await noLead();
      await moveToOutsource(db, l.id, hod, { reason: "Other", note: "vendor needed" });
      expect((await lead(l.id)).isOutsourced).toBe(true); // project-writer copies leads.is_outsourced when it opens the project (tests/projects-module5)
    });
  });

  describe("who may move an enquiry, through the real action", () => {
    it("the HOD and the Assistant Manager of the department may; the Execution team, the Quotation person, another department's HOD and the Admin department may not", async () => {
      const { moveToOutsourceAction, moveBackInHouseAction } = await import("@/lib/actions/crm-outsource");
      const l = await noLead();
      for (const who of [execution, quoter, otherHod, outsider]) {
        current = await userFor(db, who);
        const r = await moveToOutsourceAction(l.id, "Other", "should be refused");
        expect(r.ok, who).toBe(false);
      }
      expect((await lead(l.id)).isOutsourced).toBe(false);
      current = await userFor(db, assistant);
      const ok = await moveToOutsourceAction(l.id, "Other", "assistant manager moved it");
      expect(ok.ok).toBe(true);
      expect((await lead(l.id)).outsourcedBy).toBe(assistant);
      current = await userFor(db, otherHod);
      expect((await moveBackInHouseAction(l.id, "not mine to move back")).ok).toBe(false);
      current = await userFor(db, hod);
      expect((await moveBackInHouseAction(l.id, "the HOD takes it back")).ok).toBe(true);
    });

    it("refuses in plain words, and writes nothing, while CRM is switched off", async () => {
      const { moveToOutsourceAction } = await import("@/lib/actions/crm-outsource");
      const l = await noLead();
      await db.update(s.settings).set({ disabledModules: ["crm"] }).where(eq(s.settings.id, 1));
      current = await userFor(db, hod);
      const r = await moveToOutsourceAction(l.id, "Other", "crm is off");
      await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toMatch(/switched off|permission|not allowed/i);
      expect((await lead(l.id)).isOutsourced).toBe(false);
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
