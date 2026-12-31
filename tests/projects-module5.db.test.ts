/**
 * Projects (Module 5), against a real database. Run it on its OWN test database, because database tests drop and rebuild the one they
 * use and other sessions share the default one:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_projects npx vitest run tests/projects-module5.db.test.ts
 *
 * - a project opens by itself when the customer's confirmation is saved (and by hand, once), never without a confirmation;
 * - the steps: in-house and outsourced, only the owner of a step marks it done, moving back needs a reason and reopens later steps;
 * - the promise date (a change needs a reason, kept in the timeline), hold and resume, cancelling through approval row 4;
 * - the numbers (inward, challans, delivery): refused until ACDRI's choices are made, never reused, restart as chosen;
 * - material in marks its steps; challans out and in (outsourced only, status follows what came back); delivery;
 * - the plan: only the head changes it, with a reason; the Execution team asks (row 6); Start test locks it; later or past-dated
 *   changes are special issues (row 7) and are applied when approved;
 * - Settings > Projects: columns, which column each step sits in, machine fields, vendors.
 */
import { readFileSync } from "node:fs";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages, deleteProjectStage, updateProjectStage } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { decideFlow, cancelFlow, mayAsk } from "@/db/flow-writer";
import { createLead, moveLead } from "@/db/lead-writer";
import { ensureFoundation, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import { cancelChallan, createChallanIn, createChallanOut } from "@/db/project-challan-writer";
import { returnedInward } from "@/db/inward-return-read";
import { challanState } from "@/lib/projects/challan";
import { recordDelivery, sendableOn, undoReturns } from "@/db/project-delivery-writer";
import { challanLinks } from "@/db/challan-order-read";
import { purGrns, purOrders, purPcs, purRequests } from "@/db/schema-purchase";
import { cancelLeadInward, recordLeadInward, returnLeadInward } from "@/db/lead-inward-writer";
import { cancelInward, recordInward } from "@/db/project-inward-writer";
import { addPlanNote, askPlanChange, changePlanDirect, startTest } from "@/db/project-plan-writer";
import { addColumn, deleteColumn, moveColumn, renameColumn, saveFacilityMachine, saveProjectNumbers, saveVendor, setStageColumn } from "@/db/project-settings-writer";
import {
  askProjectCancel,
  holdProject,
  markStepDone,
  moveStepBack,
  openProject,
  orderedStepsOf,
  projectColumnsInOrder,
  resumeProject,
  setProjectOutsourced,
  setPromiseDate,
} from "@/db/project-writer";
import { ensureQuoteDefaults } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { columnOfProject, columnOfStage } from "@/lib/projects/board";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { addVendorReports, projectOfGrn, removeVendorReport, vendorReportsOf } from "@/db/vendor-report-writer";
import { buildGrants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";
import { mayOpenFile } from "@/lib/file-access";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it (some imports reach @/db before this file has made its database)
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const today = todayInIndia();
const yesterday = addDays(today, -1);
const tomorrow = addDays(today, 1);

let hod = ""; // Level 4, head of Environmental Testing (ENV)
let otherHod = ""; // Level 4, member of another department
let exec = ""; // Level 6, in ENV
let mat = ""; // Level 7, Material Planning
let purchase = ""; // Level 9
let erp = ""; // Level 3
let finance = ""; // Level 11
let support = ""; // Level 1
let agm = "";
let md = "";
let company: { id: string; name: string };
let vendorId = "";
let facilityId = "";
let main: { projectId: string; leadId: string; ref: string };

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
const inDept = (userId: string, deptCode: string) => db.insert(s.userDepartments).values({ userId, deptCode });
const stageByKey = async (key: string) => (await db.select().from(s.crmStages).where(eq(s.crmStages.key, key)))[0];
const projectStage = async (key: string) => (await db.select().from(s.projectStages).where(eq(s.projectStages.key, key)))[0];
const project = async (id: string) => (await db.select().from(s.projects).where(eq(s.projects.id, id)))[0];
const events = async (id: string) => db.select().from(s.projectEvents).where(eq(s.projectEvents.projectId, id)).orderBy(s.projectEvents.at, s.projectEvents.id);
const stepStatus = async (projectId: string, key: string) => {
  const p = await project(projectId);
  return (await orderedStepsOf(db, p)).find((x) => x.key === key)?.status;
};

/** A new enquiry of ENV, confirmed by a PO: the project opens by itself. */
async function confirmedProject(title: string) {
  const lead = await createLead(db, { title, companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000000002", email: "asha@project-test.example", deptCodes: ["ENV"] });
  const po = await stageByKey("receipt_of_po");
  await moveLead(db, lead.id, po.id, { confirmation: { kind: "PO", note: "PO 4500123 dated 2 Dec" } });
  const [p] = await db.select().from(s.projects).where(eq(s.projects.leadId, lead.id));
  return { lead, project: p };
}

const SET = {
  numberPrefix: "TST",
  inwardPattern: "{prefix}/{dept}/{mm}{yy}/{seq}",
  inwardScope: "DEPARTMENT",
  inwardReset: "MONTH",
  challanOutPattern: "{prefix}/CO/{fy}/{seq3}",
  challanInPattern: "{prefix}/CI/{fy}/{seq3}",
  deliveryPattern: "{prefix}/DC/{fy}/{seq3}",
  challanScope: "INSTITUTE",
  challanReset: "YEAR",
  feedbackLink: "",
};
const NONE = { ...SET, numberPrefix: "", inwardScope: "", inwardReset: "", challanOutPattern: "", challanInPattern: "", deliveryPattern: "", challanScope: "", challanReset: "" };
const item = (description: string, quantity: number, returnable = false) => ({ description, quantity, unit: "nos", returnable });

describe.skipIf(skip)("Projects (Module 5, database)", () => {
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
    await db.update(s.settings).set({ quoteNumberPrefix: "TST" }).where(eq(s.settings.id, 1));

    hod = await person("Hari HOD-Proj");
    otherHod = await person("Omkar Other-Proj");
    exec = await person("Esha Exec-Proj");
    mat = await person("Maya Material-Proj");
    purchase = await person("Nina Purchase-Proj");
    erp = await person("Ravi Erp-Proj");
    finance = await person("Fiona Finance-Proj");
    support = await person("Sunil Support-Proj");
    agm = await person("Asha AGM-Proj");
    md = await person("Mohan MD-Proj");
    await giveLevel(hod, 4);
    await giveLevel(otherHod, 4);
    await giveLevel(exec, 6);
    await giveLevel(mat, 7);
    await giveLevel(purchase, 9);
    await giveLevel(erp, 3);
    await giveLevel(finance, 11);
    await giveLevel(support, 1);
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [] });
    await saveDeptPeople(db, "PPF", { head: otherHod, assistants: [] });
    await saveLeaders(db, { AGM: [agm], MD: [md] });
    await inDept(hod, "ENV");
    await inDept(exec, "ENV");
    await inDept(otherHod, "PPF");

    company = await createCompany(db, { name: "Project Test Works Pvt Ltd", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", gstRegistered: true, gstin: "27AABCU9603R1ZM" });
    const [v] = await db.insert(s.vendors).values({ name: "Demo Plating Works", phone: "9000000003", email: "plating@example.test", address: "Plot 4, Demo Estate" }).returning({ id: s.vendors.id });
    vendorId = v.id;
    const [f] = await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Salt spray chamber" }).returning({ id: s.quoteFacilities.id });
    facilityId = f.id;
    const made = await confirmedProject("Salt spray test of 12 housings");
    main = { projectId: made.project.id, leadId: made.lead.id, ref: made.project.ref };
  }, 240_000);
  afterAll(() => pool.end());

  describe("opening a project", () => {
    it("opens by itself when the customer's confirmation is saved, with the enquiry's number as its reference until a quotation is accepted", async () => {
      const p = await project(main.projectId);
      expect(p).toMatchObject({ leadId: main.leadId, status: "ACTIVE", isOutsourced: false, deptCode: "ENV", confirmedVia: "PO" });
      expect(p.ref).toBeTruthy();
      expect(p.promiseDate).toBeNull(); // nothing is guessed: the promise date is set by a person
      const log = await events(main.projectId);
      expect(log[0]).toMatchObject({ kind: "OPENED" });
      const [lead] = await db.select().from(s.leads).where(eq(s.leads.id, main.leadId));
      expect(lead.projectStartedAt).not.toBeNull();
    });

    it("opening it again by hand finds the same project, and an enquiry that is not confirmed cannot open one", async () => {
      expect(await openProject(db, main.leadId, support)).toEqual({ id: main.projectId, created: false });
      const lead = await createLead(db, { title: "Not confirmed yet", companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000000004", email: "x@project-test.example", deptCodes: ["ENV"] });
      await expect(openProject(db, lead.id, support)).rejects.toThrow(/not confirmed yet/);
      expect(await db.select().from(s.projects).where(eq(s.projects.leadId, lead.id))).toHaveLength(0);
    });

    it("one project per enquiry, even if two people open it at the same moment", async () => {
      const lead = await createLead(db, { title: "Opened twice", companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000000005", email: "y@project-test.example", deptCodes: ["ENV"] });
      await db.update(s.leads).set({ confirmedAt: new Date(), confirmationKind: "EMAIL", confirmationNote: "Email of 3 Dec accepting" }).where(eq(s.leads.id, lead.id));
      const [a, b] = await Promise.all([openProject(db, lead.id, support), openProject(db, lead.id, support)]);
      expect(a.id).toBe(b.id);
      expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
      expect(await db.select().from(s.projects).where(eq(s.projects.leadId, lead.id))).toHaveLength(1);
    });
    it("with Projects switched off in Settings > Modules a confirmation opens no project, the enquiry still moves, and the project opens by hand once Projects is on again (issue #29)", async () => {
      const lead = await createLead(db, { title: "Confirmed while Projects is off", companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000000006", email: "z@project-test.example", deptCodes: ["ENV"] });
      const po = await stageByKey("receipt_of_po");
      await db.update(s.settings).set({ disabledModules: ["projects"] }).where(eq(s.settings.id, 1));
      try {
        const r = await moveLead(db, lead.id, po.id, { confirmation: { kind: "PO", note: "PO 4500999 dated 5 Dec" } });
        expect(r.changed).toBe(true);
        const [moved] = await db.select().from(s.leads).where(eq(s.leads.id, lead.id));
        expect(moved.confirmedAt).not.toBeNull();
        expect(moved.projectStartedAt).toBeNull();
        expect(await db.select().from(s.projects).where(eq(s.projects.leadId, lead.id))).toHaveLength(0);
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      expect((await openProject(db, lead.id, support)).created).toBe(true);
    });
  });

  describe("the steps", () => {
    it("an in-house job has the standard steps and none of the outsourced ones", async () => {
      const keys = (await orderedStepsOf(db, await project(main.projectId))).map((x) => x.key);
      expect(keys).toEqual(expect.arrayContaining(["material_in", "inward_register", "planning", "execution", "invoice", "material_out", "payment_followup", "customer_feedback"]));
      for (const k of ["os_vendor_po", "os_material_dispatch", "os_work_at_vendor", "os_grn"]) expect(keys, k).not.toContain(k);
    });

    it("only the owner of a step marks it done: Material Planning marks Material In, not the HOD or Purchase", async () => {
      const step = await projectStage("material_in");
      await expect(markStepDone(db, main.projectId, step.id, hod)).rejects.toThrow(/belongs to someone else/);
      await expect(markStepDone(db, main.projectId, step.id, purchase)).rejects.toThrow(/belongs to someone else/);
      await markStepDone(db, main.projectId, step.id, mat, "Material checked");
      const done = (await db.select().from(s.projectSteps).where(and(eq(s.projectSteps.projectId, main.projectId), eq(s.projectSteps.stageId, step.id))))[0];
      expect(done).toMatchObject({ status: "DONE", doneBy: mat });
      expect(done.doneAt).not.toBeNull();
      await expect(markStepDone(db, main.projectId, step.id, mat)).rejects.toThrow(/already done/);
    });

    it("the Invoice step has two owner levels, Level 3 and Level 11: both mark it done and move it back, Level 1 does not (issue #107)", async () => {
      const own = (await confirmedProject("Owner levels of the Invoice step")).project.id; // a project of its own, so the other tests' counts stay as they are
      const step = await projectStage("invoice");
      expect(step).toMatchObject({ ownerLevel: 3, ownerLevels: [3, 11], ownerUserId: null });
      await expect(markStepDone(db, own, step.id, support)).rejects.toThrow(/belongs to someone else/);
      await expect(markStepDone(db, own, step.id, hod)).rejects.toThrow(/belongs to someone else/);
      await markStepDone(db, own, step.id, finance, "Invoice raised");
      expect(await stepStatus(own, "invoice")).toBe("DONE");
      await expect(moveStepBack(db, own, step.id, support, "Not mine to move")).rejects.toThrow(/belongs to someone else/);
      await moveStepBack(db, own, step.id, erp, "The amount was wrong");
      expect(await stepStatus(own, "invoice")).not.toBe("DONE");
      await markStepDone(db, own, step.id, erp, "Invoice raised again");
      expect((await db.select().from(s.projectSteps).where(and(eq(s.projectSteps.projectId, own), eq(s.projectSteps.stageId, step.id))))[0]).toMatchObject({ status: "DONE", doneBy: erp });
      await moveStepBack(db, own, step.id, finance, "Put back for the next check");
      expect(await stepStatus(own, "invoice")).not.toBe("DONE");
    });

    it("Settings > CRM > Project steps: an owner can be several levels, each checked; the first stays in owner_level (issue #107)", async () => {
      const step = await projectStage("report_to_customer");
      expect(step.ownerLevel).toBe(1);
      await updateProjectStage(db, step.id, { ownerLevels: [7, 1, 7] });
      expect(await projectStage("report_to_customer")).toMatchObject({ ownerLevel: 1, ownerLevels: [1, 7], ownerUserId: null });
      await expect(updateProjectStage(db, step.id, { ownerLevels: [3, 99] })).rejects.toThrow(/authority levels/);
      expect((await projectStage("report_to_customer")).ownerLevels).toEqual([1, 7]); // nothing was half-saved
      // Level 7 now owns the step too, as Level 1 does; Level 9 does not.
      const own = (await confirmedProject("Owner levels set in Settings")).project.id;
      await expect(markStepDone(db, own, step.id, purchase)).rejects.toThrow(/belongs to someone else/);
      await markStepDone(db, own, step.id, mat, "Sent by Material Planning");
      expect(await stepStatus(own, "report_to_customer")).toBe("DONE");
      // The older single-level patch still works, and clears the list down to that one level.
      await updateProjectStage(db, step.id, { ownerLevel: 11 });
      expect(await projectStage("report_to_customer")).toMatchObject({ ownerLevel: 11, ownerLevels: [11] });
      await updateProjectStage(db, step.id, { ownerLevels: [] });
      expect(await projectStage("report_to_customer")).toMatchObject({ ownerLevel: null, ownerLevels: [] });
      await updateProjectStage(db, step.id, { ownerLevels: [1] });
      expect(await projectStage("report_to_customer")).toMatchObject({ ownerLevel: 1, ownerLevels: [1] });
    });

    it("the SQL for live gives Invoice Level 3 and Level 11 only while it is still exactly Level 3, and running it twice changes nothing more (issue #107)", async () => {
      const text = readFileSync("db/manual/2026-12-invoice-step-levels-3-and-11.sql", "utf8");
      const levels = async () => (await projectStage("invoice")).ownerLevels;
      const set = (v: Partial<typeof s.projectStages.$inferInsert>) => db.update(s.projectStages).set(v).where(eq(s.projectStages.key, "invoice"));
      // Live today: exactly Level 3, no list.
      await set({ ownerLevel: 3, ownerLevels: [], ownerUserId: null });
      await pool.query(text);
      expect(await levels()).toEqual([3, 11]);
      await pool.query(text);
      expect(await levels()).toEqual([3, 11]);
      // Staff gave it other owners, a named person, or a list of their own: nothing is touched.
      await set({ ownerLevel: 5, ownerLevels: [], ownerUserId: null });
      await pool.query(text);
      expect(await levels()).toEqual([]);
      await set({ ownerLevel: 3, ownerLevels: [], ownerUserId: hod });
      await pool.query(text);
      expect(await levels()).toEqual([]);
      await set({ ownerLevel: 3, ownerLevels: [3], ownerUserId: null });
      await pool.query(text);
      expect(await levels()).toEqual([3]);
      await set({ ownerLevel: 3, ownerLevels: [3, 11], ownerUserId: null });
      // The row of every other step is never touched.
      expect((await projectStage("planning")).ownerLevels).toEqual([4]);
    });

    it("the head of a department works on the steps of the projects of their own department only", async () => {
      const step = await projectStage("planning");
      await expect(markStepDone(db, main.projectId, step.id, otherHod)).rejects.toThrow(/belongs to someone else/);
      await markStepDone(db, main.projectId, step.id, hod);
      expect(await stepStatus(main.projectId, "planning")).toBe("DONE");
    });

    it("steps may be done in any order, and a step done while an earlier one waits says so on the timeline (skipped ahead)", async () => {
      const done = (await events(main.projectId)).filter((e) => e.kind === "STEP_DONE");
      const of = (name: string) => done.find((e) => (e.data as { step?: string } | null)?.step === name)!;
      // Material in was the first step; Planning was done while the Inward register was still waiting.
      expect((of((await projectStage("material_in")).name).data as { skippedAhead: string[] }).skippedAhead).toEqual([]);
      expect((of((await projectStage("planning")).name).data as { skippedAhead: string[] }).skippedAhead).toEqual([(await projectStage("inward_register")).name]);
    });

    it("moving back needs a reason, and that step and every later one open again", async () => {
      const mi = await projectStage("material_in");
      await markStepDone(db, main.projectId, (await projectStage("inward_register")).id, mat);
      await expect(moveStepBack(db, main.projectId, mi.id, mat, "no")).rejects.toThrow(/at least 5 letters/);
      await moveStepBack(db, main.projectId, mi.id, mat, "Wrong material was booked in");
      for (const k of ["material_in", "inward_register", "planning"]) expect(await stepStatus(main.projectId, k), k).toBe("PENDING");
      const back = (await events(main.projectId)).filter((e) => e.kind === "STEP_BACK");
      expect(back).toHaveLength(1);
      expect(back[0].reason).toBe("Wrong material was booked in");
      await expect(moveStepBack(db, main.projectId, mi.id, mat, "Trying again now")).rejects.toThrow(/Only a step that is done/);
    });

    it("an outsourced job adds the vendor steps, including Work at the vendor, and an in-house job leaves them out again", async () => {
      const made = await confirmedProject("Plating of 40 brackets");
      await setProjectOutsourced(db, made.project.id, true, support, "The plating is done by a vendor");
      const keys = (await orderedStepsOf(db, await project(made.project.id))).map((x) => x.key);
      expect(keys).toEqual(expect.arrayContaining(["os_vendor_po", "os_material_dispatch", "os_work_at_vendor", "os_grn"]));
      expect(keys.indexOf("os_work_at_vendor")).toBeGreaterThan(keys.indexOf("os_material_dispatch"));
      await setProjectOutsourced(db, made.project.id, false, support, "We can do it in house after all");
      expect((await orderedStepsOf(db, await project(made.project.id))).map((x) => x.key)).not.toContain("os_vendor_po");
    });
  });

  describe("the promise date, hold and cancelling", () => {
    it("the first promise date needs no reason; a change needs one, and both are kept in the timeline", async () => {
      await setPromiseDate(db, main.projectId, addDays(today, 10), support);
      await expect(setPromiseDate(db, main.projectId, addDays(today, 14), support)).rejects.toThrow(/already set/);
      await expect(setPromiseDate(db, main.projectId, addDays(today, 14), support, "ok")).rejects.toThrow(/at least 5 letters/);
      await setPromiseDate(db, main.projectId, addDays(today, 14), support, "The customer's sample arrives late");
      expect((await project(main.projectId)).promiseDate).toBe(addDays(today, 14));
      const log = (await events(main.projectId)).filter((e) => e.kind === "PROMISE");
      expect(log).toHaveLength(2);
      expect(log[1]).toMatchObject({ promiseDate: addDays(today, 14), reason: "The customer's sample arrives late" });
    });

    it("on hold: the card stays where it is, nothing can be marked done until it is resumed", async () => {
      const col = (await project(main.projectId)).currentStageId;
      await holdProject(db, main.projectId, support, "Waiting for the customer's drawing");
      expect((await project(main.projectId)).status).toBe("ON_HOLD");
      expect((await project(main.projectId)).currentStageId).toBe(col);
      await expect(markStepDone(db, main.projectId, (await projectStage("material_in")).id, mat)).rejects.toThrow(/on hold/);
      await expect(holdProject(db, main.projectId, support, "Again for some reason")).rejects.toThrow(/already on hold/);
      await resumeProject(db, main.projectId, support, "The drawing came");
      expect((await project(main.projectId)).status).toBe("ACTIVE");
    });

    it("cancelling is asked by a head of department (row 4), then the AGM and the MD approve; until then the project carries on", async () => {
      const made = await confirmedProject("To be cancelled");
      expect(await mayAsk(db, "project_cancel", hod)).toBe(true);
      expect(await mayAsk(db, "project_cancel", support)).toBe(false);
      await expect(askProjectCancel(db, made.project.id, support, "The customer withdrew the order")).rejects.toThrow(/does not list you/);
      await expect(askProjectCancel(db, made.project.id, hod, "no")).rejects.toThrow(/at least 5 letters/);
      const { requestId } = await askProjectCancel(db, made.project.id, hod, "The customer withdrew the order");
      expect((await project(made.project.id)).status).toBe("ACTIVE");
      await expect(askProjectCancel(db, made.project.id, hod, "Asking one more time")).rejects.toThrow(/waiting/i);
      await decideFlow(db, requestId, agm, "APPROVE", "Customer confirmed by email.");
      expect((await project(made.project.id)).status).toBe("ACTIVE"); // the MD decides last
      await decideFlow(db, requestId, md, "APPROVE", "Agreed, cancel it.");
      const p = await project(made.project.id);
      expect(p).toMatchObject({ status: "CANCELLED", cancelReason: "The customer withdrew the order" });
      expect(p.cancelledAt).not.toBeNull();
      await expect(markStepDone(db, made.project.id, (await projectStage("material_in")).id, mat)).rejects.toThrow(/cancelled/);
      await expect(holdProject(db, made.project.id, support, "Put on hold please")).rejects.toThrow(/cancelled/);
    });

    it("a refused or withdrawn cancellation leaves the project as it was, and says so", async () => {
      const made = await confirmedProject("Cancellation refused");
      const { requestId } = await askProjectCancel(db, made.project.id, hod, "Customer may withdraw the order");
      await decideFlow(db, requestId, agm, "REJECT", "Customer still wants the work.");
      expect((await project(made.project.id)).status).toBe("ACTIVE");
      expect((await events(made.project.id)).some((e) => e.kind === "CANCEL_REFUSED")).toBe(true);
      const again = await askProjectCancel(db, made.project.id, hod, "Customer may withdraw the order again");
      await cancelFlow(db, again.requestId, hod, "Asked by mistake");
      expect((await project(made.project.id)).status).toBe("ACTIVE");
      expect((await events(made.project.id)).filter((e) => e.kind === "CANCEL_REFUSED")).toHaveLength(2);
    });
  });

  describe("the numbers", () => {
    it("nothing is numbered until ACDRI's choices are made: the screen says what is missing and nothing is saved", async () => {
      await saveProjectNumbers(db, NONE);
      const input = { projectId: main.projectId, receivedOn: today, receivedBy: null, note: "", items: [item("Test housing", 12)] };
      await expect(recordInward(db, input, mat)).rejects.toThrow(/not set up yet/);
      expect(await db.select().from(s.inwardEntries)).toHaveLength(0);
      await expect(createChallanOut(db, { projectId: main.projectId, vendorId, challanDate: today, purpose: "Plating", noOrderReason: "Small urgent job", expectedReturnOn: null, note: "", items: [item("Bracket", 4)] }, mat)).rejects.toThrow();
      await expect(recordDelivery(db, { projectId: main.projectId, deliveredOn: today, sentBy: null, itemsNote: "Test housings", note: "" }, mat)).rejects.toThrow(/not set up yet/);
    });

    it("a pattern that does not show what it counts by is refused when it is saved", async () => {
      await expect(saveProjectNumbers(db, { ...SET, inwardPattern: "{prefix}/{yy}/{seq}", inwardScope: "INSTITUTE", inwardReset: "MONTH" })).rejects.toThrow(/month/i); // (a department scope would be refused first, for the missing {dept})
      await expect(saveProjectNumbers(db, { ...SET, inwardPattern: "{prefix}/{mm}{yy}/{seq}", inwardScope: "DEPARTMENT" })).rejects.toThrow(/\{dept\}/);
      await expect(saveProjectNumbers(db, { ...SET, inwardPattern: "{nonsense}/{seq}" })).rejects.toThrow(/not a token/);
      await expect(saveProjectNumbers(db, { ...SET, inwardScope: "SOMETIMES" })).rejects.toThrow(/institute or for each department/);
    });

    it("once chosen, inward numbers follow the pattern, are never reused (even after a cancel) and restart per department and month", async () => {
      await saveProjectNumbers(db, SET);
      const mk = (projectId: string, receivedOn: string) => recordInward(db, { projectId, receivedOn, receivedBy: null, note: "", items: [item("Test housing", 12, true)] }, mat);
      const a = await mk(main.projectId, today);
      const b = await mk(main.projectId, today);
      const mm = today.slice(5, 7);
      const yy = today.slice(2, 4);
      expect(a.number).toBe(`TST/ENV/${mm}${yy}/1`);
      expect(b.number).toBe(`TST/ENV/${mm}${yy}/2`);
      await cancelInward(db, b.id, mat, "Booked on the wrong project");
      const c = await mk(main.projectId, today);
      expect(c.number).toBe(`TST/ENV/${mm}${yy}/3`);
      // another department counts on its own
      const other = await confirmedProject("Mechanical enquiry");
      await db.update(s.projects).set({ deptCode: "PPF" }).where(eq(s.projects.id, other.project.id));
      expect((await mk(other.project.id, today)).number).toBe(`TST/PPF/${mm}${yy}/1`);
      // a date in the future is refused, and a cancelled entry cannot be cancelled twice
      await expect(mk(main.projectId, tomorrow)).rejects.toThrow(/future/);
      await expect(cancelInward(db, b.id, mat, "Cancelling it again")).rejects.toThrow(/already cancelled/);
      await expect(cancelInward(db, c.id, mat, "no")).rejects.toThrow(/at least 5 letters/);
    });
  });

  describe("material in, challans and delivery", () => {
    it("recording the inward entry marks Material In and Inward Register done, with who received it", async () => {
      const made = await confirmedProject("Material in marks steps");
      await recordInward(db, { projectId: made.project.id, receivedOn: today, receivedBy: purchase, note: "Two boxes", items: [item("Sample bracket", 6), item("Fixture", 1, true)] }, mat);
      expect(await stepStatus(made.project.id, "material_in")).toBe("DONE");
      expect(await stepStatus(made.project.id, "inward_register")).toBe("DONE");
      const [e] = await db.select().from(s.inwardEntries).where(eq(s.inwardEntries.projectId, made.project.id));
      expect(e.receivedBy).toBe(purchase);
      const rows = await db.select().from(s.inwardItems).where(eq(s.inwardItems.entryId, e.id));
      expect(rows.map((r) => r.returnable).sort()).toEqual([false, true]);
      await expect(recordInward(db, { projectId: made.project.id, receivedOn: today, receivedBy: null, note: "", items: [] }, mat)).rejects.toThrow(/at least one item/);
      await expect(recordInward(db, { projectId: made.project.id, receivedOn: today, receivedBy: null, note: "", items: [item("Bad", 0)] }, mat)).rejects.toThrow(/above zero/);
    });

    it("material for a feasibility check is recorded on the enquiry, in the same register, and joins the project with its number", async () => {
      const lead = await createLead(db, { title: "Feasibility sample", companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000000002", email: "asha@project-test.example", deptCodes: ["ENV"] });
      const rec = (over = {}) => recordLeadInward(db, { leadId: lead.id, receivedOn: today, receivedBy: null, note: "For the check", items: [item("Sample bracket", 3, true), item("Drawing", 1)], ...over }, mat);
      await expect(rec({ receivedOn: tomorrow })).rejects.toThrow(/future/);
      await expect(rec({ items: [] })).rejects.toThrow(/at least one item/);
      const kept = await rec();
      const gone = await rec();
      const wrong = await rec();
      const seq = (n: string) => Number(n.split("/").at(-1));
      expect([seq(gone.number) - seq(kept.number), seq(wrong.number) - seq(gone.number)]).toEqual([1, 1]);
      await expect(returnLeadInward(db, gone.id, yesterday, mat)).rejects.toThrow(/before it was received/);
      await returnLeadInward(db, gone.id, today, mat);
      await expect(cancelLeadInward(db, gone.id, "Entered by mistake")).rejects.toThrow(/already sent back/);
      await expect(cancelLeadInward(db, wrong.id, "no")).rejects.toThrow(/at least 5 letters/);
      await cancelLeadInward(db, wrong.id, "Entered by mistake");
      // The project's own numbers go on after the enquiry's: one register.
      expect(seq((await recordInward(db, { projectId: main.projectId, receivedOn: today, receivedBy: null, note: "", items: [item("Housing", 1)] }, mat)).number)).toBe(seq(wrong.number) + 1);
      await moveLead(db, lead.id, (await stageByKey("receipt_of_po")).id, { confirmation: { kind: "PO", note: "PO 4500124 dated 2 Dec" } });
      const [p] = await db.select().from(s.projects).where(eq(s.projects.leadId, lead.id));
      const joined = await db.select().from(s.inwardEntries).where(eq(s.inwardEntries.projectId, p.id));
      expect(joined.map((e) => e.number)).toEqual([kept.number]); // not the one sent back, not the cancelled one
      expect((await db.select().from(s.inwardItems).where(eq(s.inwardItems.entryId, joined[0].id))).map((i) => [i.description, Number(i.quantity), i.returnable]).sort()).toEqual([["Drawing", 1, false], ["Sample bracket", 3, true]]);
      expect(await stepStatus(p.id, "material_in")).not.toBe("DONE"); // more may come
      await expect(rec()).rejects.toThrow(/has a project now/);
      await expect(returnLeadInward(db, kept.id, today, mat)).rejects.toThrow(/on the project now/);
    });

    it("challans are for outsourced jobs only, with a vendor from the list; the status follows what came back", async () => {
      const made = await confirmedProject("Plating job with a vendor");
      const out = (n = 10) => ({ projectId: made.project.id, vendorId, challanDate: today, purpose: "Nickel plating", noOrderReason: "Small urgent job", expectedReturnOn: addDays(today, 7), note: "", items: [item("Bracket", n), item("Clamp", 2)] });
      await expect(createChallanOut(db, out(), mat)).rejects.toThrow(/outsourced/);
      await setProjectOutsourced(db, made.project.id, true, support, "The plating is done by a vendor");
      await expect(createChallanOut(db, { ...out(), vendorId: "00000000-0000-4000-8000-000000000000" }, mat)).rejects.toThrow(/vendor from the list/);
      await expect(createChallanOut(db, { ...out(), expectedReturnOn: addDays(today, -3) }, mat)).rejects.toThrow(/on or after/);
      const c = await createChallanOut(db, out(), mat);
      expect(c.number).toMatch(/^TST\/CO\/\d{4}-\d{2}\/001$/);
      expect(await stepStatus(made.project.id, "os_material_dispatch")).toBe("DONE");
      const lines = await db.select().from(s.projectChallanItems).where(eq(s.projectChallanItems.challanId, c.id)).orderBy(s.projectChallanItems.sortOrder);
      const [bracket, clamp] = lines;
      const status = async () => (await db.select().from(s.projectChallans).where(eq(s.projectChallans.id, c.id)))[0].status;
      expect(await status()).toBe("OPEN");
      const back = (items: { outItemId: string; quantity: number }[]) => createChallanIn(db, { outChallanId: c.id, challanDate: today, note: "", items }, mat);
      await expect(back([{ outItemId: bracket.id, quantity: 11 }])).rejects.toThrow(/only 10/);
      const in1 = await back([{ outItemId: bracket.id, quantity: 6 }]);
      expect(in1.number).toMatch(/^TST\/CI\/\d{4}-\d{2}\/001$/);
      expect(await status()).toBe("PARTLY_RETURNED");
      // The vendor's report came with the items: it is on the project, opens for who sees projects, and is taken off with a reason.
      const upload = async (kind: "CRM" | "PO" = "CRM") => (await db.insert(s.files).values({ kind, fileName: "demo-vendor-report.pdf", mime: "application/pdf", size: 10, blobPath: `local/demo-${Math.random()}` }).returning())[0].id;
      const report = await upload();
      await expect(createChallanIn(db, { outChallanId: c.id, challanDate: today, note: "", items: [{ outItemId: bracket.id, quantity: 1 }], reportFileIds: [await upload("PO")] }, mat)).rejects.toThrow(/could not be found/);
      const withReport = await createChallanIn(db, { outChallanId: c.id, challanDate: today, note: "", items: [{ outItemId: bracket.id, quantity: 1 }], reportFileIds: [report] }, mat);
      const [kept] = await vendorReportsOf(db, made.project.id);
      expect(kept).toMatchObject({ fileId: report, name: "demo-vendor-report.pdf", cameWith: `challan in ${withReport.number}` });
      await expect(addVendorReports(db, { projectId: made.project.id, fileIds: [report] }, mat)).rejects.toThrow(/already with the project/);
      const sees = (permissions: Permission[]) => ({ id: mat, teamMemberId: mat, grants: buildGrants([{ permissions, scopeOwnDepartments: false }], { allDepartments: true, departments: [] }) });
      expect(await mayOpenFile(db, sees(["projects.view"]), { id: report, kind: "CRM" })).toBe(true);
      expect(await mayOpenFile(db, sees(["purchase.view"]), { id: report, kind: "CRM" })).toBe(false);
      await expect(removeVendorReport(db, kept.id, mat, "")).rejects.toThrow();
      await removeVendorReport(db, kept.id, mat, "The wrong file was added");
      expect(await vendorReportsOf(db, made.project.id)).toEqual([]);
      expect(await mayOpenFile(db, sees(["projects.view"]), { id: report, kind: "CRM" })).toBe(false);
      await cancelChallan(db, withReport.id, mat, "Entered by mistake here");
      const in2 = await back([{ outItemId: bracket.id, quantity: 4 }, { outItemId: clamp.id, quantity: 2 }]);
      expect(await status()).toBe("RETURNED");
      // cancelling a challan in puts the items back with the vendor; a challan out with returns against it cannot be cancelled
      await cancelChallan(db, in2.id, mat, "Entered against the wrong challan");
      expect(await status()).toBe("PARTLY_RETURNED");
      await expect(cancelChallan(db, c.id, mat, "Sent by mistake")).rejects.toThrow(/Cancel those first/);
    });

    it("a challan out is tied to the vendor's approved purchase order and its PCS; without one it needs a reason; it closes with the GRN", async () => {
      const made = await confirmedProject("Coating job under a purchase order");
      await setProjectOutsourced(db, made.project.id, true, support, "The coating is done by a vendor");
      const other = await confirmedProject("Another job");
      const order = async (over: { projectId?: string; leadId?: string }, no: string, status = "APPROVED") => {
        const [r] = await db.insert(purRequests).values({ requestNo: `PR-${no}`, deptCode: "ENV", title: "Coating", status: "CONVERTED", ...over }).returning();
        const [pcs] = await db.insert(purPcs).values({ pcsNo: `PCS-${no}`, requestId: r.id, status: "APPROVED" } as typeof purPcs.$inferInsert).returning();
        return (await db.insert(purOrders).values({ poNo: `PO-${no}`, requestId: r.id, pcsId: pcs.id, vendorId, deptCode: "ENV", status }).returning())[0];
      };
      const po = await order({ leadId: made.project.leadId }, "CH1"); // made for the enquiry, before the project
      const draft = await order({ projectId: made.project.id }, "CH2", "DRAFT");
      const foreign = await order({ projectId: other.project.id }, "CH3");
      const out = (over = {}) => createChallanOut(db, { projectId: made.project.id, vendorId: null, challanDate: today, purpose: "Coating", expectedReturnOn: null, note: "", items: [item("Plate", 2)], ...over }, mat);
      await expect(out({ vendorId })).rejects.toThrow(/purchase order, or write why/);
      await expect(out({ vendorId, noOrderReason: "no" })).rejects.toThrow(/at least 5 letters/);
      await expect(out({ orderId: draft.id })).rejects.toThrow(/approved purchase order made for this job/);
      await expect(out({ orderId: foreign.id })).rejects.toThrow(/approved purchase order made for this job/);
      const c = await out({ orderId: po.id });
      const row = async () => (await db.select().from(s.projectChallans).where(eq(s.projectChallans.id, c.id)))[0];
      expect(await row()).toMatchObject({ orderId: po.id, pcsId: po.pcsId, vendorId, noOrderReason: null });
      const shown = async () => {
        const r = await row();
        const link = (await challanLinks(db, [r])).get(r.id);
        expect(link).toMatchObject({ poNo: "PO-CH1", pcsNo: "PCS-CH1" });
        return challanState({ direction: "OUT", status: r.status, ordered: true, grnNo: link!.grnNo }).label;
      };
      expect(await shown()).toBe("With the vendor");
      const [line] = await db.select().from(s.projectChallanItems).where(eq(s.projectChallanItems.challanId, c.id));
      await createChallanIn(db, { outChallanId: c.id, challanDate: today, note: "", items: [{ outItemId: line.id, quantity: 2 }] }, mat);
      const grn = (no: string, receivedOn: string, status: string) => db.insert(purGrns).values({ grnNo: no, orderId: po.id, vendorId, deptCode: "ENV", receivedOn, status });
      await grn("GRN-CH-OLD", yesterday, "ACCEPTED"); // before the items went out
      await grn("GRN-CH-DRAFT", today, "DRAFT");
      expect(await shown()).toBe("All returned, waiting for the GRN");
      await grn("GRN-CH-OK", today, "ACCEPTED");
      expect(await shown()).toBe("Closed");
      // The vendor's report can come with the goods receipt too: it lands on the same project, and Purchase can open it.
      const [ok] = await db.select().from(purGrns).where(eq(purGrns.grnNo, "GRN-CH-OK"));
      expect((await projectOfGrn(db, ok.id))?.id).toBe((await row()).projectId);
      const [f] = await db.insert(s.files).values({ kind: "CRM", fileName: "demo-grn-report.pdf", mime: "application/pdf", size: 10, blobPath: "local/demo-grn-report" }).returning();
      await addVendorReports(db, { projectId: (await row()).projectId, fileIds: [f.id], grnId: ok.id }, mat);
      expect(await vendorReportsOf(db, (await row()).projectId)).toMatchObject([{ fileId: f.id, cameWith: "GRN GRN-CH-OK" }]);
      expect(await mayOpenFile(db, { id: mat, teamMemberId: mat, grants: buildGrants([{ permissions: ["purchase.view"], scopeOwnDepartments: false }], { allDepartments: true, departments: [] }) }, { id: f.id, kind: "CRM" })).toBe(true);
    });

    it("a delivery marks Material Out done and takes the next delivery number", async () => {
      const made = await confirmedProject("Delivery of reports");
      const d = await recordDelivery(db, { projectId: made.project.id, deliveredOn: today, sentBy: null, itemsNote: "12 housings and the sample fixture", note: "Handed over at the gate" }, mat);
      expect(d.number).toMatch(/^TST\/DC\/\d{4}-\d{2}\/001$/);
      expect(await stepStatus(made.project.id, "material_out")).toBe("DONE");
      await expect(recordDelivery(db, { projectId: made.project.id, deliveredOn: tomorrow, sentBy: null, itemsNote: "Things", note: "" }, mat)).rejects.toThrow(/future/);
      await expect(recordDelivery(db, { projectId: made.project.id, deliveredOn: today, sentBy: null, itemsNote: "", note: "" }, mat)).rejects.toThrow(/what was sent/);
    });

    it("Material Out marks the customer's returnable material as returned, in parts too, never more than is here (#133)", async () => {
      const made = await confirmedProject("Returnable samples");
      const e = await recordInward(db, { projectId: made.project.id, receivedOn: yesterday, receivedBy: null, note: "", items: [item("Sample", 3, true), item("Drawing", 1)] }, mat);
      const lines = await db.select().from(s.inwardItems).where(eq(s.inwardItems.entryId, e.id)).orderBy(s.inwardItems.sortOrder);
      const [sample, drawing] = lines;
      const send = (returns: { itemId: string; quantity: number }[], over = {}) => recordDelivery(db, { projectId: made.project.id, deliveredOn: today, sentBy: null, itemsNote: "", note: "", returns, ...over }, mat);
      await expect(send([])).rejects.toThrow(/what was sent/);
      await expect(send([{ itemId: drawing.id, quantity: 1 }])).rejects.toThrow(/not returnable material/);
      await expect(send([{ itemId: sample.id, quantity: 4 }])).rejects.toThrow(/only 3 is still here/);
      await expect(send([{ itemId: sample.id, quantity: Number.NaN }])).rejects.toThrow(/as a number/);
      await expect(send([{ itemId: sample.id, quantity: 1 }, { itemId: sample.id, quantity: 1 }])).rejects.toThrow(/listed twice/);
      await expect(send([{ itemId: sample.id, quantity: 1 }], { deliveredOn: addDays(today, -5) })).rejects.toThrow(/before it was received/);
      const other = await confirmedProject("Not its material");
      await expect(send([{ itemId: sample.id, quantity: 1 }], { projectId: other.project.id })).rejects.toThrow(/not returnable material of this project/);
      const d1 = await send([{ itemId: sample.id, quantity: 1 }]);
      const [saved] = await db.select().from(s.projectDeliveries).where(eq(s.projectDeliveries.id, d1.id));
      expect(saved.itemsNote).toMatch(/^Returned: 1 .*Sample/);
      const back = async () => (await returnedInward(db, [sample.id])).get(sample.id);
      expect((await back())?.quantity).toBe(1);
      await expect(cancelInward(db, e.id, mat, "Entered by mistake")).rejects.toThrow(/already gone back/);
      // Two people sending the rest at the same moment: only one goes through.
      const two = await Promise.allSettled([send([{ itemId: sample.id, quantity: 2 }]), send([{ itemId: sample.id, quantity: 2 }])]);
      expect(two.filter((t) => t.status === "fulfilled")).toHaveLength(1);
      expect(await back()).toMatchObject({ quantity: 3, deliveries: [{ number: d1.number }, {}] });
      await expect(send([{ itemId: sample.id, quantity: 1 }])).rejects.toThrow(/already gone back/);
      // Marked by mistake: the material is here again, and can go back later.
      await expect(undoReturns(db, d1.id, mat, "no")).rejects.toThrow(/at least 5 letters/);
      await undoReturns(db, d1.id, mat, "Wrong box was ticked");
      expect((await back())?.quantity).toBe(2);
      await expect(undoReturns(db, d1.id, mat, "Wrong box was ticked")).rejects.toThrow(/No material is marked/);
      await send([{ itemId: sample.id, quantity: 1 }]);
      expect((await back())?.quantity).toBe(3);
    });

    it("files come with material in and open for people who see projects; a delivery names only this project's own invoices and reports", async () => {
      const upload = async (name: string) => (await db.insert(s.files).values({ kind: "CRM", blobPath: `demo/${name}`, fileName: name, size: 10, mime: "image/png" }).returning())[0].id;
      const photo = await upload("demo-part.png");
      const p = await confirmedProject("Demo material with a photo");
      const line = [{ description: "Demo bracket", quantity: 2, unit: "nos", returnable: true }];
      await expect(recordInward(db, { projectId: p.project.id, receivedOn: today, receivedBy: null, note: "", items: line, fileIds: [crypto.randomUUID()] }, mat)).rejects.toThrow(/could not be found/);
      const e = await recordInward(db, { projectId: p.project.id, receivedOn: today, receivedBy: null, note: "", items: line, fileIds: [photo, photo] }, mat);
      expect((await db.select().from(s.inwardEntries).where(eq(s.inwardEntries.id, e.id)))[0].fileIds).toEqual([photo]);
      const me = (perms: Permission[]) => ({ id: mat, teamMemberId: mat, grants: buildGrants([{ permissions: perms, scopeOwnDepartments: false }], { allDepartments: true, departments: [] }) });
      const [f] = await db.select().from(s.files).where(eq(s.files.id, photo));
      expect(await mayOpenFile(db, me(["projects.view"]), f)).toBe(true);
      expect(await mayOpenFile(db, me(["purchase.view"]), f)).toBe(false);

      const [item] = await db.select().from(s.inwardItems).where(eq(s.inwardItems.entryId, e.id));
      const out = { projectId: p.project.id, deliveredOn: today, sentBy: null, itemsNote: "", note: "", returns: [{ itemId: item.id, quantity: 2 }] };
      await expect(recordDelivery(db, { ...out, sentWithIds: [crypto.randomUUID()] }, mat)).rejects.toThrow(/not a raised invoice or issued report/);
      const d = await recordDelivery(db, out, mat);
      expect((await db.select().from(s.projectDeliveries).where(eq(s.projectDeliveries.id, d.id)))[0].sentWith).toEqual([]);
      // The invoices and reports offered are the project's own.
      expect(await sendableOn(db, p.project.id)).toEqual([]);
    });

    it("every step done closes the project, and moving a step back opens it again", async () => {
      const made = await confirmedProject("Closing a project");
      const steps = await orderedStepsOf(db, made.project);
      // Each step is marked by a person holding the level that owns it.
      const owner = (level: number | null) => {
        const who = ({ 1: support, 3: erp, 4: hod, 7: mat, 9: purchase, 11: finance } as Record<number, string>)[level ?? 1];
        if (!who) throw new Error(`No test person for level ${level}`);
        return who;
      };
      for (const st of steps) await markStepDone(db, made.project.id, st.stageId, owner(st.ownerLevel));
      expect((await project(made.project.id)).status).toBe("CLOSED");
      const last = steps.at(-1)!;
      await moveStepBack(db, made.project.id, last.stageId, owner(last.ownerLevel), "Feedback was not recorded properly");
      expect((await project(made.project.id)).status).toBe("ACTIVE");
    });
  });

  describe("the plan", () => {
    let planId = "";
    let entryId = "";
    const target = () => ({ projectId: main.projectId, deptCode: "ENV" });

    it("only the head of the department changes the plan, and every change has a reason", async () => {
      const add = { op: "ADD" as const, facilityId, activity: "Salt spray, 96 hours", planDate: addDays(today, 3), startsAt: "09:00", endsAt: "17:00" };
      await expect(changePlanDirect(db, target(), add, exec, "Planning the test")).rejects.toThrow(/Only the head of ENV/);
      await expect(changePlanDirect(db, target(), add, otherHod, "Planning the test")).rejects.toThrow(/Only the head of ENV/);
      await expect(changePlanDirect(db, target(), add, hod, "no")).rejects.toThrow(/at least 5 letters/);
      await expect(changePlanDirect(db, target(), { ...add, planDate: undefined }, hod, "Planning the test")).rejects.toThrow(/date/);
      await expect(changePlanDirect(db, target(), { ...add, startsAt: "17:00", endsAt: "09:00" }, hod, "Planning the test")).rejects.toThrow(/after the start/);
      const r = await changePlanDirect(db, target(), add, hod, "Planning the test");
      planId = r.planId;
      const [e] = await db.select().from(s.projectPlanEntries).where(eq(s.projectPlanEntries.planId, planId));
      entryId = e.id;
      expect(e).toMatchObject({ activity: "Salt spray, 96 hours", planDate: addDays(today, 3), facilityName: "Salt spray chamber", status: "PLANNED" });
      const log = (await events(main.projectId)).filter((x) => x.kind === "PLAN");
      expect(log.at(-1)?.reason).toBe("Planning the test");
      // a facility of another department is not accepted
      const [other] = await db.insert(s.quoteFacilities).values({ deptCode: "PPF", name: "Tensile machine" }).returning({ id: s.quoteFacilities.id });
      await expect(changePlanDirect(db, target(), { ...add, facilityId: other.id }, hod, "Wrong facility")).rejects.toThrow(/facility of this department/);
    });

    it("the head moves and removes activities with a reason, but never into or out of a day that has passed", async () => {
      await changePlanDirect(db, { planId }, { op: "MOVE", entryId, planDate: addDays(today, 4) }, hod, "The chamber is busy that day");
      expect((await db.select().from(s.projectPlanEntries).where(eq(s.projectPlanEntries.id, entryId)))[0].planDate).toBe(addDays(today, 4));
      await expect(changePlanDirect(db, { planId }, { op: "MOVE", entryId, planDate: yesterday }, hod, "Moving it back in time")).rejects.toThrow(/Nothing is changed in the past/);
      await expect(changePlanDirect(db, { planId }, { op: "ADD", activity: "Late entry", planDate: yesterday }, hod, "Adding something in the past")).rejects.toThrow(/Nothing is changed in the past/);
    });

    it("the Execution team asks for a change (row 6): nothing changes until the head and the AGM approve", async () => {
      await expect(askPlanChange(db, { planId }, { op: "MOVE", entryId, planDate: addDays(today, 6) }, hod, "The head changes it directly")).rejects.toThrow(/change the plan yourself/);
      const { requestId, special } = await askPlanChange(db, { planId }, { op: "MOVE", entryId, planDate: addDays(today, 6) }, exec, "The sample arrives two days later");
      expect(special).toBe(false);
      const [req] = await db.select().from(s.flowRequests).where(eq(s.flowRequests.id, requestId));
      expect(req.ruleKey).toBe("planning_change");
      expect((await db.select().from(s.projectPlanEntries).where(eq(s.projectPlanEntries.id, entryId)))[0].planDate).toBe(addDays(today, 4));
      await decideFlow(db, requestId, hod, "APPROVE", "Fine, the sample is the problem.");
      await decideFlow(db, requestId, agm, "APPROVE", "Approved.");
      expect((await db.select().from(s.projectPlanEntries).where(eq(s.projectPlanEntries.id, entryId)))[0].planDate).toBe(addDays(today, 6));
    });

    it("Start test records who and when and locks the plan; the head can no longer change it", async () => {
      const empty = await confirmedProject("Nothing planned");
      await expect(startTest(db, { projectId: empty.project.id, deptCode: "ENV" }, exec)).rejects.toThrow(/Nothing is planned yet/);
      await startTest(db, { planId }, exec);
      const [plan] = await db.select().from(s.projectPlans).where(eq(s.projectPlans.id, planId));
      expect(plan.startedAt).not.toBeNull();
      expect(plan.startedBy).toBe(exec);
      await expect(startTest(db, { planId }, exec)).rejects.toThrow(/already started/);
      await expect(changePlanDirect(db, { planId }, { op: "MOVE", entryId, planDate: addDays(today, 7) }, hod, "Trying after the test started")).rejects.toThrow(/plan is locked/);
    });

    it("after the test started a change is a special issue (row 7): the Execution team asks, it is marked, and an approval applies it", async () => {
      const { requestId, special } = await askPlanChange(db, { planId }, { op: "MOVE", entryId, planDate: addDays(today, 8) }, exec, "The chamber broke down during the test");
      expect(special).toBe(true);
      const [req] = await db.select().from(s.flowRequests).where(eq(s.flowRequests.id, requestId));
      expect(req.ruleKey).toBe("backdated_change");
      expect(req.summary.startsWith("Special issue: ")).toBe(true);
      await decideFlow(db, requestId, hod, "APPROVE", "Seen the breakdown report.");
      await decideFlow(db, requestId, agm, "APPROVE", "Approved as a special issue.");
      expect((await db.select().from(s.projectPlanEntries).where(eq(s.projectPlanEntries.id, entryId)))[0].planDate).toBe(addDays(today, 8));
      expect((await events(main.projectId)).some((e) => e.kind === "PLAN" && /Special issue approved/.test(e.summary))).toBe(true);
    });

    it("a refused request changes nothing and says so in the timeline", async () => {
      const { requestId } = await askPlanChange(db, { planId }, { op: "REMOVE", entryId }, exec, "We do not need this test any more");
      await decideFlow(db, requestId, hod, "REJECT", "The customer still needs it.");
      expect((await db.select().from(s.projectPlanEntries).where(eq(s.projectPlanEntries.id, entryId)))[0].status).toBe("PLANNED");
      expect((await events(main.projectId)).some((e) => e.kind === "PLAN" && /not approved/.test(e.summary))).toBe(true);
    });

    it("a past day is also a special issue when nobody has started a test: the head is told to ask", async () => {
      const made = await confirmedProject("Past day");
      await changePlanDirect(db, { projectId: made.project.id, deptCode: "ENV" }, { op: "ADD", activity: "Vibration test", planDate: addDays(today, 2) }, hod, "First plan for the project");
      const [pl] = await db.select().from(s.projectPlans).where(eq(s.projectPlans.projectId, made.project.id));
      const [en] = await db.select().from(s.projectPlanEntries).where(eq(s.projectPlanEntries.planId, pl.id));
      const r = await askPlanChange(db, { planId: pl.id }, { op: "MOVE", entryId: en.id, planDate: yesterday }, exec, "The test was actually done yesterday");
      expect(r.special).toBe(true);
    });

    it("negotiation notes are kept with their date, and need a few words", async () => {
      await expect(addPlanNote(db, main.projectId, { heldOn: today, note: "  ", emailId: null }, hod)).rejects.toThrow(/what was discussed/);
      await addPlanNote(db, main.projectId, { heldOn: today, note: "Customer asked for the test in the first week of January.", emailId: null }, hod);
      const notes = await db.select().from(s.projectPlanNotes).where(eq(s.projectPlanNotes.projectId, main.projectId));
      expect(notes).toHaveLength(1);
      expect(notes[0].heldOn).toBe(today);
    });
  });

  describe("Settings > Projects", () => {
    it("columns can be added, renamed and moved; a column that still holds steps cannot be deleted", async () => {
      await addColumn(db, "Dispatch check");
      await expect(addColumn(db, "dispatch check")).rejects.toThrow(/already a column/);
      const cols = await db.select().from(s.projectColumns).orderBy(s.projectColumns.sortOrder);
      const mine = cols.find((c) => c.name === "Dispatch check")!;
      expect(mine.sortOrder).toBeGreaterThan(cols.filter((c) => c.key !== mine.key).at(-1)!.sortOrder);
      await renameColumn(db, mine.key, "Dispatch");
      await moveColumn(db, mine.key, "left");
      const after = await db.select().from(s.projectColumns).orderBy(s.projectColumns.sortOrder);
      expect(after.map((c) => c.name).indexOf("Dispatch")).toBe(after.length - 2);
      await expect(deleteColumn(db, "planning")).rejects.toThrow(/step.* sit/);
      await deleteColumn(db, mine.key);
      expect((await db.select().from(s.projectColumns)).some((c) => c.key === mine.key)).toBe(false);
    });

    it("a column whose steps hold project cards cannot be deleted; once its steps move, the cards move with them and it can go", async () => {
      await addColumn(db, "Cards check");
      const col = (await db.select().from(s.projectColumns)).find((c) => c.name === "Cards check")!;
      const made = await confirmedProject("Cards in a column");
      const st = await projectStage("inward_register");
      const home = columnOfStage(st)!;
      // Material in is the first step; the project stays in its column while "Inward register" is moved to the new one.
      await setStageColumn(db, st.id, col.key, hod);
      await expect(deleteColumn(db, col.key)).rejects.toThrow(/can't be deleted yet.*step sits/);
      const cols = await projectColumnsInOrder(db);
      const steps = await orderedStepsOf(db, await project(made.project.id));
      expect(steps.find((x) => x.key === "inward_register")!.column).toBe(col.key);
      expect(columnOfProject(steps, cols)).toBeTruthy();
      // The step goes back to its own column: the column is empty and can be deleted, and the project did not lose its step.
      await setStageColumn(db, st.id, home, hod);
      await deleteColumn(db, col.key);
      const after = await orderedStepsOf(db, await project(made.project.id));
      expect(after.find((x) => x.key === "inward_register")!.column).toBe(home);
      expect((await db.select().from(s.projectColumns)).some((c) => c.key === col.key)).toBe(false);
    });

    it("a step moved to 'No column' is no longer a step of any project; one with a column is", async () => {
      const made = await confirmedProject("Steps follow the settings");
      const st = await projectStage("raw_data_sheet");
      const keys = async () => (await orderedStepsOf(db, await project(made.project.id))).map((x) => x.key);
      expect(await keys()).toContain("raw_data_sheet");
      await setStageColumn(db, st.id, "", hod);
      expect(await keys()).not.toContain("raw_data_sheet");
      await setStageColumn(db, st.id, "execution", hod);
      expect(await keys()).toContain("raw_data_sheet");
      await expect(setStageColumn(db, st.id, "no_such_column", hod)).rejects.toThrow(/no longer exists/);
    });

    it("a project step that has been used cannot be deleted from Settings > CRM", async () => {
      const st = await projectStage("planning");
      await expect(deleteProjectStage(db, st.id)).rejects.toThrow(/No column|project/i);
    });

    it("machine ID and calibration due date are saved on the facility, empty by default", async () => {
      const [before] = await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.id, facilityId));
      expect(before.machineCode).toBeNull();
      expect(before.calibrationDueOn).toBeNull();
      await saveFacilityMachine(db, facilityId, { machineCode: "ENV-SS-01", calibrationDueOn: addDays(today, 90) });
      const [after] = await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.id, facilityId));
      expect(after).toMatchObject({ machineCode: "ENV-SS-01", calibrationDueOn: addDays(today, 90) });
      await expect(saveFacilityMachine(db, facilityId, { machineCode: "", calibrationDueOn: "31-12-2026" })).rejects.toThrow(/calibration due date/);
    });

    it("vendors: a name and contact details; the same name twice is refused", async () => {
      await expect(saveVendor(db, null, { name: "Demo Plating Works", phone: "", email: "", address: "", isActive: true })).rejects.toThrow(/already a vendor/);
      await expect(saveVendor(db, null, { name: "New Vendor", phone: "", email: "not-an-email", address: "", isActive: true })).rejects.toThrow(/email/);
      await saveVendor(db, null, { name: "Demo Anodising Works", phone: "9000000006", email: "anod@example.test", address: "", isActive: true });
      expect((await db.select().from(s.vendors).where(sql`name = 'Demo Anodising Works'`))).toHaveLength(1);
    });
  });
});
