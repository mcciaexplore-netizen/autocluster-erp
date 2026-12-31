/**
 * Lab work (Module 6), against a real database. Run it on its OWN test database, because database tests drop and rebuild the one they
 * use and other sessions share the default one:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_lab npx vitest run tests/lab-module6.db.test.ts
 *
 * - what comes with the app (forms, dropdown lists, sign-off lines, the two data sheet templates) and what stays empty until ACDRI chooses;
 * - Settings > Lab work: the report number choices, document-control details, dropdown values, ULR prefixes, tests, sign-off roles;
 * - the feasibility form, the job card and the raw data sheet: Draft -> Checked -> Approved, someone else checks, a change after checking
 *   or approval needs a reason (and an approved one becomes an amendment A1, A2), rework only by the head of the department;
 * - the test report: numbers refused until set up, one per sample with a letter, never reused; Draft -> Reviewed -> Authorised -> Issued
 *   through approval row 9; calibration blocks authorising until the authoriser records a reason; after authorising, a change goes through
 *   approval row 8 and every version is kept; the outbox; sample retention and its reminder;
 * - every change is in History, with its reason; a switched-off module refuses its actions; every download checks permission first.
 */
import { readFileSync } from "node:fs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { decideFlow } from "@/db/flow-writer";
import { ensureLabDefaults } from "@/db/lab-defaults";
import { approveFeasibility, checkFeasibility, openFeasibility, saveFeasibility, sendBackFeasibility, type FeasibilityInput } from "@/db/lab-feasibility-writer";
import { approveJobCard, checkJobCard, openJobCard, reworkJobCard, saveJobCard, sendBackJobCard, type JobCardInput } from "@/db/lab-jobcard-writer";
import { linkedDatesOf } from "@/db/lab-links";
import { reportNumberNotice } from "@/db/lab-numbers";
import { askReportEdit, cancelReport, chooseReportLayout, createReport, issueReport, queueReportEmail, recordCalibrationReason, recordDisposal, saveAmendment, saveReport, sendDisposalReminders, sendReportForReview } from "@/db/lab-report-writer";
import { addListValue, saveCalibrationRule, saveFormControl, saveNumbering, saveSignoff, saveTemplate, saveTest, saveUlrPrefix, setListValueActive } from "@/db/lab-settings-writer";
import { approveSheet, checkSheet, createSheet, saveSheet } from "@/db/lab-sheet-writer";
import { createLead, moveLead } from "@/db/lead-writer";
import { saveAlternateSignatory } from "@/db/lab-issuer";
import { nextOfReport } from "@/db/next-step";
import { reviewersOf } from "@/db/lab-reviewers";
import { ensureFoundation, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import { orderedStepsOf } from "@/db/project-writer";
import { changePlanDirect, endTest, startTest } from "@/db/project-plan-writer";
import { ensureQuoteDefaults } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import "@/lib/activity"; // makes the record histories also go to the Activity log (for a signed-in person)
import { setActorResolver } from "@/lib/auth/actor";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { mayOpenFile } from "@/lib/file-access";
import { WITH_VENDOR } from "@/lib/lab/feasibility-reason";
import { defaultReviewer } from "@/lib/lab/reviewers";
import { DEFAULT_TEMPLATES } from "@/lib/lab/templates";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { clearWipeLeftovers, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const today = todayInIndia();

let hod = ""; // Level 4, head of Environmental Testing (ENV)
let asst = ""; // Level 5, the department's Assistant Manager
let exec = ""; // Level 6, in ENV: prepares and tests
let exec2 = ""; // Level 6, in ENV: a second person
let otherExec = ""; // Level 6, in another department
let otherAsst = ""; // Level 5, the Assistant Manager of another department (PPF)
let extraAsst = ""; // Level 5, in ENV: made a second Assistant Manager by the one test that needs two
let support = ""; // Level 1
let agm = "";
let md = "";
let company: { id: string; name: string };
let okMachine = "";
let noDateMachine = "";
let expiredMachine = "";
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
const inDepartment = (userId: string, deptCode: string) => db.insert(s.userDepartments).values({ userId, deptCode });
const stageByKey = async (key: string) => (await db.select().from(s.crmStages).where(eq(s.crmStages.key, key)))[0];

/** A new enquiry of ENV, confirmed by a PO: the project opens by itself. */
async function confirmedProject(title: string) {
  const lead = await createLead(db, { title, companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000100002", email: "asha@lab-test.example", deptCodes: ["ENV"] });
  const po = await stageByKey("receipt_of_po");
  await moveLead(db, lead.id, po.id, { confirmation: { kind: "PO", note: "PO 4500123 dated 2 Dec" } });
  const [p] = await db.select().from(s.projects).where(eq(s.projects.leadId, lead.id));
  return { lead, project: p };
}

const NUMBERING = { reportPrefix: "", reportPattern: "{prefix}/{dept}/{mm}{yy}/{seq4}", reportScope: "DEPARTMENT", reportReset: "MONTH", sampleRetentionMonths: 1, placeOfIssue: "Pune" };
const history = async (type: string, id: string) => db.select().from(s.activityLog).where(and(eq(s.activityLog.entityType, type), eq(s.activityLog.entityId, id))).orderBy(s.activityLog.id);
const reportRow = async (id: string) => (await db.select().from(s.labReports).where(eq(s.labReports.id, id)))[0];

/** What the app says when a reason is missing or too short (lib/reason.ts). */
const NEEDS_REASON = /write why, in at least 5 letters/i;
/**
 * A record's history is copied to the Activity log only for a signed-in person (lib/activity.ts), and tests are nobody by default, so the
 * tests that read History need someone signed in, as tests/crm-module3.db.test.ts does. The steps of one record are made in different tests
 * (a form is created in one, checked and approved in the next, amended in a third), so every test starts with this person signed in and
 * ends with them signed out.
 */
let logReader: { userId: string; name: string; teamMemberId: string };
beforeEach(() => setActorResolver(async () => logReader));
afterEach(() => setActorResolver(async () => null));

const FEAS: FeasibilityInput = {
  formDate: today,
  deptCode: "ENV",
  customerName: "Lab Test Works Pvt Ltd",
  customerAddress: "Plot 9, Demo Estate, Pune 411019",
  contactPerson: "Asha Demo",
  contactNumber: "9000100002",
  email: "asha@lab-test.example",
  technicalRequirement: "Salt spray test, 96 hours",
  decision: "Feasible",
  rows: [{ scopeOfWork: "Salt spray on 3 housings", technicalRequirement: "ASTM B117", capabilityAvailable: "Yes", capabilityDetails: "Chamber 1", capabilitySpecification: "5% NaCl, 35 °C", specialRequirements: "", drawingFileId: null }],
};
const cardInput = (testName: string): JobCardInput => ({
  cardDate: today,
  testName,
  rows: [{ rowKey: "testing_requirement_date", yes: true, remark: "Asked by phone", manualDate: today }],
  materialSpec: [{ label: "Material", value: "Mild steel, zinc plated" }],
  files: [],
});
const contentOf = (extra: Record<string, unknown> = {}) => ({ reportDate: today, conclusion: "The samples passed the 96 hour test.", customerName: "Lab Test Works Pvt Ltd", testName: "Salt spray", ...extra });

/** A job card with a data sheet and a numbered report, ready to be filled in. */
async function jobWithReport(title: string) {
  const made = await confirmedProject(title);
  const card = await openJobCard(db, made.project.id, exec);
  const [tpl] = await db.select().from(s.labTemplates).where(eq(s.labTemplates.code, "salt_spray"));
  const sheet = await createSheet(db, card.id, tpl.id, "Salt spray", exec);
  const report = await createReport(db, card.id, exec, sheet.id);
  return { ...made, cardId: card.id, sheetId: sheet.id, reportId: report.id, number: report.number };
}

/** Sends a report for review and runs it through row 9: the Assistant Manager, then the HOD. */
async function authorise(reportId: string) {
  const { requestId } = await sendReportForReview(db, reportId, exec);
  await decideFlow(db, requestId, asst, "APPROVE", "Readings checked against the sheet.");
  await decideFlow(db, requestId, hod, "APPROVE", "Authorised.");
  return requestId;
}

describe.skipIf(skip)("Lab work (Module 6, database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx); // document numbers an earlier test file or the Lab demo left in lab_forms
      await loadDemoData(tx, { quiet: true, crm: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await db.update(s.settings).set({ crmM3DefaultsAt: null }).where(eq(s.settings.id, 1));
    await ensureCrmModule3Defaults(db);
    await applyAcdriStages(db);
    await ensureQuoteDefaults(db);
    await db.update(s.settings).set({ quoteNumberPrefix: "TST" }).where(eq(s.settings.id, 1));

    const [lm] = await db.insert(s.teamMembers).values({ name: "Lena Log-Reader" }).returning({ id: s.teamMembers.id });
    const [lu] = await db.insert(s.appUsers).values({ teamMemberId: lm.id, fullName: "Lena Log-Reader", email: "lena.log-reader@example.test", canSignIn: true }).returning({ id: s.appUsers.id });
    logReader = { userId: lu.id, name: "Lena Log-Reader", teamMemberId: lm.id };
    hod = await person("Hari HOD-Lab");
    asst = await person("Anita Asst-Lab");
    exec = await person("Esha Exec-Lab");
    exec2 = await person("Eknath Exec2-Lab");
    otherExec = await person("Omkar Other-Lab");
    otherAsst = await person("Oona Other-Asst");
    extraAsst = await person("Edgar Extra-Asst");
    support = await person("Sunil Support-Lab");
    agm = await person("Asha AGM-Lab");
    md = await person("Mohan MD-Lab");
    await giveLevel(hod, 4);
    await giveLevel(asst, 5);
    await giveLevel(exec, 6);
    await giveLevel(exec2, 6);
    await giveLevel(otherExec, 6);
    await giveLevel(otherAsst, 5);
    await giveLevel(extraAsst, 5);
    await giveLevel(support, 1);
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [asst] });
    await saveLeaders(db, { AGM: [agm], MD: [md] });
    for (const u of [hod, asst, exec, exec2]) await inDepartment(u, "ENV");
    await inDepartment(otherExec, "PPF");
    await inDepartment(extraAsst, "ENV");
    await inDepartment(otherAsst, "PPF");
    await saveDeptPeople(db, "PPF", { head: null, assistants: [otherAsst] });

    company = await createCompany(db, { name: "Lab Test Works Pvt Ltd", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", gstRegistered: true, gstin: "27AABCU9603R1ZM" });
    const [a] = await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Salt spray chamber", machineCode: "SSC-01", calibrationDueOn: addDays(today, 60) }).returning({ id: s.quoteFacilities.id });
    const [b] = await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Humidity chamber", machineCode: "HC-02" }).returning({ id: s.quoteFacilities.id });
    const [c] = await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Thermal shock chamber", machineCode: "TS-03", calibrationDueOn: addDays(today, -12) }).returning({ id: s.quoteFacilities.id });
    [okMachine, noDateMachine, expiredMachine] = [a.id, b.id, c.id];
    main = await (async () => {
      const made = await confirmedProject("Salt spray test of 3 housings");
      return { projectId: made.project.id, leadId: made.lead.id, ref: made.project.ref };
    })();
  }, 240_000);
  afterAll(() => pool.end());

  describe("what comes with the app, and what stays empty until ACDRI chooses", () => {
    it("the three forms, the four dropdown values, the ten sign-off lines and the two templates are there once, even if the set-up runs twice", async () => {
      await ensureLabDefaults(db);
      await ensureLabDefaults(db);
      expect((await db.select().from(s.labForms)).map((f) => f.formKey).sort()).toEqual(["feasibility", "job_card", "report", "report_consolidated"]);
      const lists = (await db.select().from(s.labLists)).map((l) => `${l.listKey}:${l.value}`).sort();
      expect(lists).toEqual(["capability_available:No", "capability_available:Yes", "feasibility_decision:Feasible", "feasibility_decision:Not feasible"]);
      expect(await db.select().from(s.labSignoffs)).toHaveLength(10);
      const templates = await db.select().from(s.labTemplates);
      expect(templates.map((t) => t.code).sort()).toEqual(["general", "salt_spray"]);
      for (const d of DEFAULT_TEMPLATES) expect(templates.find((t) => t.code === d.code)!.definition).toEqual(JSON.parse(JSON.stringify(d.definition)));
      expect(templates.find((t) => t.code === "general")!.isGeneral).toBe(true);
      expect(await db.select().from(s.labSettings)).toHaveLength(1);
      expect((await db.select().from(s.labSettings))[0].reportPattern).toBe("{prefix}/{dept}/{mm}{yy}/{seq4}"); // placeholders, never a company short name typed into the pattern
      expect((await db.select().from(s.labSettings))[0].allowExpiredCalibration).toBe(true); // "Allow authorising with expired calibration, with a reason": on until an Admin switches it off
    });

    it("document-control details, the report number choices, the prefix and the place of issue start empty: nothing is typed for ACDRI in the code (the one exception: the test report's document number, Issue #52)", async () => {
      for (const f of await db.select().from(s.labForms)) expect([f.formNo, f.issueNo, f.issueDate, f.amendNo, f.amendDate], f.formKey).toEqual([f.formKey === "report" ? "ACDRI/LAB/F-11" : null, null, null, null, null]);
      for (const t of await db.select().from(s.labTemplates)) expect([t.formNo, t.issueNo, t.issueDate], String(t.code)).toEqual([null, null, null]);
      const [set] = await db.select().from(s.labSettings);
      expect([set.reportScope, set.reportReset, set.reportPrefix, set.placeOfIssue]).toEqual([null, null, null, null]);
      expect(set.sampleRetentionMonths).toBe(1);
      expect(await db.select().from(s.labTests)).toHaveLength(0); // no tests or standards are made up
    });

    it("until the report number is chosen, a report cannot be started, in plain words and with nothing saved", async () => {
      const notice = await reportNumberNotice(db);
      expect(notice).toMatch(/not set up yet/);
      const made = await confirmedProject("Numbering not chosen yet");
      const card = await openJobCard(db, made.project.id, exec);
      await expect(createReport(db, card.id, exec)).rejects.toThrow(/not set up yet/);
      expect(await db.select().from(s.labReports).where(eq(s.labReports.cardId, card.id))).toHaveLength(0);
      const [c] = await db.select().from(s.labJobCards).where(eq(s.labJobCards.id, card.id));
      expect(c.reportBase).toBeNull();
    });
  });

  describe("Settings > Lab work", () => {
    it("a number pattern that cannot keep numbers apart is refused, and a good choice is saved", async () => {
      await expect(saveNumbering(db, { ...NUMBERING, reportPattern: "{prefix}/{mm}{yy}/{seq4}" })).rejects.toThrow(/needs \{dept\}/);
      await expect(saveNumbering(db, { ...NUMBERING, reportPattern: "{prefix}/{dept}/{seq4}" })).rejects.toThrow(/month and the year/);
      await expect(saveNumbering(db, { ...NUMBERING, reportScope: "WEEKLY" })).rejects.toThrow(/choose how the running number counts/);
      await expect(saveNumbering(db, { ...NUMBERING, sampleRetentionMonths: 61 })).rejects.toThrow(/between 0 and 60/);
      await saveNumbering(db, NUMBERING);
      const [set] = await db.select().from(s.labSettings);
      expect(set).toMatchObject({ reportScope: "DEPARTMENT", reportReset: "MONTH", reportPattern: "{prefix}/{dept}/{mm}{yy}/{seq4}", placeOfIssue: "Pune", sampleRetentionMonths: 1 });
      expect(await reportNumberNotice(db)).toBeNull();
    });

    it("document-control details are kept per form, and a date that is not a date is refused", async () => {
      await expect(saveFormControl(db, "report", { formNo: "DEMO/F-11", issueNo: "1", issueDate: "soon", amendNo: "", amendDate: "" })).rejects.toThrow(/choose a date/);
      await expect(saveFormControl(db, "nonsense", { formNo: "", issueNo: "", issueDate: "", amendNo: "", amendDate: "" })).rejects.toThrow(/could not be found/);
      await saveFormControl(db, "report", { formNo: "DEMO/F-11", issueNo: "1", issueDate: "2026-04-01", amendNo: "0", amendDate: "" });
      const [f] = await db.select().from(s.labForms).where(eq(s.labForms.formKey, "report"));
      expect(f).toMatchObject({ formNo: "DEMO/F-11", issueNo: "1", issueDate: "2026-04-01", amendNo: "0", amendDate: null });
    });

    it("dropdown values can be added and switched off without losing the ones already used", async () => {
      await addListValue(db, "feasibility_decision", "Feasible with conditions");
      const [row] = await db.select().from(s.labLists).where(eq(s.labLists.value, "Feasible with conditions"));
      expect(row.isActive).toBe(true);
      await setListValueActive(db, row.id, false);
      expect((await db.select().from(s.labLists).where(eq(s.labLists.id, row.id)))[0].isActive).toBe(false);
      await expect(addListValue(db, "not_a_list", "x")).rejects.toThrow();
    });

    it("tests and standards per department: no repeats, and a ULR prefix per lab that can be cleared", async () => {
      await saveTest(db, { deptCode: "ENV", name: "Salt spray", standard: "ASTM B117", templateId: null, active: true });
      await expect(saveTest(db, { deptCode: "ENV", name: "Salt spray", standard: "", templateId: null, active: true })).rejects.toThrow(/already on the list/);
      await expect(saveTest(db, { deptCode: "ENV", name: " ", standard: "", templateId: null, active: true })).rejects.toThrow(/write the test name/);
      await saveUlrPrefix(db, "ENV", "TC-DEMO-");
      expect((await db.select().from(s.labUlrPrefixes).where(eq(s.labUlrPrefixes.deptCode, "ENV")))[0].prefix).toBe("TC-DEMO-");
      await saveUlrPrefix(db, "ENV", "");
      expect(await db.select().from(s.labUlrPrefixes).where(eq(s.labUlrPrefixes.deptCode, "ENV"))).toHaveLength(0);
      await expect(saveUlrPrefix(db, "ZZZ", "x")).rejects.toThrow(/could not be found/);
    });

    it("sign-off lines follow a role from the list (never a typed name), and a signature must be a picture", async () => {
      await expect(saveSignoff(db, { formKey: "job_card", position: 1, label: "Checked by", token: "someone@example.test", signatureFileId: null })).rejects.toThrow(/choose a role/);
      await expect(saveSignoff(db, { formKey: "job_card", position: 1, label: "X", token: "level:5", signatureFileId: null })).rejects.toThrow(/write the label/);
      await saveSignoff(db, { formKey: "job_card", position: 1, label: "Checked by (Test Engineer)", token: "level:5", signatureFileId: null });
      const [pdf] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/x.pdf", fileName: "x.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      await expect(saveSignoff(db, { formKey: "job_card", position: 1, label: "Checked by (Test Engineer)", token: "level:5", signatureFileId: pdf.id })).rejects.toThrow(/PNG or JPG/);
    });

    it("a data sheet template that is empty or has a bad range is refused; a good one is saved under its own name", async () => {
      await expect(saveTemplate(db, { name: "Empty", deptCode: null, isGeneral: false, control: { formNo: "", issueNo: "", issueDate: "", amendNo: "", amendDate: "" }, definition: {}, active: true })).rejects.toThrow(/empty/);
      await expect(saveTemplate(db, { name: "Bad", deptCode: null, isGeneral: false, control: { formNo: "", issueNo: "", issueDate: "", amendNo: "", amendDate: "" }, definition: { headerFields: [{ label: "P", type: "number", min: 9, max: 1 }] }, active: true })).rejects.toThrow(/lowest value/);
      await saveTemplate(db, { name: "Humidity", deptCode: "ENV", isGeneral: false, control: { formNo: "DEMO/F-20", issueNo: "", issueDate: "", amendNo: "", amendDate: "" }, definition: { headerFields: [{ label: "Humidity", type: "number", min: 90, max: 98, unit: "%" }], testFields: [], tables: [] }, active: true });
      const [t] = await db.select().from(s.labTemplates).where(eq(s.labTemplates.name, "Humidity"));
      expect(t.formNo).toBe("DEMO/F-20");
      expect(t.definition.headerFields[0]).toMatchObject({ key: "humidity", min: 90, max: 98 });
      await expect(saveTemplate(db, { name: "Humidity", deptCode: null, isGeneral: false, control: { formNo: "", issueNo: "", issueDate: "", amendNo: "", amendDate: "" }, definition: t.definition, active: true })).rejects.toThrow(/already exists/);
    });
  });

  describe("the feasibility form", () => {
    let formId = "";

    it("opens once for an enquiry, from what the enquiry already knows, as a draft", async () => {
      const a = await openFeasibility(db, main.leadId, exec);
      const b = await openFeasibility(db, main.leadId, support);
      expect(a.created).toBe(true);
      expect(b).toEqual({ id: a.id, created: false });
      formId = a.id;
      const [f] = await db.select().from(s.labFeasibility).where(eq(s.labFeasibility.id, formId));
      expect(f).toMatchObject({ status: "DRAFT", deptCode: "ENV", amendNo: 0, customerName: company.name });
      expect(await db.select().from(s.labFeasibility).where(eq(s.labFeasibility.leadId, main.leadId))).toHaveLength(1);
    });

    it("dropdown answers must come from the lists in Settings, and text has a length limit", async () => {
      await expect(saveFeasibility(db, formId, { ...FEAS, decision: "Maybe" }, exec)).rejects.toThrow(/choose the decision from the list/);
      await expect(saveFeasibility(db, formId, { ...FEAS, rows: [{ ...FEAS.rows[0], capabilityAvailable: "Perhaps" }] }, exec)).rejects.toThrow(/choose the capability from the list/);
      await expect(saveFeasibility(db, formId, { ...FEAS, technicalRequirement: "x".repeat(4001) }, exec)).rejects.toThrow(/under 4,000 characters/);
      await expect(saveFeasibility(db, formId, { ...FEAS, decision: "Feasible with conditions" }, exec)).rejects.toThrow(/from the list/); // switched off above
    });

    it("a draft saves freely; someone else checks it (never the person who prepared it), then the HOD approves", async () => {
      await saveFeasibility(db, formId, FEAS, exec);
      await expect(checkFeasibility(db, formId, exec)).rejects.toThrow(/someone else checks/);
      await expect(approveFeasibility(db, formId, hod)).rejects.toThrow(/has to be checked first/);
      await checkFeasibility(db, formId, asst);
      await approveFeasibility(db, formId, hod);
      const [f] = await db.select().from(s.labFeasibility).where(eq(s.labFeasibility.id, formId));
      expect(f).toMatchObject({ status: "APPROVED" });
      expect([f.checkedByName, f.approvedByName]).toEqual(["Anita Asst-Lab", "Hari HOD-Lab"]);
    });

    it("an approved form can only be changed with a reason, and then it is Amendment A1 and has to be checked again", async () => {
      await expect(saveFeasibility(db, formId, { ...FEAS, technicalRequirement: "Salt spray, 120 hours" }, exec)).rejects.toThrow(NEEDS_REASON);
      const r = await saveFeasibility(db, formId, { ...FEAS, technicalRequirement: "Salt spray, 120 hours" }, exec, "The customer asked for 120 hours.");
      expect(r.amendment).toBe(1);
      const [f] = await db.select().from(s.labFeasibility).where(eq(s.labFeasibility.id, formId));
      expect(f).toMatchObject({ status: "DRAFT", amendNo: 1, technicalRequirement: "Salt spray, 120 hours" });
      expect(f.checkedBy).toBeNull();
      expect(f.approvedBy).toBeNull();
      const changes = await db.select().from(s.labChanges).where(eq(s.labChanges.entityId, formId));
      expect(changes).toMatchObject([{ kind: "AMENDMENT", no: 1, reason: "The customer asked for 120 hours." }]);
      const log = await history("lab_feasibility", formId);
      expect(log.map((x) => x.action)).toEqual(expect.arrayContaining(["created", "saved", "checked", "approved", "amended"]));
      expect(log.find((x) => x.action === "amended")!.summary).toMatch(/The customer asked for 120 hours/);
    });

    it("a checked form changed with a reason goes back to a draft (no amendment), and the checker can send a form back with a reason", async () => {
      await saveFeasibility(db, formId, FEAS, exec);
      await checkFeasibility(db, formId, asst);
      await expect(saveFeasibility(db, formId, { ...FEAS, contactPerson: "Asha D." }, exec)).rejects.toThrow(NEEDS_REASON);
      const r = await saveFeasibility(db, formId, { ...FEAS, contactPerson: "Asha D." }, exec, "Corrected the contact's name.");
      expect(r.amendment).toBeNull();
      expect((await db.select().from(s.labFeasibility).where(eq(s.labFeasibility.id, formId)))[0]).toMatchObject({ status: "DRAFT", amendNo: 1 });
      await checkFeasibility(db, formId, asst);
      await expect(sendBackFeasibility(db, formId, asst, "")).rejects.toThrow(NEEDS_REASON);
      await sendBackFeasibility(db, formId, asst, "The scope is not clear.");
      expect((await db.select().from(s.labFeasibility).where(eq(s.labFeasibility.id, formId)))[0].status).toBe("DRAFT");
    });

    it("the overall decision is needed before the form is checked, and before approval", async () => {
      await saveFeasibility(db, formId, { ...FEAS, decision: "" }, exec);
      await expect(checkFeasibility(db, formId, asst)).rejects.toThrow(/choose the feasibility decision first .* and save the form/);
      expect((await db.select().from(s.labFeasibility).where(eq(s.labFeasibility.id, formId)))[0]).toMatchObject({ status: "DRAFT", checkedBy: null });
      for (const decision of ["Feasible", "Not feasible", WITH_VENDOR]) {
        const reason = decision === "Feasible" ? {} : { reason: "Other", reasonNote: "Demo reason" };
        await saveFeasibility(db, formId, { ...FEAS, decision, ...reason, rows: [{ ...FEAS.rows[0], withVendor: decision === WITH_VENDOR }] }, exec);
        await checkFeasibility(db, formId, asst);
        await sendBackFeasibility(db, formId, asst, "Trying the next decision.");
      }
      // A form checked without a decision before this rule still can't be approved.
      await db.update(s.labFeasibility).set({ status: "CHECKED", decision: "" }).where(eq(s.labFeasibility.id, formId));
      await expect(approveFeasibility(db, formId, hod)).rejects.toThrow(/feasibility decision/);
    });
  });

  describe("the job card, and the data sheet of a test", () => {
    let cardId = "";
    let sheetId = "";

    it("is one per project, opened from the project, a draft with the day's date", async () => {
      const a = await openJobCard(db, main.projectId, exec);
      const b = await openJobCard(db, main.projectId, hod);
      expect(a.created).toBe(true);
      expect(b).toEqual({ id: a.id, created: false });
      cardId = a.id;
      const [c] = await db.select().from(s.labJobCards).where(eq(s.labJobCards.id, cardId));
      expect(c).toMatchObject({ status: "DRAFT", amendNo: 0, reworkNo: 0, cardDate: today });
      const timeline = await db.select().from(s.projectEvents).where(eq(s.projectEvents.projectId, main.projectId));
      expect(timeline.some((e) => e.kind === "JOB_CARD")).toBe(true);
    });

    it("only the rows of the form are saved, a typed date only on the row that takes one, and text has length limits", async () => {
      await expect(saveJobCard(db, cardId, { ...cardInput("Salt spray"), rows: [{ rowKey: "made_up", yes: true, remark: "", manualDate: null }] }, exec)).rejects.toThrow(/row of the job card could not be found/);
      await expect(saveJobCard(db, cardId, { ...cardInput("Salt spray"), rows: [{ rowKey: "testing_requirement_date", yes: true, remark: "x".repeat(501), manualDate: null }] }, exec)).rejects.toThrow(/under 500 characters/);
      await expect(saveJobCard(db, cardId, { ...cardInput("Salt spray"), files: [{ fileId: "00000000-0000-4000-8000-000000000001", label: "Drawing" }] }, exec)).rejects.toThrow(/could not be found/);
      await saveJobCard(db, cardId, { ...cardInput("Salt spray"), rows: [{ rowKey: "testing_requirement_date", yes: true, remark: "Asked by phone", manualDate: today }, { rowKey: "testing_end_date", yes: null, remark: "", manualDate: "2026-01-01" }] }, exec);
      const rows = await db.select().from(s.labJobCardRows).where(eq(s.labJobCardRows.cardId, cardId));
      expect(rows.find((r) => r.rowKey === "testing_requirement_date")).toMatchObject({ manualDate: today, yes: true });
      expect(rows.find((r) => r.rowKey === "testing_end_date")!.manualDate).toBeNull(); // linked to End test, never typed
    });

    it("the testing start and end dates come from Start test and End test on the plan, and Lab work never marks a step of Module 5 done", async () => {
      const [proj] = await db.select().from(s.projects).where(eq(s.projects.id, main.projectId));
      const stepsOf = async () => (await orderedStepsOf(db, proj)).map((x) => `${x.key}:${x.status}`);
      const before = await stepsOf();
      const target = { projectId: main.projectId, deptCode: "ENV" };
      const { planId } = await changePlanDirect(db, target, { op: "ADD", facilityId: okMachine, activity: "Salt spray, 96 hours", planDate: addDays(today, 3), startsAt: "09:00", endsAt: "17:00" }, hod, "Planning the test");
      await expect(endTest(db, { planId }, exec)).rejects.toThrow(/has not started yet/);
      expect((await linkedDatesOf(db, proj)).testEnd).toBeNull();
      await startTest(db, { planId }, exec);
      await endTest(db, { planId }, exec);
      await expect(endTest(db, { planId }, exec)).rejects.toThrow(/already ended/);
      const links = await linkedDatesOf(db, proj);
      expect([links.testStart, links.testEnd]).toEqual([today, today]);
      expect(await stepsOf()).toEqual(before); // a hint on the project page, never a tick: the people mark steps 20 and 25 themselves
    });

    it("the customer PO date is the day the enquiry reached Receipt of PO; without that, the day the confirmation was recorded", async () => {
      const made = await confirmedProject("Customer PO date check");
      const po = await stageByKey("receipt_of_po");
      const poDate = async () => (await linkedDatesOf(db, made.project)).po;
      // The enquiry reached Receipt of PO five days before the confirmation was recorded.
      await db.update(s.leadEvents).set({ createdAt: new Date(Date.now() - 5 * 86_400_000) }).where(and(eq(s.leadEvents.leadId, made.lead.id), sql`${s.leadEvents.data}->>'to' = ${po.name}`));
      expect(await poDate()).toBe(addDays(today, -5));
      // No stage move on record, and the enquiry is in another stage: the confirmation date.
      await db.delete(s.leadEvents).where(and(eq(s.leadEvents.leadId, made.lead.id), inArray(s.leadEvents.type, ["STAGE", "REOPENED"])));
      await db.update(s.leads).set({ stageId: (await stageByKey("po_acceptance")).id }).where(eq(s.leads.id, made.lead.id));
      expect(await poDate()).toBe(todayInIndia(made.project.confirmedAt!));
      // No stage move on record, but the enquiry sits in Receipt of PO since a day: that day.
      await db.update(s.leads).set({ stageId: po.id, stageChangedAt: new Date(Date.now() - 10 * 86_400_000) }).where(eq(s.leads.id, made.lead.id));
      expect(await poDate()).toBe(addDays(today, -10));
    });

    it("Draft -> Checked -> Approved, never checked by the person who prepared it; the head of the department alone reopens it for rework, with a reason", async () => {
      await expect(checkJobCard(db, cardId, exec)).rejects.toThrow(/someone else checks/);
      await checkJobCard(db, cardId, asst);
      await approveJobCard(db, cardId, hod);
      expect((await db.select().from(s.labJobCards).where(eq(s.labJobCards.id, cardId)))[0].status).toBe("APPROVED");
      await expect(reworkJobCard(db, cardId, asst, "The sample failed", "Inspection failed")).rejects.toThrow(/Only the head of the department/);
      await expect(reworkJobCard(db, cardId, hod, "", "Inspection failed")).rejects.toThrow(/remarks/);
      await expect(reworkJobCard(db, cardId, hod, "The sample failed", "")).rejects.toThrow(NEEDS_REASON);
      const r = await reworkJobCard(db, cardId, hod, "Coating peeled after 24 hours.", "Failed the inspection.");
      expect(r.reworkNo).toBe(1);
      const [c] = await db.select().from(s.labJobCards).where(eq(s.labJobCards.id, cardId));
      expect(c).toMatchObject({ status: "DRAFT", reworkNo: 1, reworkRemarks: "Coating peeled after 24 hours." });
      expect(await db.select().from(s.labChanges).where(and(eq(s.labChanges.entityId, cardId), eq(s.labChanges.kind, "REWORK")))).toHaveLength(1);
      await expect(reworkJobCard(db, cardId, hod, "again", "again")).rejects.toThrow(/approved job card/);
    });

    it("an approved card changed later is an amendment (A1), and a card sent back needs a reason", async () => {
      await saveJobCard(db, cardId, cardInput("Salt spray"), exec);
      await checkJobCard(db, cardId, asst);
      await approveJobCard(db, cardId, hod);
      await expect(saveJobCard(db, cardId, cardInput("Salt spray, 120 h"), exec)).rejects.toThrow(NEEDS_REASON);
      const r = await saveJobCard(db, cardId, cardInput("Salt spray, 120 h"), exec, "The customer extended the test.");
      expect(r.amendment).toBe(1);
      await checkJobCard(db, cardId, asst);
      await expect(sendBackJobCard(db, cardId, asst, "  ")).rejects.toThrow(NEEDS_REASON);
    });

    it("a data sheet starts from its template and the job's details; a reading outside its range is saved (marked on the screen, never blocked)", async () => {
      const [tpl] = await db.select().from(s.labTemplates).where(eq(s.labTemplates.code, "salt_spray"));
      const sheet = await createSheet(db, cardId, tpl.id, "Salt spray", exec);
      sheetId = sheet.id;
      await expect(createSheet(db, cardId, tpl.id, "Salt spray", exec)).rejects.toThrow(/already has a data sheet/);
      const [row] = await db.select().from(s.labSheets).where(eq(s.labSheets.id, sheetId));
      expect(row.headerValues).toMatchObject({ date: today, test_name: "Salt spray", customer_name: company.name });
      await saveSheet(
        db,
        sheetId,
        { headerValues: { ...row.headerValues, equipment: JSON.stringify([okMachine]) }, testValues: { salt_solution: "5% NaCl" }, rows: { observations: [{ test_hours: "24", air_pressure: "30", zone_temp: "35" }], part_results: [{ part_no: "P1", after_24: "No rust" }] } },
        exec,
      );
      const rows = await db.select().from(s.labSheetRows).where(eq(s.labSheetRows.sheetId, sheetId));
      expect(rows.find((r) => r.tableKey === "observations")!.values).toMatchObject({ air_pressure: "30" }); // 30 psi is above 12 to 18 and is kept
      expect(rows).toHaveLength(2);
    });

    it("equipment comes from the facility list only, times are real times, and text has a limit", async () => {
      const [row] = await db.select().from(s.labSheets).where(eq(s.labSheets.id, sheetId));
      const input = { headerValues: row.headerValues, testValues: {}, rows: {} };
      await expect(saveSheet(db, sheetId, { ...input, headerValues: { equipment: JSON.stringify(["00000000-0000-4000-8000-0000000000ff"]) } }, exec)).rejects.toThrow(/machine on the equipment list could not be found/);
      await expect(saveSheet(db, sheetId, { ...input, testValues: { cleaning_before: "x".repeat(4001) } }, exec)).rejects.toThrow(/under 4,000 characters/);
      await expect(saveSheet(db, sheetId, { ...input, headerValues: { date: "10-12-2026" } }, exec)).rejects.toThrow(/choose a date/);
      const [general] = await db.select().from(s.labTemplates).where(eq(s.labTemplates.code, "general"));
      const g = await createSheet(db, cardId, general.id, "Thermal shock", exec);
      await expect(saveSheet(db, g.id, { headerValues: {}, testValues: {}, rows: { observations: [{ on: today, start: "9.30", end: "17:00" }] } }, exec)).rejects.toThrow(/time, like 14:30/);
    });

    it("a sheet is checked by someone else and approved; changing an approved sheet needs a reason (Amendment A1)", async () => {
      await saveSheet(db, sheetId, { headerValues: {}, testValues: {}, rows: {} }, exec);
      await expect(checkSheet(db, sheetId, exec)).rejects.toThrow(/someone else checks/);
      await checkSheet(db, sheetId, asst);
      await approveSheet(db, sheetId, hod);
      await expect(saveSheet(db, sheetId, { headerValues: {}, testValues: {}, rows: {} }, exec)).rejects.toThrow(NEEDS_REASON);
      const r = await saveSheet(db, sheetId, { headerValues: {}, testValues: {}, rows: {} }, exec, "A reading was typed wrongly.");
      expect(r.amendment).toBe(1);
      expect((await history("lab_sheet", sheetId)).map((x) => x.action)).toEqual(expect.arrayContaining(["created", "checked", "approved", "amended"]));
    });
  });

  describe("test report numbers", () => {
    it("one report per sample, all with the job's base number and the next letter; a cancelled report's letter and number are never given out again", async () => {
      const made = await confirmedProject("Three samples on one job");
      const card = await openJobCard(db, made.project.id, exec);
      const a = await createReport(db, card.id, exec);
      const b = await createReport(db, card.id, exec);
      const c = await createReport(db, card.id, exec);
      const base = (await db.select().from(s.labJobCards).where(eq(s.labJobCards.id, card.id)))[0].reportBase!;
      expect(base).toMatch(/^TST\/ENV\/\d{4}\/\d{4}$/);
      expect([a.number, b.number, c.number]).toEqual([`${base}A`, `${base}B`, `${base}C`]);
      await cancelReport(db, b.id, exec, "Sample B was not received.");
      const d = await createReport(db, card.id, exec);
      expect(d.number).toBe(`${base}D`);
      expect((await reportRow(b.id)).status).toBe("CANCELLED");
      const all = await db.select().from(s.labReports).where(eq(s.labReports.cardId, card.id));
      expect(new Set(all.map((r) => r.number)).size).toBe(4);
      expect(all.map((r) => r.sampleNo).sort()).toEqual([1, 2, 3, 4]);
    });

    it("the next job gets the next running number (and a cancelled report does not give its number back)", async () => {
      const first = await jobWithReport("Number test 1");
      const second = await jobWithReport("Number test 2");
      const seqOf = (n: string) => Number(n.replace(/[A-Z]+$/, "").split("/").at(-1));
      expect(seqOf(second.number)).toBe(seqOf(first.number) + 1);
      await cancelReport(db, second.reportId, exec, "Started on the wrong job.");
      const third = await jobWithReport("Number test 3");
      expect(seqOf(third.number)).toBe(seqOf(second.number) + 1);
    });

    it("a department counter and the ULR number prefix of the lab are used as chosen", async () => {
      await saveUlrPrefix(db, "ENV", "TC9999-26-");
      const j = await jobWithReport("ULR prefix test");
      expect((await reportRow(j.reportId)).content.ulrNo).toBe("TC9999-26-");
      await saveUlrPrefix(db, "ENV", "");
    });

    it("the very same number cannot be saved twice, even if two people start reports at the same moment", async () => {
      const made = await confirmedProject("Two at once");
      const card = await openJobCard(db, made.project.id, exec);
      const results = await Promise.allSettled([createReport(db, card.id, exec), createReport(db, card.id, exec2)]);
      const numbers = results.flatMap((r) => (r.status === "fulfilled" ? [r.value.number] : []));
      expect(new Set(numbers).size).toBe(numbers.length);
      const rows = await db.select().from(s.labReports).where(eq(s.labReports.cardId, card.id));
      expect(new Set(rows.map((r) => r.number)).size).toBe(rows.length);
    });
  });

  describe("the test report: Draft, Reviewed, Authorised, Issued (approval row 9)", () => {
    it("is refused for review until the report date, customer, test name and conclusion are filled in, saying which", async () => {
      const j = await jobWithReport("Review needs the basics");
      // The customer and the test name come from the job and the date starts as today (Issue #116); the conclusion is for the person to write.
      await expect(sendReportForReview(db, j.reportId, exec)).rejects.toThrow(/Please fill in the test conclusion before sending the report for review/);
      await saveReport(db, j.reportId, { ...(await reportRow(j.reportId)).content, reportDate: null }, exec);
      await expect(sendReportForReview(db, j.reportId, exec)).rejects.toThrow(/Please fill in the report date and the test conclusion before sending the report for review/);
      expect((await reportRow(j.reportId)).status).toBe("DRAFT");
      await saveReport(db, j.reportId, contentOf(), exec);
      await expect(sendReportForReview(db, j.reportId, exec)).resolves.toHaveProperty("requestId");
    });

    it("every text has a limit and a photo has to be an uploaded picture", async () => {
      const j = await jobWithReport("Report limits");
      await expect(saveReport(db, j.reportId, contentOf({ conclusion: "x".repeat(4001) }), exec)).rejects.toThrow(/under 4,000 characters/);
      const [pdf] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/doc.pdf", fileName: "doc.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      await expect(saveReport(db, j.reportId, contentOf({ annex1: { setupPhotos: [{ fileId: pdf.id, caption: "" }] } }), exec)).rejects.toThrow(/Photos must be pictures/);
      await expect(saveReport(db, j.reportId, contentOf({ annex1: { setupPhotos: [{ fileId: "00000000-0000-4000-8000-0000000000aa", caption: "" }] } }), exec)).rejects.toThrow(/photo could not be found/);
    });

    it("Reviewed By is one of the report's own department (an Assistant Manager or the head), never the tester, and the approvers do not change it (#106)", async () => {
      const j = await jobWithReport("Reviewer pick");
      await saveReport(db, j.reportId, contentOf(), exec);
      // Not a person at all, a colleague of the same department with no review right, the person who tested it, and another department's reviewer: all refused.
      await expect(sendReportForReview(db, j.reportId, exec, "00000000-0000-4000-8000-0000000000ee")).rejects.toThrow(/Assistant Manager or the head of this report's department/);
      await expect(sendReportForReview(db, j.reportId, exec, exec2)).rejects.toThrow(/Assistant Manager or the head of this report's department/);
      await expect(sendReportForReview(db, j.reportId, exec, exec)).rejects.toThrow(/not the person who tested it/);
      await expect(sendReportForReview(db, j.reportId, exec, otherAsst)).rejects.toThrow(/Assistant Manager or the head of this report's department/);
      expect((await reportRow(j.reportId)).status).toBe("DRAFT");
      // The head may review; with nobody named, the department's only Assistant Manager is the pick.
      const { requestId } = await sendReportForReview(db, j.reportId, exec, asst);
      expect(await reportRow(j.reportId)).toMatchObject({ status: "IN_REVIEW", reviewedBy: asst, reviewedByName: "Anita Asst-Lab", reviewedAt: null, testedBy: exec });
      // The page's "Next step" line names who reviews it, then who authorises it.
      expect((await nextOfReport(db, j.reportId))?.text).toMatch(/first approval \(.*Anita Asst-Lab/);
      await decideFlow(db, requestId, asst, "APPROVE", "Readings match the sheet.");
      expect((await nextOfReport(db, j.reportId))?.text).toMatch(/final approval \(Hari HOD-Lab\)/);
      await decideFlow(db, requestId, hod, "APPROVE", "Authorised for release.");
      expect(await reportRow(j.reportId)).toMatchObject({ status: "AUTHORISED", reviewedBy: asst, reviewedByName: "Anita Asst-Lab", authorisedByName: "Hari HOD-Lab" });
      expect((await reportRow(j.reportId)).reviewedAt).not.toBeNull();
    });

    it("naming, changing or removing a department's alternate authorised signatory asks for no reason; History keeps from whom to whom", async () => {
      const all = async () => (await history("settings", "lab")).map((h) => h.summary).filter((x) => /alternate authorised signatory/.test(x));
      const n = (await all()).length;
      await saveAlternateSignatory(db, "ENV", extraAsst);
      await saveAlternateSignatory(db, "ENV", extraAsst); // nothing changed: no line
      await saveAlternateSignatory(db, "ENV", asst);
      await saveAlternateSignatory(db, "ENV", null);
      const lines = await all();
      expect(lines).toHaveLength(n + 3);
      expect(lines.some((x) => /\(was nobody\)/.test(x))).toBe(true);
      expect(lines.some((x) => /^Made Anita Asst-Lab .*\(was (?!nobody|Anita)[^)]+\)/.test(x))).toBe(true);
      expect(lines.some((x) => /no alternate authorised signatory now \(was Anita Asst-Lab\)/.test(x))).toBe(true);
    });

    it("the reviewer list of a report holds only its department's Assistant Managers and head, without the sender, and no default when it is not obvious (#106)", async () => {
      const j = await jobWithReport("Reviewer list");
      await saveReport(db, j.reportId, contentOf(), exec);
      const names = async (sender: string, tester: string | null) => (await reviewersOf(db, "ENV", [sender, tester])).map((p) => `${p.name}:${p.kind}`);
      expect(await names(exec, exec)).toEqual(["Anita Asst-Lab:ASSISTANT", "Hari HOD-Lab:HEAD"]);
      expect(await names(asst, exec)).toEqual(["Hari HOD-Lab:HEAD"]); // the sender is the tester, so is left out
      expect(await reviewersOf(db, "PPF", [exec])).toEqual([expect.objectContaining({ id: otherAsst, kind: "ASSISTANT" })]);
      expect(await reviewersOf(db, null, [])).toEqual([]);
      // Two Assistant Managers: nobody is picked beforehand, so a person has to choose; sending without a choice is refused.
      await saveDeptPeople(db, "ENV", { head: hod, assistants: [asst, extraAsst] });
      try {
        await expect(sendReportForReview(db, j.reportId, exec)).rejects.toThrow(/choose who reviewed the report/);
        expect(defaultReviewer(await reviewersOf(db, "ENV", [exec]))).toBeNull();
      } finally {
        await saveDeptPeople(db, "ENV", { head: hod, assistants: [asst] });
      }
      expect(defaultReviewer(await reviewersOf(db, "ENV", [exec]))).toBe(asst);
    });

    it("runs through the Assistant Manager and the HOD, is Authorised, then Issued only by choice, with every step in History", async () => {
      const j = await jobWithReport("Full run");
      await saveReport(db, j.reportId, contentOf(), exec);
      const { requestId } = await sendReportForReview(db, j.reportId, exec);
      expect((await reportRow(j.reportId)).status).toBe("IN_REVIEW");
      await expect(saveReport(db, j.reportId, contentOf({ conclusion: "Changed while in review." }), exec)).rejects.toThrow(/not a draft any more/);
      await expect(decideFlow(db, requestId, exec2, "APPROVE", "I am not an approver.")).rejects.toThrow();
      await decideFlow(db, requestId, asst, "APPROVE", "Readings match the sheet.");
      expect((await db.select().from(s.flowRequests).where(eq(s.flowRequests.id, requestId)))[0]).toMatchObject({ status: "WAITING", stage: "FINAL" });
      await decideFlow(db, requestId, hod, "APPROVE", "Authorised for release.");
      const r = await reportRow(j.reportId);
      expect(r).toMatchObject({ status: "AUTHORISED", authorisedByName: "Hari HOD-Lab", reviewedByName: "Anita Asst-Lab" });
      // "Reviewed By" is the department's only Assistant Manager unless another person was picked when the report was sent (never the tester);
      // "Reviewed at" is when the Assistant Manager approved, not the time the HOD authorised it.
      const [firstStep] = await db.select().from(s.flowSteps).where(and(eq(s.flowSteps.requestId, requestId), eq(s.flowSteps.stage, "FIRST"), eq(s.flowSteps.action, "APPROVE")));
      expect(r.reviewedAt?.getTime()).toBe(firstStep.at.getTime());
      await expect(issueReport(db, j.reportId, hod)).resolves.toMatchObject({ number: j.number });
      const issued = await reportRow(j.reportId);
      expect(issued.status).toBe("ISSUED");
      expect(issued.issuedAt).not.toBeNull();
      await expect(issueReport(db, j.reportId, hod)).rejects.toThrow(/already issued/);
      const versions = await db.select().from(s.labReportVersions).where(eq(s.labReportVersions.reportId, j.reportId));
      expect(versions).toMatchObject([{ amendNo: 0, reason: "As authorised." }]);
      const log = (await history("lab_report", j.reportId)).map((x) => x.action);
      expect(log).toEqual(expect.arrayContaining(["created", "sent for review", "authorised", "issued"]));
    });

    it("a rejected review sends the report back to a draft with the reason, and it can be sent again", async () => {
      const j = await jobWithReport("Rejected once");
      await saveReport(db, j.reportId, contentOf(), exec);
      const { requestId } = await sendReportForReview(db, j.reportId, exec);
      await decideFlow(db, requestId, asst, "REJECT", "The conclusion does not match the readings.");
      expect(await reportRow(j.reportId)).toMatchObject({ status: "DRAFT", reviewRequestId: null });
      expect((await history("lab_report", j.reportId)).some((x) => x.action === "review rejected" && /does not match the readings/.test(x.summary))).toBe(true);
      await sendReportForReview(db, j.reportId, exec);
      expect((await reportRow(j.reportId)).status).toBe("IN_REVIEW");
    });

    it("only a draft is cancelled, and a report that is authorised or issued can never be edited in place", async () => {
      const j = await jobWithReport("Cannot edit in place");
      await saveReport(db, j.reportId, contentOf(), exec);
      await authorise(j.reportId);
      await expect(saveReport(db, j.reportId, contentOf({ conclusion: "Sneaky change" }), exec)).rejects.toThrow(/not a draft any more.*asking for an amendment/);
      expect((await reportRow(j.reportId)).content.conclusion).toBe("The samples passed the 96 hour test.");
      await expect(cancelReport(db, j.reportId, exec, "Not wanted any more.")).rejects.toThrow(/Only a draft/);
      await expect(issueReport(db, "00000000-0000-4000-8000-000000000000", hod)).rejects.toThrow(/could not be found/);
    });

    it("an issued report refuses every way of changing it in place; only an approved request opens it (Pratham's list, item 2)", async () => {
      const j = await jobWithReport("Issued is locked");
      await saveReport(db, j.reportId, contentOf(), exec);
      await authorise(j.reportId);
      await issueReport(db, j.reportId, hod);
      const frozen = await reportRow(j.reportId);
      expect(frozen.status).toBe("ISSUED");
      const changed = contentOf({ conclusion: "Changed after it was issued" });
      await expect(saveReport(db, j.reportId, changed, exec)).rejects.toThrow(/not a draft any more/);
      await expect(saveReport(db, j.reportId, changed, hod)).rejects.toThrow(/not a draft any more/);
      await expect(saveAmendment(db, j.reportId, changed, exec)).rejects.toThrow();
      await expect(saveAmendment(db, j.reportId, changed, hod)).rejects.toThrow();
      await expect(chooseReportLayout(db, j.reportId, "SAMPLE_WISE", changed, exec)).rejects.toThrow(/draft/i);
      await expect(sendReportForReview(db, j.reportId, exec)).rejects.toThrow();
      await expect(cancelReport(db, j.reportId, hod, "Not wanted any more.")).rejects.toThrow(/Only a draft/);
      await expect(recordCalibrationReason(db, j.reportId, hod, "A reason given after the report was issued.")).rejects.toThrow();
      await expect(issueReport(db, j.reportId, hod)).rejects.toThrow(/already issued/);
      // Nothing moved: status, content, number, versions.
      const after = await reportRow(j.reportId);
      expect(after.status).toBe("ISSUED");
      expect(after.content).toEqual(frozen.content);
      expect(after.number).toBe(frozen.number);
      expect(after.amendNo).toBe(frozen.amendNo);
      // The only door is a request, and asking does not change the report either.
      await askReportEdit(db, j.reportId, exec, "The conclusion has a wrong figure.");
      const asked = await reportRow(j.reportId);
      expect(asked.status).toBe("ISSUED");
      expect(asked.content).toEqual(frozen.content);
    });
  });

  describe("equipment calibration on a report", () => {
    const withMachines = (...ids: string[]) => contentOf({ annex1: { date: today, testName: "Salt spray", equipment: ids.map((facilityId) => ({ facilityId, name: "", machineCode: "", calibrationDueOn: null, details: "" })), spec: [], setupPhotos: [], observation: "" } });

    it("a machine with a valid calibration date lets the report go through; its name, machine ID and date are read from the facility list", async () => {
      const j = await jobWithReport("Calibration fine");
      await saveReport(db, j.reportId, withMachines(okMachine), exec);
      await authorise(j.reportId);
      const r = await reportRow(j.reportId);
      expect(r.status).toBe("AUTHORISED");
      expect(r.content.annex1.equipment[0]).toMatchObject({ name: "Salt spray chamber", machineCode: "SSC-01", calibrationDueOn: addDays(today, 60) });
    });

    it("a machine with no date, or one that expired before the test, stops the final approval until the authoriser records the reason", async () => {
      const j = await jobWithReport("Calibration missing");
      await saveReport(db, j.reportId, withMachines(okMachine, noDateMachine, expiredMachine), exec);
      const { requestId } = await sendReportForReview(db, j.reportId, exec);
      await decideFlow(db, requestId, asst, "APPROVE", "Checked.");
      await expect(decideFlow(db, requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not authorised yet: .*Humidity chamber \(HC-02\) has no calibration due date.*Thermal shock chamber \(TS-03\) was due for calibration/);
      expect((await reportRow(j.reportId)).status).toBe("IN_REVIEW");
      // Only the person who authorises records it, and it needs a real reason.
      await expect(recordCalibrationReason(db, j.reportId, asst, "I think it is fine.")).rejects.toThrow(/Only the person who authorises/);
      await expect(recordCalibrationReason(db, j.reportId, hod, " ")).rejects.toThrow(NEEDS_REASON);
      await recordCalibrationReason(db, j.reportId, hod, "Both chambers were verified by the lab manager on the test date.");
      await decideFlow(db, requestId, hod, "APPROVE", "Authorised with the recorded reason.");
      const r = await reportRow(j.reportId);
      expect(r).toMatchObject({ status: "AUTHORISED", calibrationNote: "Both chambers were verified by the lab manager on the test date.", calibrationNoteBy: "Hari HOD-Lab" });
      expect((await history("lab_report", j.reportId)).some((x) => x.action === "calibration reason" && /verified by the lab manager/.test(x.summary))).toBe(true);
    });

    /** An authorised (not issued) report whose change is approved by the HOD and then the AGM: it is open for one amendment. */
    async function openForAmendment(title: string, first: ReturnType<typeof withMachines>) {
      const j = await jobWithReport(title);
      await saveReport(db, j.reportId, first, exec);
      await authorise(j.reportId);
      const { requestId } = await askReportEdit(db, j.reportId, exec, "A machine on the set-up changed.");
      await decideFlow(db, requestId, hod, "APPROVE", "Approved by the HOD.");
      await decideFlow(db, requestId, agm, "APPROVE", "Approved.");
      expect((await reportRow(j.reportId)).status).toBe("AMENDING");
      return j;
    }

    it("an amendment is checked for calibration again when it is authorised (Issue #97): a machine out of date needs a reason recorded for that amendment by its authoriser", async () => {
      const worse = withMachines(okMachine, expiredMachine);
      const j = await openForAmendment("Calibration on an amendment", withMachines(okMachine));
      // The amendment is saved as work in progress; it is checked when it is authorised, like a new report.
      expect((await saveAmendment(db, j.reportId, worse, exec)).amendNo).toBe(1);
      expect(await reportRow(j.reportId)).toMatchObject({ status: "AMENDING", amendNo: 0 });
      const { requestId } = await sendReportForReview(db, j.reportId, exec);
      await decideFlow(db, requestId, asst, "APPROVE", "Readings checked.");
      await expect(decideFlow(db, requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not authorised yet: .*Thermal shock chamber \(TS-03\) was due for calibration/);
      await expect(recordCalibrationReason(db, j.reportId, exec, "The chamber was checked by hand.")).rejects.toThrow(/Only the person who authorises/);
      await expect(recordCalibrationReason(db, j.reportId, hod, " ")).rejects.toThrow(NEEDS_REASON);
      await recordCalibrationReason(db, j.reportId, hod, "The chamber's own recorder was verified against a reference on the test day.");
      await decideFlow(db, requestId, hod, "APPROVE", "Authorised with the recorded reason.");
      expect(await reportRow(j.reportId)).toMatchObject({ status: "AUTHORISED", amendNo: 1, calibrationNoteBy: "Hari HOD-Lab", calibrationNoteFor: 1, editRequestId: null });
      expect((await history("lab_report", j.reportId)).some((x) => x.action === "calibration reason" && /amendment 1/.test(x.summary))).toBe(true);
      // The next amendment needs a reason of its own; the first one's does not count. With every machine in date, none is needed and the printed note goes.
      const next = await askReportEdit(db, j.reportId, exec, "Another change.");
      await decideFlow(db, next.requestId, hod, "APPROVE", "Approved by the HOD.");
      await decideFlow(db, next.requestId, agm, "APPROVE", "Approved.");
      await saveAmendment(db, j.reportId, worse, exec);
      const again = await sendReportForReview(db, j.reportId, exec);
      await decideFlow(db, again.requestId, asst, "APPROVE", "Readings checked.");
      await expect(decideFlow(db, again.requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not authorised yet/);
      await decideFlow(db, again.requestId, hod, "REJECT", "Use the other chamber.");
      expect((await reportRow(j.reportId)).status).toBe("AMENDING"); // a rejected amendment goes back to be put right, not to a draft
      await saveAmendment(db, j.reportId, withMachines(okMachine), exec);
      await authorise(j.reportId);
      expect(await reportRow(j.reportId)).toMatchObject({ status: "AUTHORISED", amendNo: 2, calibrationNote: null, calibrationNoteBy: null, calibrationNoteFor: null });
    });

    it("with the Settings switch off, a report with a machine out of date cannot be authorised or amended at all, and no reason is taken", async () => {
      // Lab work's own switch rules only while Maintenance (Module 9) is off; with it on, Maintenance's policy decides instead
      // (tests/maintenance-lab.db.test.ts), so this test switches Maintenance off for its duration.
      await db.update(s.settings).set({ disabledModules: ["maintenance"] }).where(eq(s.settings.id, 1));
      await saveCalibrationRule(db, false);
      try {
        const j = await jobWithReport("Calibration switch off");
        await saveReport(db, j.reportId, withMachines(noDateMachine), exec);
        const { requestId } = await sendReportForReview(db, j.reportId, exec);
        await decideFlow(db, requestId, asst, "APPROVE", "Checked.");
        await expect(decideFlow(db, requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not authorised: .*Humidity chamber \(HC-02\) has no calibration due date.*switched off in Settings > Lab work/);
        await expect(recordCalibrationReason(db, j.reportId, hod, "Verified by hand on the day.")).rejects.toThrow(/switched off in Settings > Lab work/);
        expect((await reportRow(j.reportId)).status).toBe("IN_REVIEW");
        // A report whose machines are all in date is not touched by the switch, and its amendment is checked the same way.
        const k = await openForAmendment("Calibration switch off, amendment", withMachines(okMachine));
        await saveAmendment(db, k.reportId, withMachines(okMachine, expiredMachine), exec);
        const amend = await sendReportForReview(db, k.reportId, exec);
        await decideFlow(db, amend.requestId, asst, "APPROVE", "Checked.");
        await expect(decideFlow(db, amend.requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not authorised: .*switched off in Settings > Lab work/);
        await expect(recordCalibrationReason(db, k.reportId, hod, "The chamber was checked by hand on the day.")).rejects.toThrow(/switched off in Settings > Lab work/);
        await decideFlow(db, amend.requestId, hod, "REJECT", "Use a machine in date.");
        await saveAmendment(db, k.reportId, withMachines(okMachine), exec);
        await authorise(k.reportId);
        expect((await reportRow(k.reportId)).amendNo).toBe(1);
      } finally {
        await saveCalibrationRule(db, true);
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      expect((await db.select().from(s.labSettings))[0].allowExpiredCalibration).toBe(true);
    });

    it("no reason is taken when every machine is fine, and a rejected review clears a reason recorded before", async () => {
      const j = await jobWithReport("Calibration reason not needed");
      await saveReport(db, j.reportId, withMachines(okMachine), exec);
      const { requestId } = await sendReportForReview(db, j.reportId, exec);
      await expect(recordCalibrationReason(db, j.reportId, hod, "Not needed really.")).rejects.toThrow(/no reason is needed/);
      await decideFlow(db, requestId, asst, "REJECT", "Please re-check the set-up photo.");
      expect((await reportRow(j.reportId)).calibrationNote).toBeNull();
    });
  });

  describe("changing a report after it is authorised (approval row 8): Execution team asks, the HOD and the AGM approve, every version is kept", () => {
    it("needs a reason to ask; the amendment is allowed only once approved, is reviewed and authorised again, and the HOD issues it; the old version stays valid until then; the number does not change (Issue #97)", async () => {
      const j = await jobWithReport("Amend me");
      await saveReport(db, j.reportId, contentOf(), exec);
      await authorise(j.reportId);
      await issueReport(db, j.reportId, hod);
      const mail = { toEmail: "customer@lab-test.example", subject: `Test report ${j.number}`, body: "Please find the report attached." };
      const early = await queueReportEmail(db, j.reportId, support, mail); // waits in the outbox with the first version
      await expect(askReportEdit(db, j.reportId, exec, "")).rejects.toThrow(NEEDS_REASON);
      const { requestId } = await askReportEdit(db, j.reportId, exec, "The customer's address was written wrongly.");
      await expect(saveAmendment(db, j.reportId, contentOf({ customerAddress: "Plot 10" }), exec)).rejects.toThrow(/not open for an amendment/);
      await decideFlow(db, requestId, hod, "APPROVE", "Yes, the address is wrong.");
      expect((await reportRow(j.reportId)).status).toBe("ISSUED"); // still not open: the AGM has not said yes
      await decideFlow(db, requestId, agm, "APPROVE", "Approved.");
      expect((await reportRow(j.reportId)).status).toBe("AMENDING");
      expect((await saveAmendment(db, j.reportId, contentOf({ customerAddress: "Plot 10, Demo Estate, Pune" }), exec)).amendNo).toBe(1);
      // Saving is not issuing: the amendment is not valid yet, and the customer's version stays the valid one.
      expect(await reportRow(j.reportId)).toMatchObject({ status: "AMENDING", amendNo: 0, issuedAmendNo: 0, number: j.number });
      await expect(issueReport(db, j.reportId, hod)).rejects.toThrow(/Only an authorised report/);
      // Meanwhile the issued version can still be sent: the email goes with it.
      const during = await queueReportEmail(db, j.reportId, support, mail);
      expect((await db.select().from(s.labOutbox).where(eq(s.labOutbox.id, during.id)))[0]).toMatchObject({ amendNo: 0, status: "WAITING" });
      await authorise(j.reportId); // review and authorisation again, like a new report
      const authorised = await reportRow(j.reportId);
      expect(authorised).toMatchObject({ status: "AUTHORISED", amendNo: 1, issuedAmendNo: 0, editRequestId: null });
      // Only the HOD of the report's department issues it; not Level 1, the Assistant Manager or the AGM.
      for (const who of [support, asst, agm, exec]) await expect(issueReport(db, j.reportId, who)).rejects.toThrow(/Only the head of this report's department/);
      expect((await reportRow(j.reportId)).status).toBe("AUTHORISED");
      await expect(issueReport(db, j.reportId, hod)).resolves.toMatchObject({ amendNo: 1 });
      const after = await reportRow(j.reportId);
      expect(after).toMatchObject({ status: "ISSUED", amendNo: 1, issuedAmendNo: 1, number: j.number });
      expect(after.content.customerAddress).toBe("Plot 10, Demo Estate, Pune");
      const versions = await db.select().from(s.labReportVersions).where(eq(s.labReportVersions.reportId, j.reportId)).orderBy(s.labReportVersions.amendNo);
      expect(versions.map((v) => v.amendNo)).toEqual([0, 1]);
      expect(versions[0].content.customerAddress).toBe(""); // the report as first issued is kept as it was
      expect(versions[0].supersededAt).not.toBeNull();
      expect(versions[1]).toMatchObject({ reason: "The customer's address was written wrongly.", supersededAt: null });
      expect(versions[1].issuedAt).not.toBeNull();
      // The emails of the earlier version that were still waiting are not sent any more; a new one goes with the amendment.
      const rows = await db.select().from(s.labOutbox).where(inArray(s.labOutbox.id, [early.id, during.id]));
      expect(rows.map((r) => r.status)).toEqual(["SUPERSEDED", "SUPERSEDED"]);
      const later = await queueReportEmail(db, j.reportId, support, mail);
      expect((await db.select().from(s.labOutbox).where(eq(s.labOutbox.id, later.id)))[0]).toMatchObject({ amendNo: 1, status: "WAITING" });
      await expect(saveAmendment(db, j.reportId, contentOf(), exec)).rejects.toThrow(/not open for an amendment/); // one amendment per approval
      const log = (await history("lab_report", j.reportId)).map((x) => x.action);
      expect(log).toEqual(expect.arrayContaining(["asked to change", "amendment allowed", "amendment saved", "authorised", "issued"]));
      expect((await history("lab_report", j.reportId)).some((x) => x.action === "issued" && /amendment 1 .*replaces report no\. .*superseded/.test(x.summary))).toBe(true);
    });

    it("an amendment of a report that was authorised but never issued is reviewed again, and then issued as usual", async () => {
      const j = await jobWithReport("Amend before issue");
      await saveReport(db, j.reportId, contentOf(), exec);
      await authorise(j.reportId);
      const { requestId } = await askReportEdit(db, j.reportId, exec, "A reading was typed wrongly.");
      await decideFlow(db, requestId, hod, "APPROVE", "Yes, it was typed wrongly.");
      await decideFlow(db, requestId, agm, "APPROVE", "Approved.");
      await saveAmendment(db, j.reportId, contentOf({ conclusion: "The samples passed the corrected test." }), exec);
      await authorise(j.reportId);
      expect(await reportRow(j.reportId)).toMatchObject({ status: "AUTHORISED", amendNo: 1, issuedAmendNo: null });
      await issueReport(db, j.reportId, hod);
      expect(await reportRow(j.reportId)).toMatchObject({ status: "ISSUED", amendNo: 1, issuedAmendNo: 1 });
      const versions = await db.select().from(s.labReportVersions).where(eq(s.labReportVersions.reportId, j.reportId)).orderBy(s.labReportVersions.amendNo);
      expect(versions.map((v) => [v.amendNo, !!v.issuedAt, !!v.supersededAt])).toEqual([[0, false, false], [1, true, false]]); // version 0 never went out
    });

    it("a request that is refused leaves the report as it was, and a draft cannot be asked about", async () => {
      const j = await jobWithReport("Refused amendment");
      await expect(askReportEdit(db, j.reportId, exec, "Too early.")).rejects.toThrow(/Only an authorised or issued report/);
      await saveReport(db, j.reportId, contentOf(), exec);
      await authorise(j.reportId);
      const { requestId } = await askReportEdit(db, j.reportId, exec, "Change the conclusion.");
      await decideFlow(db, requestId, hod, "REJECT", "The conclusion is right.");
      expect((await reportRow(j.reportId)).status).toBe("AUTHORISED");
      expect((await history("lab_report", j.reportId)).some((x) => x.action === "amendment refused")).toBe(true);
    });
  });

  describe("the outbox, sample retention and the reminder", () => {
    it("an email with the report is queued only once the report is issued; nothing is sent (email is not connected)", async () => {
      const j = await jobWithReport("Outbox test");
      await saveReport(db, j.reportId, contentOf(), exec);
      const mail = { toEmail: "customer@lab-test.example", subject: `Test report ${j.number}`, body: "Please find the report attached." };
      await expect(queueReportEmail(db, j.reportId, support, mail)).rejects.toThrow(/Only an issued report/);
      await authorise(j.reportId);
      await issueReport(db, j.reportId, hod);
      await expect(queueReportEmail(db, j.reportId, support, { ...mail, toEmail: "not an email" })).rejects.toThrow(/correct email address/);
      await expect(queueReportEmail(db, j.reportId, support, { ...mail, body: "" })).rejects.toThrow(/write the message/);
      const q = await queueReportEmail(db, j.reportId, support, mail);
      const [row] = await db.select().from(s.labOutbox).where(eq(s.labOutbox.id, q.id));
      expect(row).toMatchObject({ status: "WAITING", toEmail: "customer@lab-test.example", sentAt: null });
    });

    it("a sample is due for disposal one month after the report date, is reminded once, and stops being due when it is recorded as disposed", async () => {
      const j = await jobWithReport("Retention test");
      await saveReport(db, j.reportId, contentOf({ reportDate: addDays(today, -45) }), exec);
      await authorise(j.reportId);
      await issueReport(db, j.reportId, hod);
      const first = await sendDisposalReminders(db);
      expect(first.reminded).toBeGreaterThanOrEqual(1);
      const notes = await db.select().from(hrNotifications).where(and(eq(hrNotifications.kind, "lab"), sql`${hrNotifications.title} like ${`%${j.number}%`}`));
      expect(notes.length).toBeGreaterThanOrEqual(1);
      expect(notes.every((n) => /Sample due for disposal/.test(n.title))).toBe(true);
      expect((await sendDisposalReminders(db)).reminded).toBe(0); // once per report
      await recordDisposal(db, j.reportId, exec, "Returned to the customer.");
      await expect(recordDisposal(db, j.reportId, exec, "again")).rejects.toThrow(/already recorded/);
      expect(await reportRow(j.reportId)).toMatchObject({ disposalNote: "Returned to the customer.", disposedByName: "Esha Exec-Lab" });
    });

    it("a sample whose retention has not come yet is not reminded about, and a draft's sample cannot be disposed of", async () => {
      const j = await jobWithReport("Not yet due");
      await saveReport(db, j.reportId, contentOf({ reportDate: today }), exec);
      await authorise(j.reportId);
      const before = await reportRow(j.reportId);
      await sendDisposalReminders(db);
      expect((await reportRow(j.reportId)).remindedAt).toBeNull();
      expect(before.disposedAt).toBeNull();
      const draft = await jobWithReport("Draft sample");
      await expect(recordDisposal(db, draft.reportId, exec, "No.")).rejects.toThrow(/Only the sample of an authorised or issued report/);
    });
  });

  describe("the module switch and who may do what", () => {
    /** A signed-in person with a default role: everywhere, or only in the departments given. */
    const userAs = (role: string, scope: { allDepartments: boolean; departments: string[] }): CurrentUser => {
      const r = DEFAULT_ROLES.find((x) => x.name === role)!;
      const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], scope);
      return { id: exec, authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, ...scope, roles: [{ id: 1, name: role }], grants };
    };
    const everywhere = { allDepartments: true, departments: [] as string[] };

    it("with Lab work switched off in Settings > Modules, its actions refuse in plain words, and switching it on again works", async () => {
      const { openJobCardAction } = await import("@/lib/actions/lab-jobcard");
      const made = await confirmedProject("Module switch");
      current = userAs("Level 6: Execution Team", everywhere);
      await db.update(s.settings).set({ disabledModules: ["lab"] }).where(eq(s.settings.id, 1));
      try {
        const off = await openJobCardAction(made.project.id);
        expect(off).toMatchObject({ ok: false });
        expect((off as { message: string }).message).toMatch(/switched off/);
        expect(await db.select().from(s.labJobCards).where(eq(s.labJobCards.projectId, made.project.id))).toHaveLength(0);
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      expect(await openJobCardAction(made.project.id)).toMatchObject({ ok: true });
      current = null;
    });

    it("the Execution team works only in its own departments; the Assistant Manager cannot prepare; Management cannot change anything", async () => {
      const { openJobCardAction, approveJobCardAction } = await import("@/lib/actions/lab-jobcard");
      const { createReportAction } = await import("@/lib/actions/lab-report");
      const made = await confirmedProject("Scope test");
      current = userAs("Level 6: Execution Team", { allDepartments: false, departments: ["PPF"] });
      const other = await openJobCardAction(made.project.id);
      expect(other).toMatchObject({ ok: false });
      expect((other as { message: string }).message).toMatch(/own departments/);
      current = userAs("Level 5: Assistant Manager", everywhere);
      expect(await openJobCardAction(made.project.id)).toMatchObject({ ok: false });
      current = userAs("Level 12: AGM", everywhere);
      expect(await openJobCardAction(made.project.id)).toMatchObject({ ok: false });
      expect(await createReportAction("00000000-0000-4000-8000-000000000000")).toMatchObject({ ok: false });
      current = userAs("Level 6: Execution Team", everywhere);
      expect(await approveJobCardAction("00000000-0000-4000-8000-000000000000")).toMatchObject({ ok: false }); // preparing is not approving
      current = null;
    });
  });

  describe("the files a lab form keeps: the rule for a company's NDA and certificate files (Issue #28) is not changed", () => {
    const upload = async (name: string, kind: typeof s.files.$inferInsert["kind"] = "CRM", mime = "image/png") => (await db.insert(s.files).values({ kind, blobPath: `local/${name}`, fileName: name, size: 10, mime }).returning({ id: s.files.id }))[0].id;
    const as = (roleName: string) => {
      const r = DEFAULT_ROLES.find((x) => x.name === roleName)!;
      return { id: "00000000-0000-4000-8000-0000000000ee", teamMemberId: "t", grants: buildGrants([{ scopeOwnDepartments: !!r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] }) };
    };
    const opens = (roleName: string, fileId: string) => mayOpenFile(db, as(roleName), { id: fileId, kind: "CRM" });

    it("a lab form refuses a company's NDA or certificate file, and a file that is not a CRM upload", async () => {
      const nda = await upload("customer-nda.png");
      const cert = await upload("msme-certificate.png");
      const po = await upload("po.png", "PO");
      await db.insert(s.crmNdas).values({ companyId: company.id, kind: "CUSTOMER", status: "ATTACHED", fileId: nda });
      await db.insert(s.crmCertificates).values({ companyId: company.id, kind: "MSME", number: "UDYAM-TEST-0001", fileId: cert });
      const sign = (signatureFileId: string) => saveSignoff(db, { formKey: "job_card", position: 1, label: "Checked by (Test Engineer)", token: "level:5", signatureFileId });
      await expect(sign(nda)).rejects.toThrow(/NDA or certificate/);
      await expect(sign(cert)).rejects.toThrow(/NDA or certificate/);
      await expect(sign(po)).rejects.toThrow(/PNG or JPG/);
      const j = await jobWithReport("Files a lab form refuses");
      const photo = (fileId: string) => contentOf({ annex1: { setupPhotos: [{ fileId, caption: "" }] } });
      await expect(saveReport(db, j.reportId, photo(nda), exec)).rejects.toThrow(/NDA or certificate/);
      await expect(saveReport(db, j.reportId, photo(cert), exec)).rejects.toThrow(/NDA or certificate/);
      await expect(saveReport(db, j.reportId, photo(po), exec)).rejects.toThrow(/photo could not be found/);
      const card = { ...cardInput("Salt spray"), files: [{ fileId: nda, label: "Drawing" }] };
      await expect(saveJobCard(db, j.cardId, card, exec)).rejects.toThrow(/NDA or certificate/);
      await expect(saveJobCard(db, j.cardId, { ...card, files: [{ fileId: po, label: "Drawing" }] }, exec)).rejects.toThrow(/could not be found/);
      await expect(saveFeasibility(db, (await openFeasibility(db, j.lead.id, exec)).id, { ...FEAS, rows: [{ ...FEAS.rows[0], drawingFileId: cert }] }, exec)).rejects.toThrow(/NDA or certificate/);
    });

    it("what a lab form keeps opens for whoever may see Lab work; a company's NDA or certificate stays a company document even if a lab form also holds it", async () => {
      const j = await jobWithReport("Lab file access");
      const kept = await upload("job-drawing.png");
      await saveJobCard(db, j.cardId, { ...cardInput("Salt spray"), files: [{ fileId: kept, label: "Drawing" }] }, exec);
      const stranger = await upload("not-on-any-lab-form.png");
      for (const r of DEFAULT_ROLES) {
        expect(await opens(r.name, kept), `${r.name}: a file a job card keeps`).toBe(r.permissions.includes("lab.view"));
        expect(await opens(r.name, stranger), `${r.name}: a file nothing keeps`).toBe(false);
      }
      expect(DEFAULT_ROLES.filter((r) => !r.permissions.includes("lab.view")).length, "some role must not see Lab work, or this checks nothing").toBeGreaterThan(0);
      // Put a company's NDA and certificate on a job card by hand (the writer refuses it): nobody gains access by it.
      const nda = await upload("held-nda.png");
      const cert = await upload("held-cert.png");
      await db.insert(s.crmNdas).values({ companyId: company.id, kind: "CUSTOMER", status: "ATTACHED", fileId: nda });
      await db.insert(s.crmCertificates).values({ companyId: company.id, kind: "MSME", number: "UDYAM-TEST-0002", fileId: cert });
      const before = new Map<string, boolean>();
      for (const r of DEFAULT_ROLES) for (const f of [nda, cert]) before.set(`${r.name}:${f}`, await opens(r.name, f));
      await db.insert(s.labJobCardFiles).values([{ cardId: j.cardId, fileId: nda, label: "x", sortOrder: 8 }, { cardId: j.cardId, fileId: cert, label: "y", sortOrder: 9 }]);
      for (const r of DEFAULT_ROLES) for (const f of [nda, cert]) expect(await opens(r.name, f), `${r.name}: company document also on a job card`).toBe(before.get(`${r.name}:${f}`));
      expect(await opens("Viewer", nda), "Viewer may see Lab work, but not a company's NDA").toBe(false);
      expect(await opens("Admin", nda)).toBe(true);
    });
  });

  describe("every download and page checks permission before anything else", () => {
    it("the four PDF routes ask routeAllow('lab.view') before they read a record", () => {
      for (const kind of ["feasibility", "job-cards", "sheets", "reports"]) {
        const src = readFileSync(`app/(app)/lab/${kind}/[id]/pdf/route.tsx`, "utf8");
        const gate = src.indexOf('routeAllow("lab.view")');
        expect(gate, kind).toBeGreaterThan(-1);
        expect(src.indexOf("denied"), kind).toBeGreaterThan(gate);
        const firstRead = src.search(/\bget[A-Z][A-Za-z]*(Page|Data)\(/);
        expect(firstRead, kind).toBeGreaterThan(gate);
      }
    });

    it("the report PDF of a report that is not issued carries a 'Not issued' mark (no refusal), and the Lab pages sit behind the Lab area gate", () => {
      const pdf = readFileSync("app/(app)/lab/reports/[id]/pdf/route.tsx", "utf8");
      expect(pdf).not.toMatch(/status: 409/);
      expect(pdf).toMatch(/r\.notIssued/);
      expect(readFileSync("app/(app)/lab/layout.tsx", "utf8")).toMatch(/AreaGate/);
      expect(readFileSync("app/(app)/settings/lab/page.tsx", "utf8")).toMatch(/lab\.settings/);
    });
  });
});
