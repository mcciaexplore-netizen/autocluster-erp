/**
 * The two test report layouts (Issue #52), against a real database. Run it on its OWN test database, because database tests drop and rebuild
 * the one they use and other sessions share the default one:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_lab52 npx vitest run tests/lab-report-formats.db.test.ts
 *
 * - Settings > Lab work > Report layout: texts, logo and seal (a picture), signature labels per layout, each department's email, layout and
 *   cover fields; a Lab header line that is empty falls back to the Quotations one; a department nobody set up prints the consolidated layout;
 * - a new report starts with what the request form, the quotation and the data sheet already say (and nothing is typed in code);
 * - what a report needs before review depends on the department's layout and fields;
 * - the machines of each test of a sample-wise report are checked for calibration on that test's day;
 * - the page the report is shown with: layout, designations under the signatures, page count, and that the PDF has that many pages and
 *   carries the words of its layout.
 */
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { decideFlow } from "@/db/flow-writer";
import { ensureLabDefaults } from "@/db/lab-defaults";
import { openJobCard } from "@/db/lab-jobcard-writer";
import { allDeptReportSettings, deptReportSettings, getReportLayout, saveDeptReport, saveReportLayout, type ReportLayoutInput } from "@/db/lab-report-format";
import { calibrationProblemsOf, chooseReportLayout, createReport, issueReport, readReportSheet, saveReport, sendReportForReview } from "@/db/lab-report-writer";
import { saveFormControl, saveNumbering, saveTest } from "@/db/lab-settings-writer";
import { createSheet, saveSheet } from "@/db/lab-sheet-writer";
import { createLead, moveLead } from "@/db/lead-writer";
import { ensureFoundation, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import { ensureQuoteDefaults } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import "@/lib/activity";
import { setActorResolver } from "@/lib/auth/actor";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { LIMIT } from "@/lib/lab/limits";
import { annexureList } from "@/lib/lab/report";
import { choosableFields, coverFields, formFields } from "@/lib/lab/report-format";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { clearWipeLeftovers, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const today = todayInIndia();
const NUMBERING = { reportPrefix: "", reportPattern: "{prefix}/{dept}/{mm}{yy}/{seq4}", reportScope: "DEPARTMENT", reportReset: "MONTH", sampleRetentionMonths: 3, placeOfIssue: "Demo City" };
const EMPTY_LAYOUT: ReportLayoutInput = { orgName: "", supportLine: "", isoLine: "", phone: "", disclaimer: "", keepingText: "", sampleCondition: "", trfDateLabel: "", logoFileId: null, sealFileId: null, signSampleLeft: "", signSampleRight: "", signConsLeft: "", signConsRight: "" };

let hod = "";
let asst = "";
let exec = "";
let support = "";
let agm = "";
let md = "";
let company: { id: string; name: string };
let okMachine = "";
let expiredMachine = "";
let pngId = "";
let pdfId = "";

const person = async (name: string) => {
  const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
  const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.test`, canSignIn: true }).returning({ id: s.appUsers.id });
  return u.id;
};
const giveLevel = async (userId: string, level: number) => {
  const [r] = await db.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.authorityLevel, level));
  await db.insert(s.userRoles).values({ userId, roleId: r.id });
};
const stageByKey = async (key: string) => (await db.select().from(s.crmStages).where(eq(s.crmStages.key, key)))[0];

async function confirmedProject(title: string) {
  const lead = await createLead(db, { title, companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "90001 00002", email: "asha@lab-formats.example", deptCodes: ["ENV"] });
  const po = await stageByKey("receipt_of_po");
  await moveLead(db, lead.id, po.id, { confirmation: { kind: "PO", note: "Demo PO" } });
  const [p] = await db.select().from(s.projects).where(eq(s.projects.leadId, lead.id));
  return { lead, project: p };
}

/** The request form of an enquiry, as the Quotations module keeps it (only what the report reads). */
const addTrf = (leadId: string, over: Record<string, unknown> = {}) =>
  db.insert(s.trfForms).values({
    leadId,
    deptCode: "ENV",
    status: "SENT",
    data: { items: [{ description: "Demo strip A, 25 mm wide", test: "Salt spray", method: "" }, { description: "Demo strip B, 30 mm wide", test: "Salt spray", method: "" }], preconditioning: "YES", preconditioningParams: "23 °C, 50 % RH, 24 h", ...over } as never,
  });

/** A job card with a filled data sheet (one machine, one observation row), ready for a report. */
async function jobWithSheet(title: string, trf: Record<string, unknown> | null = {}) {
  const made = await confirmedProject(title);
  if (trf) await addTrf(made.lead.id, trf);
  const card = await openJobCard(db, made.project.id, exec);
  const [tpl] = await db.select().from(s.labTemplates).where(eq(s.labTemplates.code, "salt_spray"));
  const sheet = await createSheet(db, card.id, tpl.id, "Salt spray", exec);
  const [row] = await db.select().from(s.labSheets).where(eq(s.labSheets.id, sheet.id));
  await saveSheet(
    db,
    sheet.id,
    { headerValues: { ...row.headerValues, equipment: JSON.stringify([okMachine]), start_date: today }, testValues: { exposure_period: "96 h" }, rows: { observations: [{ test_hours: "24", observation: "No rust", zone_temp: "35" }] } },
    exec,
  );
  return { ...made, cardId: card.id, sheetId: sheet.id };
}

const contentFor = (extra: Record<string, unknown> = {}) => ({ reportDate: today, customerName: "Demo Customer", testName: "Salt spray", testRequested: "Salt spray", conclusion: "The samples passed.", ...extra });
const userAs = (role: string): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  const scope = { allDepartments: true, departments: [] as string[] };
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], scope);
  return { id: exec, authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, ...scope, roles: [{ id: 1, name: role }], grants };
};

let logReader: { userId: string; name: string; teamMemberId: string };
beforeEach(() => setActorResolver(async () => logReader));
afterEach(() => setActorResolver(async () => null));

/** Walks the elements of a PDF document and collects every piece of text it would print (function components are called, as the renderer does). */
function printedText(node: unknown, out: string[] = []): string[] {
  if (node === null || node === undefined || typeof node === "boolean") return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const n of node) printedText(n, out);
    return out;
  }
  const el = node as { type: unknown; props?: Record<string, unknown> };
  if (typeof el.type === "function") return printedText((el.type as (p: unknown) => unknown)(el.props ?? {}), out);
  return printedText(el.props?.children, out);
}

describe.skipIf(skip)("Test report layouts (Issue #52, database)", () => {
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
    await ensureLabDefaults(db);
    await saveNumbering(db, NUMBERING);
    const [lm] = await db.insert(s.teamMembers).values({ name: "Lena Log-Reader" }).returning({ id: s.teamMembers.id });
    const [lu] = await db.insert(s.appUsers).values({ teamMemberId: lm.id, fullName: "Lena Log-Reader", email: "lena.log-reader@example.test", canSignIn: true }).returning({ id: s.appUsers.id });
    logReader = { userId: lu.id, name: "Lena Log-Reader", teamMemberId: lm.id };
    hod = await person("Hari HOD-Fmt");
    asst = await person("Anita Asst-Fmt");
    exec = await person("Esha Exec-Fmt");
    support = await person("Sunil Support-Fmt");
    agm = await person("Asha AGM-Fmt");
    md = await person("Mohan MD-Fmt");
    await giveLevel(hod, 4);
    await giveLevel(asst, 5);
    await giveLevel(exec, 6);
    await giveLevel(support, 1);
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [asst] });
    await saveLeaders(db, { AGM: [agm], MD: [md] });
    for (const u of [hod, asst, exec]) await db.insert(s.userDepartments).values({ userId: u, deptCode: "ENV" });
    company = await createCompany(db, { name: "Demo Formats Works Pvt Ltd", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", gstRegistered: false });
    const [a] = await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Demo salt spray chamber", machineCode: "DSC-01", calibrationDueOn: addDays(today, 60) }).returning({ id: s.quoteFacilities.id });
    const [c] = await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Demo old chamber", machineCode: "DOC-03", calibrationDueOn: addDays(today, -12) }).returning({ id: s.quoteFacilities.id });
    [okMachine, expiredMachine] = [a.id, c.id];
    await saveTest(db, { deptCode: "ENV", name: "Salt spray", standard: "DEMO STD 1234", templateId: null, active: true });
    const [png] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/logo.png", fileName: "logo.png", size: 10, mime: "image/png" }).returning({ id: s.files.id });
    const [pdf] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/doc.pdf", fileName: "doc.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
    [pngId, pdfId] = [png.id, pdf.id];
    await db.update(s.settings).set({ quoteNumberPrefix: "TST", orgName: "Demo Institute", quoteIsoLine: "Demo ISO line", quoteWebsite: "www.demo.example", orgEmail: "info@demo.example", quoteCin: "DEMO-CIN", quoteRegisteredOffice: "1 Demo Road, Pune" }).where(eq(s.settings.id, 1));
  }, 240_000);
  afterAll(() => pool.end());

  describe("Settings > Lab work > Report layout", () => {
    it("nothing is set up: every department prints the consolidated layout, the header comes from the Quotations settings, the sign-off labels are the layout's own; only the two fixed header lines and the document number start filled in", async () => {
      const l = await getReportLayout(db, "ENV");
      expect(l).toMatchObject({ format: "CONSOLIDATED", orgName: "Demo Institute", website: "www.demo.example", email: "info@demo.example", cin: "DEMO-CIN", registeredOffice: "1 Demo Road, Pune" });
      expect(l.fields).toEqual(coverFields("CONSOLIDATED", {}));
      // Pratik's review of Issue #52 (points 5 and 7): the "Supported by" line, the ISO line and the document number are there from the start.
      expect(l.supportLine).toBe("Supported by Govt. of India, Ministry of Commerce & Industry New Delhi, PCMC & MCCIA");
      expect(l.isoLine).toBe("ISO 9001:2015 CERTIFIED"); // the Lab work line wins over the Quotations one ("Demo ISO line") while it is there
      expect((await db.select().from(s.labForms).where(eq(s.labForms.formKey, "report")))[0].formNo).toBe("ACDRI/LAB/F-11");
      for (const f of await db.select().from(s.labForms)) if (f.formKey !== "report") expect(f.formNo, f.formKey).toBeNull();
      expect(l.phoneLines).toBe("");
      expect(l.disclaimer).toBe("");
      expect(l.signLabels).toEqual({ left: "Tested By", right: "Checked & Approved By" });
      expect(l.logoFileId).toBeNull();
      expect(await deptReportSettings(db, null)).toMatchObject({ format: "CONSOLIDATED", email: "", choices: {} });
      expect(await allDeptReportSettings(db)).toEqual({});
    });

    it("the SQL file's one UPDATE fills the report's document number only while it is empty, and never replaces one somebody typed", async () => {
      const update = readFileSync("db/manual/2026-12-lab-report-formats.sql", "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").match(/UPDATE "lab_forms"[^;]*;/)![0];
      const formNo = async () => (await db.select().from(s.labForms).where(eq(s.labForms.formKey, "report")))[0].formNo;
      await db.update(s.labForms).set({ formNo: "TYPED/F-99" }).where(eq(s.labForms.formKey, "report"));
      await db.execute(sql.raw(update));
      expect(await formNo()).toBe("TYPED/F-99");
      await db.update(s.labForms).set({ formNo: "  " }).where(eq(s.labForms.formKey, "report"));
      await db.execute(sql.raw(update));
      expect(await formNo()).toBe("ACDRI/LAB/F-11");
      await db.update(s.labForms).set({ formNo: null }).where(eq(s.labForms.formKey, "report"));
      await db.execute(sql.raw(update));
      expect(await formNo()).toBe("ACDRI/LAB/F-11");
      const others = (await db.select().from(s.labForms)).filter((f) => f.formKey !== "report");
      expect(others.every((f) => f.formNo === null)).toBe(true); // the other forms are not touched
    });

    it("the wording file fills the disclaimer, the sample-keeping paragraph, the sample condition and the request-date label only while each is empty, and never replaces one an admin typed", async () => {
      const file = readFileSync("db/manual/2026-12-lab-report-wording.sql", "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
      const updates = file.match(/UPDATE "lab_settings"[^;]*;/g)!;
      expect(updates).toHaveLength(4);
      const run = async () => {
        for (const u of updates) await db.execute(sql.raw(u));
      };
      const row = async () => (await db.select().from(s.labSettings).where(eq(s.labSettings.id, 1)))[0];
      const reset = async () => db.update(s.labSettings).set({ reportDisclaimer: null, reportKeepingText: null, reportSampleCondition: null, reportTrfDateLabel: null }).where(eq(s.labSettings.id, 1));
      try {
        await reset();
        await run();
        const filled = await row();
        expect(filled.reportDisclaimer).toMatch(/^This test report pertains only to /);
        expect(filled.reportKeepingText).toContain("**one month**");
        expect(filled.reportKeepingText).toContain("**three years**");
        expect(filled.reportSampleCondition).toBe("Properly Packed and Labeled.");
        expect(filled.reportTrfDateLabel).toBe("Testing Request Form Date:");
        // Read back through the layout the report prints from: the paragraphs arrive as they are stored.
        const l = await getReportLayout(db, "ENV");
        expect(l.disclaimer).toBe(filled.reportDisclaimer);
        expect(l.keepingText).toBe(filled.reportKeepingText);
        expect(l.sampleConditionDefault).toBe("Properly Packed and Labeled.");
        expect(l.trfDateLabel).toBe("Testing Request Form Date:");
        // A second run changes nothing (updated_at is not touched either).
        const before = (await row()).updatedAt.getTime();
        await run();
        expect((await row()).updatedAt.getTime()).toBe(before);
        // What an admin typed is kept, one setting at a time; spaces alone count as empty.
        await db.update(s.labSettings).set({ reportDisclaimer: "Typed by an admin.", reportKeepingText: "   ", reportSampleCondition: "Typed condition", reportTrfDateLabel: null }).where(eq(s.labSettings.id, 1));
        await run();
        const kept = await row();
        expect(kept.reportDisclaimer).toBe("Typed by an admin.");
        expect(kept.reportSampleCondition).toBe("Typed condition");
        expect(kept.reportKeepingText).toContain("**one month**");
        expect(kept.reportTrfDateLabel).toBe("Testing Request Form Date:");
      } finally {
        await reset();
      }
    });

    it("a Lab text wins over the Quotations one while it is filled in, and the Quotations one comes back when it is emptied; nothing is left half saved", async () => {
      await saveReportLayout(db, { ...EMPTY_LAYOUT, orgName: "  Demo Lab Institute  ", isoLine: "Lab ISO line", supportLine: "Supported by Demo Ministry", phone: "90001 01111\n90001 02222", disclaimer: "Demo disclaimer.", keepingText: "Samples are kept for {months} month(s).", sampleCondition: "Properly packed", trfDateLabel: "Request Form Date:", signSampleLeft: "Reviewed By (demo)", signConsRight: "Approved (demo)", logoFileId: pngId });
      const l = await getReportLayout(db, "ENV");
      expect(l).toMatchObject({ orgName: "Demo Lab Institute", isoLine: "Lab ISO line", supportLine: "Supported by Demo Ministry", phoneLines: "90001 01111\n90001 02222", disclaimer: "Demo disclaimer.", keepingText: "Samples are kept for 3 month(s).", sampleConditionDefault: "Properly packed", trfDateLabel: "Request Form Date:", logoFileId: pngId, sealFileId: null });
      expect(l.signLabels).toEqual({ left: "Tested By", right: "Approved (demo)" });
      expect((await getReportLayout(db, "ENV")).website).toBe("www.demo.example");
      await saveReportLayout(db, EMPTY_LAYOUT);
      const back = await getReportLayout(db, "ENV");
      expect(back).toMatchObject({ orgName: "Demo Institute", isoLine: "Demo ISO line", supportLine: "", disclaimer: "", logoFileId: null });
      const [row] = await db.select().from(s.labSettings);
      expect(row.reportOrgName).toBeNull(); // an emptied text is stored as nothing, not as an empty string
    });

    it("every text has a limit in plain words, and the logo and the seal must be PNG or JPG pictures that exist", async () => {
      await expect(saveReportLayout(db, { ...EMPTY_LAYOUT, orgName: "x".repeat(201) })).rejects.toThrow(/institute name under 200/);
      await expect(saveReportLayout(db, { ...EMPTY_LAYOUT, disclaimer: "x".repeat(LIMIT.text + 1) })).rejects.toThrow(/disclaimer/);
      await expect(saveReportLayout(db, { ...EMPTY_LAYOUT, signConsLeft: "x".repeat(61) })).rejects.toThrow(/signature label/);
      await expect(saveReportLayout(db, { ...EMPTY_LAYOUT, logoFileId: pdfId })).rejects.toThrow(/logo must be a PNG or JPG/);
      await expect(saveReportLayout(db, { ...EMPTY_LAYOUT, sealFileId: pdfId })).rejects.toThrow(/seal must be a PNG or JPG/);
      await expect(saveReportLayout(db, { ...EMPTY_LAYOUT, sealFileId: "00000000-0000-4000-8000-0000000000aa" })).rejects.toThrow(/seal must be a PNG or JPG/);
      await saveReportLayout(db, { ...EMPTY_LAYOUT, sealFileId: pngId });
      expect((await getReportLayout(db, "ENV")).sealFileId).toBe(pngId);
      await saveReportLayout(db, EMPTY_LAYOUT);
    });

    it("the logo printed at the top left: the one uploaded in Settings > Lab work, else the institute's logo of Settings > Invoicing, else none", async () => {
      const { companyLogoFileId } = await import("@/db/lab-report-format");
      const [company] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/company-logo.png", fileName: "company-logo.png", size: 10, mime: "image/png" }).returning({ id: s.files.id });
      try {
        expect(await companyLogoFileId(db)).toBeNull();
        expect((await getReportLayout(db, "ENV")).logoFileId).toBeNull(); // neither: no picture
        await db.insert(s.invoiceSettings).values({ id: 1, logoFileId: company.id }).onConflictDoUpdate({ target: s.invoiceSettings.id, set: { logoFileId: company.id } });
        expect(await companyLogoFileId(db)).toBe(company.id);
        for (const dept of ["ENV", "RPL", null]) expect((await getReportLayout(db, dept)).logoFileId, String(dept)).toBe(company.id); // the company logo, for every department and both formats
        await saveReportLayout(db, { ...EMPTY_LAYOUT, logoFileId: pngId });
        expect((await getReportLayout(db, "ENV")).logoFileId).toBe(pngId); // the one uploaded for the report wins
        await saveReportLayout(db, EMPTY_LAYOUT);
        expect((await getReportLayout(db, "ENV")).logoFileId).toBe(company.id); // removing it goes back to the company logo
      } finally {
        await db.update(s.invoiceSettings).set({ logoFileId: null }).where(eq(s.invoiceSettings.id, 1));
        await saveReportLayout(db, EMPTY_LAYOUT);
      }
    });

    it("saving is written to History", async () => {
      await saveReportLayout(db, { ...EMPTY_LAYOUT, supportLine: "History line" });
      const rows = await db.select().from(s.activityLog).where(eq(s.activityLog.entityType, "settings"));
      expect(rows.some((r) => /test report layout settings/.test(r.summary))).toBe(true);
      await saveReportLayout(db, EMPTY_LAYOUT);
    });

    it("a department: only a lab department, a real layout and a correct email; only the differences from the layout are kept", async () => {
      await expect(saveDeptReport(db, "ACC", { email: "", format: "SAMPLE_WISE", fields: {} })).rejects.toThrow(/choose a lab department/);
      await expect(saveDeptReport(db, "ENV", { email: "", format: "BOTH", fields: {} })).rejects.toThrow(/choose the report layout/);
      await expect(saveDeptReport(db, "ENV", { email: "not an email", format: "SAMPLE_WISE", fields: {} })).rejects.toThrow(/correct email address/);
      await saveDeptReport(db, "ENV", { email: " lab@demo.example ", format: "SAMPLE_WISE", fields: { kindAttention: false, preConditioning: true, reportNo: false, nonsense: true } });
      const stored = await deptReportSettings(db, "ENV");
      expect(stored).toEqual({ email: "lab@demo.example", format: "SAMPLE_WISE", choices: { kindAttention: false } }); // the fixed field and the unknown key are not kept; the default-on one is not a difference
      const l = await getReportLayout(db, "ENV");
      expect(l.format).toBe("SAMPLE_WISE");
      expect(l.email).toBe("lab@demo.example");
      expect(l.fields).toHaveLength(13);
      expect(l.fields).not.toContain("kindAttention");
      expect(l.signLabels).toEqual({ left: "Reviewed By:", right: "Verified and Authorized By:" });
      // Another department is not touched, and the same call a second time changes the one row.
      expect(await deptReportSettings(db, "PPF")).toMatchObject({ format: "CONSOLIDATED", email: "" });
      await saveDeptReport(db, "ENV", { email: "", format: "SAMPLE_WISE", fields: {} });
      expect((await db.select().from(s.labDeptReportSettings)).length).toBe(1);
      expect((await getReportLayout(db, "ENV")).email).toBe("info@demo.example"); // no department email: the organisation's
      expect((await getReportLayout(db, "ENV")).fields).toHaveLength(14);
    });

    it("signature labels follow the layout the department prints", async () => {
      await saveReportLayout(db, { ...EMPTY_LAYOUT, signSampleLeft: "Sample left", signSampleRight: "Sample right", signConsLeft: "Cons left", signConsRight: "Cons right" });
      expect((await getReportLayout(db, "ENV")).signLabels).toEqual({ left: "Sample left", right: "Sample right" });
      await saveDeptReport(db, "ENV", { email: "", format: "CONSOLIDATED", fields: {} });
      expect((await getReportLayout(db, "ENV")).signLabels).toEqual({ left: "Cons left", right: "Cons right" });
      await saveReportLayout(db, EMPTY_LAYOUT);
    });
  });

  describe("a new report starts with what the other forms already say", () => {
    it("consolidated (the default): description, test requested, pre-conditioning from the request form; the data sheet's table in Annexure 1; seven annexures in the checklist", async () => {
      await db.delete(s.labDeptReportSettings);
      const j = await jobWithSheet("Consolidated seed");
      const { id } = await createReport(db, j.cardId, exec, j.sheetId);
      const [r] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      const c = r.content;
      expect(c.sampleDescription).toBe("Demo strip A, 25 mm wide");
      expect(c.testRequested).toBe("Salt spray");
      expect(c.preConditioning).toBe("23 °C, 50 % RH, 24 h");
      expect(c.testStandard).toBe("DEMO STD 1234");
      expect(c.sampleCount).toBe("1");
      expect(c.placeOfIssue).toBe("Demo City");
      expect(c.tests).toEqual([]);
      expect(c.requestDate).toBeNull();
      expect(c.annex1.table.columns.map((x) => x.key)).toEqual(expect.arrayContaining(["test_hours", "observation"]));
      expect(c.annex1.table.rows).toHaveLength(1);
      expect(c.annex1.table.rows[0]).toMatchObject({ test_hours: "24", observation: "No rust", zone_temp: "35" });
      expect(c.annex1.equipment.map((e) => e.machineCode)).toEqual(["DSC-01"]);
      expect(c.annexures).toHaveLength(6);
      expect(annexureList(c).filter((a) => a.included).map((a) => a.no)).toEqual([1, 2]); // Annexure 1 and the sample photo are on; the other five wait to be ticked
      expect(annexureList(c)).toHaveLength(7);
    });

    it("sample-wise: the request form's day is the customer's request date, one test box comes from the data sheet, and no annexures", async () => {
      await saveDeptReport(db, "ENV", { email: "", format: "SAMPLE_WISE", fields: {} });
      await saveReportLayout(db, { ...EMPTY_LAYOUT, sampleCondition: "Properly packed", trfDateLabel: "Testing Request Form Date:" });
      const j = await jobWithSheet("Sample-wise seed");
      const { id } = await createReport(db, j.cardId, exec, j.sheetId);
      const [r] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      const c = r.content;
      expect(c.requestRef).toBe("");
      expect(c.requestDate).toBe(today);
      expect(c.sampleCondition).toBe("Properly packed");
      expect(c.annexures).toEqual([]);
      expect(c.tests).toHaveLength(1);
      expect(c.tests[0]).toMatchObject({ name: "Salt spray", method: "DEMO STD 1234", date: today, sheetId: j.sheetId });
      expect(c.tests[0].equipment).toMatchObject([{ name: "Demo salt spray chamber", machineCode: "DSC-01", calibrationDueOn: addDays(today, 60) }]);
      expect(c.tests[0].settings).toEqual([{ parameter: "Exposure period", value: "96 h" }]);
      expect(c.tests[0].table.rows[0]).toMatchObject({ test_hours: "24", observation: "No rust" });
      // The second sample of the job takes the second description of the request form, and its own box.
      const second = await createReport(db, j.cardId, exec, j.sheetId);
      const [r2] = await db.select().from(s.labReports).where(eq(s.labReports.id, second.id));
      expect(r2.number.endsWith("B")).toBe(true);
      expect(r2.content.sampleDescription).toBe("Demo strip B, 30 mm wide");
    });

    it("without a request form or a sheet the fields start empty, and the number of samples is only what is stored (never counted)", async () => {
      const made = await confirmedProject("No form, no sheet");
      const card = await openJobCard(db, made.project.id, exec);
      const { id } = await createReport(db, card.id, exec, null);
      const [r] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      expect(r.content).toMatchObject({ sampleDescription: "", preConditioning: "", requestDate: null, sampleCount: "1" });
      await saveReport(db, id, contentFor({ sampleCount: "2 Nos", tests: [{ name: "A" }, { name: "B" }, { name: "C" }] }), exec);
      const [saved] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      expect(saved.content.sampleCount).toBe("2 Nos"); // three tests, "2 Nos" typed: printed as typed
    });

    it("the figures of another job's data sheet are refused, and a sheet of the job is read as it stands", async () => {
      const a = await jobWithSheet("Sheet owner");
      const b = await jobWithSheet("Other job");
      const { id } = await createReport(db, a.cardId, exec, null);
      await expect(readReportSheet(db, id, b.sheetId)).rejects.toThrow(/does not belong to this job/);
      const t = await readReportSheet(db, id, a.sheetId);
      expect(t).toMatchObject({ name: "Salt spray", method: "DEMO STD 1234", sheetId: a.sheetId });
      expect(t.table.rows[0]).toMatchObject({ observation: "No rust" });
    });
  });

  describe("review, calibration and the page", () => {
    it("sample-wise asks for the test requested, consolidated for the conclusion; a field the department switched off is not asked for", async () => {
      await saveDeptReport(db, "ENV", { email: "", format: "SAMPLE_WISE", fields: {} });
      const a = await jobWithSheet("Review, sample-wise", null);
      const ra = await createReport(db, a.cardId, exec, a.sheetId);
      await saveReport(db, ra.id, contentFor({ testRequested: "" }), exec);
      await expect(sendReportForReview(db, ra.id, exec)).rejects.toThrow(/the test requested/);
      await saveReport(db, ra.id, contentFor({ conclusion: "" }), exec);
      await expect(sendReportForReview(db, ra.id, exec)).resolves.toBeTruthy(); // sample-wise has no conclusion

      await saveDeptReport(db, "ENV", { email: "", format: "CONSOLIDATED", fields: {} });
      const b = await jobWithSheet("Review, consolidated", null);
      const rb = await createReport(db, b.cardId, exec, b.sheetId);
      await saveReport(db, rb.id, contentFor({ conclusion: "" }), exec);
      await expect(sendReportForReview(db, rb.id, exec)).rejects.toThrow(/the test conclusion/);
      await saveDeptReport(db, "ENV", { email: "", format: "CONSOLIDATED", fields: { conclusion: false } });
      await expect(sendReportForReview(db, rb.id, exec)).resolves.toBeTruthy();
    });

    it("a NEW consolidated report from a job card can be sent for review after filling in only what the form shows, and the date is one of those boxes (Issue #116)", async () => {
      await saveDeptReport(db, "ENV", { email: "", format: "CONSOLIDATED", fields: {} });
      const j = await jobWithSheet("Review, form only", null);
      const { id } = await createReport(db, j.cardId, exec, j.sheetId);
      const [fresh] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      expect(fresh.content.reportDate).toBe(today); // a new report is dated today (Pratik, 29 Dec 2026)
      const layout = await getReportLayout(db, "ENV");
      expect(layout.fields).not.toContain("reportDate"); // the printed sheet has no date row: it is printed at the top right of the title
      const onForm = formFields(layout.fields);
      expect(onForm).toContain("reportDate");
      // Not ready yet: the form's own boxes are what is missing. The date is filled in, and is only asked for when somebody empties it.
      await expect(sendReportForReview(db, id, exec)).rejects.toThrow(/the test conclusion/);
      await expect(sendReportForReview(db, id, exec)).rejects.not.toThrow(/the report date/);
      await expect(saveReport(db, id, { ...fresh.content, reportDate: "2026-02-30" }, exec)).rejects.toThrow(/choose a date for the report/);
      await saveReport(db, id, { ...fresh.content, reportDate: null }, exec);
      await expect(sendReportForReview(db, id, exec)).rejects.toThrow(/the report date/);
      // Fill in only the boxes the form shows (made-up values), nothing else.
      const FILL: Record<string, unknown> = { reportDate: addDays(today, -1), customerName: "Demo Customer", testName: "Salt spray", testRequested: "Salt spray", conclusion: "The samples passed." };
      const own = Object.fromEntries(Object.entries(FILL).filter(([k]) => onForm.includes(k as never) && (k === "reportDate" || !(fresh.content as unknown as Record<string, unknown>)[k])));
      expect(own).toHaveProperty("reportDate"); // the date can be changed
      await saveReport(db, id, { ...fresh.content, ...own }, exec); // the form saves the whole report: what it was seeded with, plus what was typed
      await expect(sendReportForReview(db, id, exec)).resolves.toBeTruthy();
    });

    it("each test's machines are checked against that test's day", async () => {
      const j = await jobWithSheet("Calibration of tests", null);
      const { id } = await createReport(db, j.cardId, exec, j.sheetId);
      const machine = (facilityId: string) => ({ facilityId, name: "", machineCode: "", calibrationDueOn: null, details: "" });
      await saveReport(db, id, contentFor({ tests: [{ name: "Test one", date: today, equipment: [machine(okMachine)] }, { name: "Test two", date: today, equipment: [machine(expiredMachine)] }] }), exec);
      const [r] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      const problems = await calibrationProblemsOf(db, r.content);
      expect(problems.join(" ")).toMatch(/Demo old chamber/);
      expect(problems.join(" ")).not.toMatch(/Demo salt spray chamber/);
      // The same machine used on a day before its date expired is fine.
      await saveReport(db, id, contentFor({ tests: [{ name: "Test two", date: addDays(today, -30), equipment: [machine(expiredMachine)] }] }), exec);
      const [r2] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      expect(await calibrationProblemsOf(db, r2.content)).toEqual([]);
    });

    it("the report page carries the layout, the pages of that layout and the designation under each signature", async () => {
      const { getReportPage } = await import("@/lib/lab-report-data");
      const [dsg] = await db.insert(s.designations).values({ name: "Demo Test Engineer" }).returning({ id: s.designations.id });
      await db.update(s.appUsers).set({ designationId: dsg.id }).where(eq(s.appUsers.id, exec));
      await saveDeptReport(db, "ENV", { email: "", format: "SAMPLE_WISE", fields: {} });
      const j = await jobWithSheet("Page view");
      const { id } = await createReport(db, j.cardId, exec, j.sheetId);
      await saveReport(db, id, contentFor(), exec);
      current = userAs("Level 6: Execution Team");
      try {
        const v = await getReportPage(id);
        expect(v!.layout.format).toBe("SAMPLE_WISE");
        expect(v!.pages).toBe(2);
        expect(v!.signs[0]).toMatchObject({ name: "Esha Exec-Fmt", designation: "Demo Test Engineer" });
        expect(v!.signs[1].designation).toBe("");
        expect(v!.sheets.map((x) => x.testName)).toEqual(["Salt spray"]);
        await saveDeptReport(db, "ENV", { email: "", format: "CONSOLIDATED", fields: {} });
        expect((await getReportPage(id))!.pages).toBe(2); // Annexure 1 is on by default
      } finally {
        current = null;
      }
    });

    it("the Invoice No. on the page is the tax invoice raised for the job: empty (the PDF prints a dash) until there is one, looked up each time, and only while Invoicing is on", async () => {
      const { getReportPage } = await import("@/lib/lab-report-data");
      const j = await jobWithSheet("Invoice number");
      const { id } = await createReport(db, j.cardId, exec, j.sheetId);
      await saveReport(db, id, contentFor({ invoiceNo: "TYPED-BY-HAND" }), exec); // a number typed in an older report is not what prints now
      const [card] = await db.select().from(s.labJobCards).where(eq(s.labJobCards.id, j.cardId));
      const company = crypto.randomUUID();
      const party = { name: "Demo customer" } as never;
      const raise = (kind: string, number: string, status = "RAISED") =>
        db.transaction(async (tx) => {
          await tx.execute(sql`set local session_replication_role = replica`);
          await tx.insert(s.invoiceDocs).values({ kind, number, status, docDate: today, projectId: card.projectId, companyId: company, deptCode: "ENV", billTo: party, shipTo: party, raisedAt: new Date() });
        });
      current = userAs("Level 6: Execution Team");
      try {
        expect((await getReportPage(id))!.invoiceNos).toBe("");
        await raise("PROFORMA", "DEMO/PRO/0101");
        await raise("TAX", "DEMO/INV/0103", "CANCELLED");
        expect((await getReportPage(id))!.invoiceNos).toBe(""); // a proforma and a cancelled invoice do not count
        await raise("TAX", "DEMO/INV/0101");
        expect((await getReportPage(id))!.invoiceNos).toBe("DEMO/INV/0101");
        await raise("TAX", "DEMO/INV/0102");
        expect((await getReportPage(id))!.invoiceNos).toBe("DEMO/INV/0101, DEMO/INV/0102");
        await db.update(s.settings).set({ disabledModules: ["invoicing"] }).where(eq(s.settings.id, 1));
        expect((await getReportPage(id))!.invoiceNos).toBe("");
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
        current = null;
      }
    });

    it("the Document No. is a setting of each printed format: the sample-wise one has its number, the consolidated one prints none until it is typed in", async () => {
      const { getReportPage } = await import("@/lib/lab-report-data");
      await saveDeptReport(db, "ENV", { email: "", format: "SAMPLE_WISE", fields: {} });
      const j = await jobWithSheet("Document no per format");
      const { id } = await createReport(db, j.cardId, exec, j.sheetId);
      await saveReport(db, id, contentFor(), exec);
      current = userAs("Level 6: Execution Team");
      try {
        expect((await getReportPage(id))!.control.formNo).toBe("ACDRI/LAB/F-11");
        await saveDeptReport(db, "ENV", { email: "", format: "CONSOLIDATED", fields: {} });
        expect((await getReportPage(id))!.control.formNo).toBeNull(); // Format B: blank for now, so the page prints no Document No. line
        await saveFormControl(db, "report_consolidated", { formNo: "DEMO/F-B1", issueNo: "", issueDate: "", amendNo: "", amendDate: "" });
        expect((await getReportPage(id))!.control.formNo).toBe("DEMO/F-B1");
        await saveDeptReport(db, "ENV", { email: "", format: "SAMPLE_WISE", fields: {} });
        expect((await getReportPage(id))!.control.formNo).toBe("ACDRI/LAB/F-11"); // the other format's number is not touched
      } finally {
        current = null;
      }
    });
  });

  describe("the PDF of each layout", () => {
    /** An issued report of the department's layout, the page the PDF is drawn from, and the PDF itself. */
    async function issued(format: "SAMPLE_WISE" | "CONSOLIDATED") {
      const { getReportPage } = await import("@/lib/lab-report-data");
      const { estimatedPages, pagesOf } = await import("@/lib/lab-pdf-data");
      const { ReportPdf } = await import("@/lib/pdf/lab-report-pdf");
      const { renderToBuffer } = await import("@react-pdf/renderer");
      await saveDeptReport(db, "ENV", { email: "", format, fields: {} });
      await saveReportLayout(db, { ...EMPTY_LAYOUT, disclaimer: "Demo disclaimer text.", keepingText: "Samples are kept for {months} month(s).", phone: "90001 03333" });
      const j = await jobWithSheet(`PDF ${format}`);
      const { id } = await createReport(db, j.cardId, exec, j.sheetId);
      const [seeded] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      await saveReport(db, id, { ...seeded.content, ...contentFor({ conclusion: "Demo conclusion.", sampleDescription: "Demo strip\n25 mm wide" }) }, exec);
      const { requestId } = await sendReportForReview(db, id, exec);
      await decideFlow(db, requestId, asst, "APPROVE", "Checked.");
      await decideFlow(db, requestId, hod, "APPROVE", "Authorised.");
      await issueReport(db, id, hod);
      current = userAs("Level 6: Execution Team");
      try {
        const r = (await getReportPage(id))!;
        const element = ReportPdf({ r, photos: {}, images: { logo: null, seal: null }, pages: estimatedPages(r) });
        const pdf = new Uint8Array(await renderToBuffer(ReportPdf({ r, photos: {}, images: { logo: null, seal: null }, pages: estimatedPages(r) })));
        return { r, text: printedText(element).join(""), printedPages: estimatedPages(r), realPages: await pagesOf(pdf), startsAsPdf: Buffer.from(pdf.slice(0, 5)).toString() };
      } finally {
        current = null;
      }
    }

    it("sample-wise: a cover with the 14 rows, results, two signature blocks, the end of the report; the page count printed is the real one", async () => {
      const x = await issued("SAMPLE_WISE");
      expect(x.startsAsPdf).toBe("%PDF-");
      expect(x.realPages).toBe(x.printedPages);
      for (const word of ["Test Report No.", "Customer's request ref. & date", "Number of samples", "Number of pages", "Place of Issue:", "Date of Issue:", "Demo disclaimer text.", "Samples are kept for 3 month(s).", "Reviewed By:", "Verified and Authorized By:", "End of Report", "90001 03333"]) expect(x.text, word).toContain(word);
      expect(x.text).not.toContain("Test Conclusion");
      expect(x.text).not.toContain("Annexure");
    });

    it("consolidated: the title and date, the 14 fields, the checklist of seven annexures, Annexure 1; the page count printed is the real one", async () => {
      const x = await issued("CONSOLIDATED");
      expect(x.realPages).toBe(x.printedPages);
      for (const word of ["Test Report", "Test Conclusion", "Demo conclusion.", "Tested By", "Checked & Approved By", "Annexure 7", "Place of Issue", "Date of Issue", "Test Setup Photo", "Demo salt spray chamber"]) expect(x.text, word).toContain(word);
      expect(x.text).not.toContain("Test Requested");
      expect(x.text).not.toContain("End of Report");
    });

    it("the PDF route (Preview, Print and PDF all use it) gives the ACDRI-layout PDF to a person who may view Lab work, with a 'Not issued' mark on a draft, and refuses a person without the right and a signed-out visit", async () => {
      const { GET } = await import("@/app/(app)/lab/reports/[id]/pdf/route");
      const call = (id: string, qs = "") => GET(new Request(`http://erp.test/lab/reports/${id}/pdf${qs}`), { params: Promise.resolve({ id }) } as never);
      const x = await issued("SAMPLE_WISE");
      const j = await jobWithSheet("Draft for the route");
      const draft = await createReport(db, j.cardId, exec, j.sheetId);
      current = userAs("Level 6: Execution Team");
      try {
        const ok = await call(x.r.id);
        expect(ok.status).toBe(200);
        expect(ok.headers.get("Content-Type")).toBe("application/pdf");
        expect(ok.headers.get("Content-Disposition")).toMatch(/^inline;/); // opens in the browser, so Print can hand it to the print dialog
        expect(Buffer.from(await ok.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
        expect((await call(x.r.id, "?version=0")).status).toBe(200); // the amendment being viewed
        // Not issued: the same PDF, drawn from what is saved, with a "Not issued" mark across the page (Preview, Print and PDF alike).
        const notIssued = await call(draft.id);
        expect(notIssued.status).toBe(200);
        expect(notIssued.headers.get("Content-Disposition")).toMatch(/-DRAFT\.pdf"$/);
        const { readPdf } = await import("@/lib/pdf/pdf-read");
        const drawn = await readPdf(new Uint8Array(await notIssued.arrayBuffer()));
        expect(drawn.runs.filter((x) => x.text.trim() === "Not issued").length).toBe(drawn.pages);
        expect((await call(draft.id, "?preview=1")).status).toBe(200);
        current = { ...userAs("Level 6: Execution Team"), grants: buildGrants([{ scopeOwnDepartments: false, permissions: [] }], { allDepartments: true, departments: [] }) };
        expect((await call(x.r.id)).status).toBe(403); // no right to see Lab work: the same refusal for Print and for PDF
      } finally {
        current = null;
      }
      expect((await call(x.r.id)).status).toBe(401); // signed out
    });

    it("the PDF route still asks permission before it reads a record, marks a report that is not issued instead of refusing it, and no longer draws page numbers by hand", () => {
      const route = readFileSync("app/(app)/lab/reports/[id]/pdf/route.tsx", "utf8");
      expect(route.indexOf('routeAllow("lab.view")')).toBeGreaterThan(-1);
      expect(route.indexOf('routeAllow("lab.view")')).toBeLessThan(route.indexOf("getReportPage("));
      expect(route).not.toMatch(/status: 409/); // a draft is no longer refused ...
      expect(route).toMatch(/r\.notIssued/); // ... its file says so
      expect(route).not.toMatch(/stampPageNumbers/);
    });
  });

  describe("the layout of one report, and the default of each lab", () => {
    const draftOf = async (title: string) => {
      const j = await jobWithSheet(title, null);
      const { id } = await createReport(db, j.cardId, exec, j.sheetId);
      const [r] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      return { id, content: r.content };
    };
    const historyOf = async (id: string) => (await db.select().from(s.activityLog).where(eq(s.activityLog.entityId, id))).filter((h) => h.action === "layout").map((h) => h.summary);

    it("a report can print in the other layout than its department's: the report keeps it, the department is not changed, and the parts the other layout needs are made from what the report holds", async () => {
      await saveDeptReport(db, "ENV", { email: "", format: "CONSOLIDATED", fields: {} });
      const { id, content } = await draftOf("One report, sample-wise");
      expect(content.layout).toBe("");
      expect(content.tests).toEqual([]);
      const done = await chooseReportLayout(db, id, "SAMPLE_WISE", { ...content, ...contentFor() }, exec);
      expect("content" in done && done.content.layout).toBe("SAMPLE_WISE");
      const [r] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      expect(r.content.layout).toBe("SAMPLE_WISE");
      expect(r.content.tests).toHaveLength(1); // the test box is made from Annexure 1
      expect(r.content.tests[0]).toMatchObject({ name: "Salt spray" });
      expect(r.content.tests[0].table.rows[0]).toMatchObject({ test_hours: "24", observation: "No rust" });
      expect(r.content.annex1.table.rows).toHaveLength(1); // nothing is taken away
      expect(r.content.conclusion).toBe("The samples passed.");
      expect(await deptReportSettings(db, "ENV")).toMatchObject({ format: "CONSOLIDATED" }); // the lab's own setting is as it was
      expect((await getReportLayout(db, "ENV", "SAMPLE_WISE")).format).toBe("SAMPLE_WISE");
      expect((await getReportLayout(db, "ENV", "")).format).toBe("CONSOLIDATED");
      expect((await getReportLayout(db, "ENV", "nonsense")).format).toBe("CONSOLIDATED");
      expect((await historyOf(id)).join(" ")).toMatch(/chose the Sample-wise layout/);
      // Back to the department's layout (empty) and then to the other one again: the annexure checklist comes back, the typed text stays.
      const back = await chooseReportLayout(db, id, "", r.content, exec);
      expect("content" in back && back.content.layout).toBe("");
      const [r2] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      expect(r2.content.annexures).toHaveLength(6);
      expect(r2.content.conclusion).toBe("The samples passed.");
      expect((await historyOf(id)).join(" ")).toMatch(/department's \(Consolidated\) layout/);
    });

    it("the report page shows the choice, who may change it, and the page count of the layout it prints in; after review the layout stays as it was", async () => {
      const { getReportPage } = await import("@/lib/lab-report-data");
      await saveDeptReport(db, "ENV", { email: "", format: "CONSOLIDATED", fields: {} });
      const { id, content } = await draftOf("Choice on the page");
      await chooseReportLayout(db, id, "SAMPLE_WISE", { ...content, ...contentFor() }, exec);
      current = userAs("Level 6: Execution Team");
      try {
        const d = (await getReportPage(id))!;
        expect(d).toMatchObject({ deptFormat: "CONSOLIDATED", layoutChoice: "SAMPLE_WISE", layout: { format: "SAMPLE_WISE" } });
        expect(d.can.chooseLayout).toBe(true);
        expect(d.pages).toBe(2); // a cover and one results page
        current = { ...userAs("Level 6: Execution Team"), grants: buildGrants([{ scopeOwnDepartments: false, permissions: ["lab.view"] }], { allDepartments: true, departments: [] }) };
        expect((await getReportPage(id))!.can.chooseLayout).toBe(false); // may look, not prepare
      } finally {
        current = null;
      }
      await sendReportForReview(db, id, exec);
      await expect(chooseReportLayout(db, id, "CONSOLIDATED", content, exec)).rejects.toThrow(/while the report is a draft/);
      current = userAs("Level 6: Execution Team");
      try {
        const d = (await getReportPage(id))!;
        expect(d.can.chooseLayout).toBe(false);
        expect(d.layoutChoice).toBe("SAMPLE_WISE");
      } finally {
        current = null;
      }
    });

    it("what is asked before review follows the layout the report prints in, not its department's", async () => {
      await saveDeptReport(db, "ENV", { email: "", format: "CONSOLIDATED", fields: {} });
      const { id, content } = await draftOf("Review follows the report's layout");
      await chooseReportLayout(db, id, "SAMPLE_WISE", { ...content, ...contentFor({ testRequested: "", conclusion: "" }) }, exec);
      await expect(sendReportForReview(db, id, exec)).rejects.toThrow(/the test requested/); // the consolidated department asks for the conclusion, this report for the test requested
      await chooseReportLayout(db, id, "SAMPLE_WISE", { ...content, ...contentFor({ testRequested: "Salt spray", conclusion: "" }) }, exec);
      await expect(sendReportForReview(db, id, exec)).resolves.toBeTruthy();
    });

    it("a department's own field choices belong to its layout: a report in the other layout starts from that layout's fields", async () => {
      const off = choosableFields("SAMPLE_WISE")[0];
      await saveDeptReport(db, "ENV", { email: "", format: "SAMPLE_WISE", fields: { [off]: false } });
      expect((await getReportLayout(db, "ENV", "")).fields).toEqual(coverFields("SAMPLE_WISE", { [off]: false }));
      expect((await getReportLayout(db, "ENV", "SAMPLE_WISE")).fields).toEqual(coverFields("SAMPLE_WISE", { [off]: false }));
      expect((await getReportLayout(db, "ENV", "CONSOLIDATED")).fields).toEqual(coverFields("CONSOLIDATED", {}));
    });

    it("a report made while its lab printed the other layout is shown in the layout the lab prints now, and what is stored does not change", async () => {
      const { getReportPage } = await import("@/lib/lab-report-data");
      await saveDeptReport(db, "ENV", { email: "", format: "CONSOLIDATED", fields: {} });
      const { id } = await draftOf("Made consolidated");
      const [before] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      await saveDeptReport(db, "ENV", { email: "", format: "SAMPLE_WISE", fields: {} }); // the lab changes its default afterwards
      current = userAs("Level 6: Execution Team");
      try {
        const d = (await getReportPage(id))!;
        expect(d.layout.format).toBe("SAMPLE_WISE");
        expect(d.content.tests).toHaveLength(1); // a results box is there to print
        expect(d.content.tests[0].table.rows[0]).toMatchObject({ test_hours: "24" });
      } finally {
        current = null;
      }
      const [after] = await db.select().from(s.labReports).where(eq(s.labReports.id, id));
      expect(after.content).toEqual(before.content);
    });

    describe("db/manual/2026-12-lab-report-default-formats.sql", () => {
      const file = readFileSync("db/manual/2026-12-lab-report-default-formats.sql", "utf8");
      const rows = async () => Object.fromEntries((await db.select().from(s.labDeptReportSettings)).map((r) => [r.deptCode, r]));

      it("adds the polymer lab's sample-wise and the environmental lab's consolidated default where the labs have no setting yet, and can be run twice", async () => {
        await db.delete(s.labDeptReportSettings);
        await db.execute(sql.raw(file));
        await db.execute(sql.raw(file));
        const r = await rows();
        expect(Object.keys(r).sort()).toEqual(["ENV", "RPL"]);
        expect(r.RPL).toMatchObject({ reportFormat: "SAMPLE_WISE", email: null });
        expect(r.ENV).toMatchObject({ reportFormat: "CONSOLIDATED", email: null });
        expect((await getReportLayout(db, "RPL")).format).toBe("SAMPLE_WISE");
        expect((await getReportLayout(db, "ENV")).format).toBe("CONSOLIDATED");
      });

      it("never changes a lab that already has a setting row: its format, email and field choices stay exactly as they are", async () => {
        await db.delete(s.labDeptReportSettings);
        await db.insert(s.labDeptReportSettings).values({ deptCode: "RPL", reportFormat: "CONSOLIDATED", email: "rpl@demo.example", fieldChoices: { conclusion: false } });
        await db.insert(s.labDeptReportSettings).values({ deptCode: "ENV", reportFormat: "SAMPLE_WISE", email: "env@demo.example", fieldChoices: {} });
        const before = await rows();
        await db.execute(sql.raw(file));
        expect(await rows()).toEqual(before);
        expect(before.RPL).toMatchObject({ reportFormat: "CONSOLIDATED", email: "rpl@demo.example" });
      });

      it("does nothing for a department that does not exist (no error, no row)", async () => {
        await db.delete(s.labDeptReportSettings);
        await db.execute(sql.raw(file.replace(/'RPL'/g, "'ZZZ'").replace(/'ENV'/g, "'YYY'")));
        expect(await db.select().from(s.labDeptReportSettings)).toEqual([]);
      });
    });
  });
});
