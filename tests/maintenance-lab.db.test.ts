/**
 * Maintenance (Module 9) and Lab work (Module 6) together, against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_mnt_lab npx vitest run --project db tests/maintenance-lab.db.test.ts
 *
 * - while Maintenance is OFF, Lab work behaves exactly as it did: the facility list is the only source of machines, a register machine's
 *   id is not a valid pick, the printed machine ID and due date are the facility's, and the hard-block policy (even if it says Block)
 *   is not read; the switch in Settings > Lab work decides;
 * - while Maintenance is ON (policy Off): Lab work can pick register machines, and the machine ID and the due date in force on the TEST
 *   DATE come from the register and are stored with the report (a later calibration does not change an authorised report);
 * - Warn: a warning and a reason, whatever the Lab work switch says; Block: refused at picking, at authorising and at amending.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { decideFlow } from "@/db/flow-writer";
import { ensureLabDefaults } from "@/db/lab-defaults";
import { openJobCard } from "@/db/lab-jobcard-writer";
import { askReportEdit, createReport, recordCalibrationReason, saveAmendment, saveReport, sendReportForReview } from "@/db/lab-report-writer";
import { saveCalibrationRule, saveNumbering, saveUlrPrefix } from "@/db/lab-settings-writer";
import { createSheet, saveSheet } from "@/db/lab-sheet-writer";
import { createLead, moveLead } from "@/db/lead-writer";
import { recordCalibration, setManualDue } from "@/db/maintenance-calibration-writer";
import { getMntSettings } from "@/db/maintenance-common";
import { createEquipment } from "@/db/maintenance-equipment-writer";
import { ensureFoundation, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import { ensureQuoteDefaults } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/current-user";
import { equipmentOptions, getSheetPage } from "@/lib/lab-data";
import { getReportPage } from "@/lib/lab-report-data";
import { packEquipment } from "@/lib/lab/sheet";
import { dueAfter } from "@/lib/maintenance/calibration";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, inDepartment, person, setMaintenance, userFor } from "./maintenance-helpers";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const today = todayInIndia();
const NUMBERING = { reportPrefix: "", reportPattern: "{prefix}/{dept}/{mm}{yy}/{seq4}", reportScope: "DEPARTMENT", reportReset: "MONTH", sampleRetentionMonths: 1, placeOfIssue: "Pune" };

let hod = "";
let asst = "";
let exec = "";
let agm = "";
let md = "";
let purchase = "";
let company: { id: string; name: string };
// Facilities (the rate-card list Lab work has always used)
let sscFacility = ""; // typed date: 60 days ahead
let humidityFacility = ""; // no typed date
let thermalFacility = ""; // typed date: 12 days ago (expired)
let outsideFacility = ""; // not provided by any register machine
// Register machines (ids)
let r1 = ""; // provides sscFacility; calibrated 400 days ago (due 35 days ago) and again today (due a year ahead)
let r2 = ""; // no facility; calibrated today
let r3 = ""; // no facility; calibrated 400 days ago: overdue
let r4 = ""; // provides thermalFacility; calibrated today (in date, although the facility's own typed date has passed)
let r5 = ""; // retired
let r6 = ""; // never calibrated by design
let r7 = ""; // provides humidityFacility; calibrated 400 days ago: overdue

const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};
const stageByKey = async (key: string) => (await db.select().from(s.crmStages).where(eq(s.crmStages.key, key)))[0];
const reportRow = async (id: string) => (await db.select().from(s.labReports).where(eq(s.labReports.id, id)))[0];
const setPolicy = async (hardBlockPolicy: "OFF" | "WARN" | "BLOCK") => {
  await getMntSettings(db);
  await db.update(s.mntSettings).set({ hardBlockPolicy }).where(eq(s.mntSettings.id, 1));
};
const FORM: Parameters<typeof createEquipment>[2] = { equipmentId: "", name: "Demo instrument", deptCode: "ENV", makeModel: "", serialNo: "", location: "", purchaseDate: null, facilityId: null, notes: "", photoFileId: null, needsCalibration: true, intervalMonths: null };
const CAL = { calibratedOn: today, nextDueOn: null, dueReason: null, agencyVendorId: null, agencyName: "", certificateNo: "", nablRef: "", certificateFileId: null, notes: "" };
const machine = async (equipmentId: string, name: string, extra: Partial<typeof FORM> = {}) => (await createEquipment(db, purchase, { ...FORM, equipmentId, name, ...extra })).id;

async function confirmedProject(title: string) {
  const lead = await createLead(db, { title, companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000100002", email: "asha@lab-test.example", deptCodes: ["ENV"] });
  const po = await stageByKey("receipt_of_po");
  await moveLead(db, lead.id, po.id, { confirmation: { kind: "PO", note: "PO 4500123 dated 2 Dec" } });
  const [p] = await db.select().from(s.projects).where(eq(s.projects.leadId, lead.id));
  return { lead, project: p };
}
const contentOf = (date: string, ...ids: string[]) => ({
  reportDate: today,
  conclusion: "The samples passed the 96 hour test.",
  customerName: "Lab Test Works Pvt Ltd",
  testName: "Salt spray",
  annex1: { date, testName: "Salt spray", equipment: ids.map((facilityId) => ({ facilityId, name: "", machineCode: "", calibrationDueOn: null, details: "" })), spec: [], setupPhotos: [], observation: "" },
});

/** A job card with a data sheet and a numbered report. */
async function jobWithReport(title: string) {
  const made = await confirmedProject(title);
  const card = await openJobCard(db, made.project.id, exec);
  const [tpl] = await db.select().from(s.labTemplates).where(eq(s.labTemplates.code, "salt_spray"));
  const sheet = await createSheet(db, card.id, tpl.id, "Salt spray", exec);
  const report = await createReport(db, card.id, exec, sheet.id);
  return { cardId: card.id, sheetId: sheet.id, reportId: report.id };
}
const sheetInput = async (sheetId: string, ids: string[]) => {
  const [row] = await db.select().from(s.labSheets).where(eq(s.labSheets.id, sheetId));
  return { headerValues: { ...row.headerValues, equipment: packEquipment(ids) }, testValues: {}, rows: {} };
};
async function toReview(reportId: string) {
  const { requestId } = await sendReportForReview(db, reportId, exec);
  await decideFlow(db, requestId, asst, "APPROVE", "Checked.");
  return requestId;
}
const authorise = async (reportId: string) => decideFlow(db, await toReview(reportId), hod, "APPROVE", "Authorised.");
async function openForAmendment(title: string, first: ReturnType<typeof contentOf>) {
  const j = await jobWithReport(title);
  await saveReport(db, j.reportId, first, exec);
  await authorise(j.reportId);
  const { requestId } = await askReportEdit(db, j.reportId, exec, "A machine on the set-up changed.");
  await decideFlow(db, requestId, hod, "APPROVE", "Approved by the HOD.");
  await decideFlow(db, requestId, agm, "APPROVE", "Approved by the AGM.");
  return j;
}

describe.skipIf(skip)("Maintenance and Lab work together (database)", () => {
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
    await ensureLabDefaults(db);
    await saveNumbering(db, NUMBERING);
    await saveUlrPrefix(db, "ENV", "TC-DEMO-");

    hod = await person(db, "Hari HOD-Link");
    asst = await person(db, "Anita Asst-Link");
    exec = await person(db, "Esha Exec-Link");
    agm = await person(db, "Asha AGM-Link");
    md = await person(db, "Mohan MD-Link");
    purchase = await person(db, "Pooja Purchase-Link");
    await giveLevel(db, hod, 4);
    await giveLevel(db, asst, 5);
    await giveLevel(db, exec, 6);
    await giveLevel(db, purchase, 9);
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [asst] });
    await saveLeaders(db, { AGM: [agm], MD: [md] });
    for (const u of [hod, asst, exec]) await inDepartment(db, u, "ENV");

    company = await createCompany(db, { name: "Lab Test Works Pvt Ltd", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", gstRegistered: true, gstin: "27AABCU9603R1ZM" });
    const fac = async (name: string, machineCode: string, due: string | null) => (await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name, machineCode, calibrationDueOn: due }).returning({ id: s.quoteFacilities.id }))[0].id;
    sscFacility = await fac("Salt spray chamber", "SSC-01", addDays(today, 60));
    humidityFacility = await fac("Humidity chamber", "HC-02", null);
    thermalFacility = await fac("Thermal shock chamber", "TS-03", addDays(today, -12));
    outsideFacility = await fac("Muffle furnace", "MF-04", addDays(today, 90));

    await setMaintenance(db, true);
    await getMntSettings(db);
    r1 = await machine("DEMO/R/01", "Demo salt spray chamber", { facilityId: sscFacility });
    r2 = await machine("DEMO/R/02", "Demo vernier caliper");
    r3 = await machine("DEMO/R/03", "Demo hardness tester");
    r4 = await machine("DEMO/R/04", "Demo thermal shock chamber", { facilityId: thermalFacility });
    r5 = await machine("DEMO/R/05", "Demo old balance");
    r6 = await machine("DEMO/R/06", "Demo work bench", { needsCalibration: false });
    r7 = await machine("DEMO/R/07", "Demo humidity chamber", { facilityId: humidityFacility });
    await recordCalibration(db, purchase, r1, { ...CAL, calibratedOn: addDays(today, -400) });
    await recordCalibration(db, purchase, r1, CAL);
    await recordCalibration(db, purchase, r2, CAL);
    await recordCalibration(db, purchase, r3, { ...CAL, calibratedOn: addDays(today, -400) });
    await recordCalibration(db, purchase, r4, CAL);
    await recordCalibration(db, purchase, r5, CAL);
    await recordCalibration(db, purchase, r7, { ...CAL, calibratedOn: addDays(today, -400) });
    await db.update(s.mntEquipment).set({ status: "RETIRED", retiredAt: new Date(), retiredReason: "Demo: replaced", retiredByName: "Demo" }).where(eq(s.mntEquipment.id, r5));
    await setPolicy("OFF");
  }, 300_000);
  afterAll(() => pool.end());

  describe("Maintenance is on and the policy is Off: the register gives the machine ID and the due date on the test date", () => {
    it("offers the register's machines: facilities show the register's ID and due date, machines with no facility come by their own id, retired and never-calibrated ones do not", async () => {
      const list = await equipmentOptions(today);
      const by = (id: string) => list.find((o) => o.id === id);
      expect(by(sscFacility)).toMatchObject({ name: "Salt spray chamber", machineCode: "DEMO/R/01", calibrationDueOn: dueAfter(today, 12) });
      expect(by(thermalFacility)).toMatchObject({ name: "Thermal shock chamber", machineCode: "DEMO/R/04" }); // the facility's own expired date is no longer what is shown
      expect(by(thermalFacility)!.calibrationDueOn! > today).toBe(true);
      expect(by(humidityFacility)).toMatchObject({ machineCode: "DEMO/R/07" });
      expect(by(outsideFacility)).toMatchObject({ machineCode: "MF-04", calibrationDueOn: addDays(today, 90) }); // not in the register: as it was
      expect(by(r2)).toMatchObject({ name: "Demo vernier caliper", machineCode: "DEMO/R/02", deptCode: "ENV" });
      expect(by(r3)).toMatchObject({ machineCode: "DEMO/R/03" });
      expect(by(r5)).toBeUndefined();
      expect(by(r6)).toBeUndefined();
      expect(list.filter((o) => o.id === r1 || o.id === r4 || o.id === r7)).toHaveLength(0); // a machine that has a facility is offered as that facility, once
    });

    it("the due date is the one in force on the test date, read from the calibration history", async () => {
      const long = await equipmentOptions(addDays(today, -100));
      const now = await equipmentOptions(today);
      const dueThen = long.find((o) => o.id === sscFacility)!.calibrationDueOn!;
      const dueNow = now.find((o) => o.id === sscFacility)!.calibrationDueOn!;
      expect(dueThen < dueNow).toBe(true);
      expect(dueThen < today && dueThen > addDays(today, -100)).toBe(true); // the first calibration's date: in date on that test date, past today
    });

    it("a data sheet takes register machines and facilities; the sheet page shows the register's values", async () => {
      const j = await jobWithReport("Sheet with register machines");
      await saveSheet(db, j.sheetId, await sheetInput(j.sheetId, [sscFacility, r2]), exec);
      await as(exec);
      const page = (await getSheetPage(j.sheetId))!;
      expect(page.equipment.map((e) => e.machineCode)).toEqual(["DEMO/R/01", "DEMO/R/02"]);
      await expect(saveSheet(db, j.sheetId, await sheetInput(j.sheetId, ["00000000-0000-4000-8000-0000000000ff"]), exec)).rejects.toThrow(/machine on the equipment list could not be found/);
    });

    it("a report takes the machine ID and the due date from the register and stores them; its facility's name stays", async () => {
      const j = await jobWithReport("Report with register machines");
      await saveReport(db, j.reportId, contentOf(today, sscFacility, r2, outsideFacility), exec);
      await authorise(j.reportId);
      const r = await reportRow(j.reportId);
      expect(r.status).toBe("AUTHORISED");
      const used = r.content.annex1.equipment;
      expect(used[0]).toMatchObject({ name: "Salt spray chamber", machineCode: "DEMO/R/01", calibrationDueOn: dueAfter(today, 12) });
      expect(used[1]).toMatchObject({ name: "Demo vernier caliper", machineCode: "DEMO/R/02", calibrationDueOn: dueAfter(today, 12) });
      expect(used[2]).toMatchObject({ name: "Muffle furnace", machineCode: "MF-04", calibrationDueOn: addDays(today, 90) });
      // A calibration recorded afterwards does not change a report that is already authorised: the values were stored with it.
      await setManualDue(db, purchase, r2, addDays(today, 500), "The certificate gives a longer period.");
      expect((await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.id, r2)))[0].nextDueOn).toBe(addDays(today, 500));
      expect((await reportRow(j.reportId)).content.annex1.equipment[1].calibrationDueOn).toBe(dueAfter(today, 12));
    });

    it("the test date of the report decides which due date is stored", async () => {
      const early = await jobWithReport("Report on an earlier test date");
      await saveReport(db, early.reportId, contentOf(addDays(today, -100), sscFacility), exec);
      await authorise(early.reportId);
      const stored = (await reportRow(early.reportId)).content.annex1.equipment[0].calibrationDueOn!;
      const late = await jobWithReport("Report on today's test date");
      await saveReport(db, late.reportId, contentOf(today, sscFacility), exec);
      await authorise(late.reportId);
      const storedLate = (await reportRow(late.reportId)).content.annex1.equipment[0].calibrationDueOn!;
      expect(stored < today && stored > addDays(today, -100)).toBe(true);
      expect(storedLate > stored).toBe(true);
    });

    it("the facility's own expired date no longer stops a machine the register says is in date, and the register's overdue date does", async () => {
      const ok = await jobWithReport("Register says in date");
      await saveReport(db, ok.reportId, contentOf(today, thermalFacility), exec);
      await authorise(ok.reportId);
      expect((await reportRow(ok.reportId)).content.annex1.equipment[0]).toMatchObject({ machineCode: "DEMO/R/04" });
      const late = await jobWithReport("Register says overdue");
      await saveReport(db, late.reportId, contentOf(today, r3), exec);
      const requestId = await toReview(late.reportId);
      await expect(decideFlow(db, requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not authorised yet: .*Demo hardness tester \(DEMO\/R\/03\) was due for calibration/);
      await recordCalibrationReason(db, late.reportId, hod, "Checked by hand against a master block on the day.");
      await decideFlow(db, requestId, hod, "APPROVE", "Authorised with the reason.");
      expect((await reportRow(late.reportId)).status).toBe("AUTHORISED");
    });

    it("with the policy Off, the switch in Settings > Lab work still decides", async () => {
      await saveCalibrationRule(db, false);
      try {
        const j = await jobWithReport("Policy off, Lab switch off");
        await saveReport(db, j.reportId, contentOf(today, r3), exec);
        const requestId = await toReview(j.reportId);
        await expect(decideFlow(db, requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not authorised: .*DEMO\/R\/03.*switched off in Settings > Lab work/);
        await expect(recordCalibrationReason(db, j.reportId, hod, "Verified by hand on the day.")).rejects.toThrow(/switched off in Settings > Lab work/);
        await as(exec);
        const page = (await getReportPage(j.reportId))!;
        expect(page).toMatchObject({ allowExpiredCalibration: false, maintenanceBlock: false });
        expect(page.calibrationProblems[0]).toMatch(/DEMO\/R\/03/);
      } finally {
        await saveCalibrationRule(db, true);
      }
    });
  });

  describe("Warn: a warning and a reason, whatever the switch in Settings > Lab work says", () => {
    it("a machine out of calibration needs the authoriser's reason, and the Lab work switch is not asked", async () => {
      await setPolicy("WARN");
      await saveCalibrationRule(db, false);
      try {
        const j = await jobWithReport("Warn");
        await saveReport(db, j.reportId, contentOf(today, r3, humidityFacility), exec);
        const requestId = await toReview(j.reportId);
        await expect(decideFlow(db, requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not authorised yet: .*DEMO\/R\/03.*DEMO\/R\/07/);
        await as(exec);
        expect(await getReportPage(j.reportId)).toMatchObject({ allowExpiredCalibration: true, maintenanceBlock: false });
        await recordCalibrationReason(db, j.reportId, hod, "Both were checked by hand on the day of the test.");
        await decideFlow(db, requestId, hod, "APPROVE", "Authorised with the reason.");
        expect((await reportRow(j.reportId)).status).toBe("AUTHORISED");
      } finally {
        await saveCalibrationRule(db, true);
        await setPolicy("OFF");
      }
    });
  });

  describe("Block: a machine without a valid calibration is refused", () => {
    it("is refused when picked on a data sheet or a report, and when authorising or amending; a machine in date and one already picked are not", async () => {
      await setPolicy("OFF");
      const j = await jobWithReport("Block");
      // Picked while the policy was Off: stays where it is when the sheet is saved again under Block.
      await saveSheet(db, j.sheetId, await sheetInput(j.sheetId, [r3]), exec);
      await saveReport(db, j.reportId, contentOf(today, r3), exec);
      await setPolicy("BLOCK");
      try {
        await saveSheet(db, j.sheetId, await sheetInput(j.sheetId, [r3]), exec);
        await saveReport(db, j.reportId, contentOf(today, r3), exec);
        // A new pick is checked: a machine that is overdue (by its own id, or as the facility it provides) is refused, one in date is not.
        await expect(saveSheet(db, j.sheetId, await sheetInput(j.sheetId, [r3, humidityFacility]), exec)).rejects.toThrow(/Not allowed: .*DEMO\/R\/07.*Maintenance's policy/);
        await expect(saveReport(db, j.reportId, contentOf(today, r3, r7), exec)).rejects.toThrow(/Not allowed: .*DEMO\/R\/07/);
        await saveSheet(db, j.sheetId, await sheetInput(j.sheetId, [r3, r2, sscFacility]), exec);
        await saveReport(db, j.reportId, contentOf(today, r3, r2, sscFacility), exec);
        // Authorising is refused outright, and no reason can be recorded.
        const requestId = await toReview(j.reportId);
        await expect(decideFlow(db, requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not allowed: .*DEMO\/R\/03.*Maintenance's policy.*Record its calibration first/);
        await expect(recordCalibrationReason(db, j.reportId, hod, "Verified by hand on the day.")).rejects.toThrow(/does not allow a machine without a valid calibration/);
        expect((await reportRow(j.reportId)).status).toBe("IN_REVIEW");
        await as(exec);
        expect(await getReportPage(j.reportId)).toMatchObject({ allowExpiredCalibration: false, maintenanceBlock: true });
        // A report whose machines are all in date goes through, and its amendment is checked the same way.
        // The amendment is checked when it is authorised again (Issue #97): the machine out of date is refused there.
        const k = await openForAmendment("Block, amendment", contentOf(today, sscFacility));
        await saveAmendment(db, k.reportId, contentOf(today, sscFacility, r3), exec);
        const amend = await toReview(k.reportId);
        await expect(decideFlow(db, amend, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not allowed: .*DEMO\/R\/03/);
        await decideFlow(db, amend, hod, "REJECT", "Use a machine in date.");
        expect((await saveAmendment(db, k.reportId, contentOf(today, sscFacility, r2), exec)).amendNo).toBe(1);
        await authorise(k.reportId);
        expect((await reportRow(k.reportId)).amendNo).toBe(1);
      } finally {
        await setPolicy("OFF");
      }
    });
  });

  describe("Maintenance is off: Lab work behaves exactly as it did, whatever the register and the policy hold", () => {
    it("the facility list is the only source; a register machine's id is not a pick; the facility's own ID and date are printed", async () => {
      await setPolicy("BLOCK");
      await setMaintenance(db, false);
      try {
        const facilities = await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.isActive, true));
        const list = await equipmentOptions(today);
        expect(list.map((o) => o.id).sort()).toEqual(facilities.map((f) => f.id).sort());
        for (const f of facilities) expect(list.find((o) => o.id === f.id)).toMatchObject({ name: f.name, machineCode: f.machineCode ?? "", calibrationDueOn: f.calibrationDueOn });
        const j = await jobWithReport("Maintenance off");
        await expect(saveSheet(db, j.sheetId, await sheetInput(j.sheetId, [r2]), exec)).rejects.toThrow(/machine on the equipment list could not be found/);
        await saveSheet(db, j.sheetId, await sheetInput(j.sheetId, [sscFacility, humidityFacility]), exec); // an overdue register machine behind it changes nothing
        await saveReport(db, j.reportId, contentOf(today, sscFacility, thermalFacility, humidityFacility), exec);
        const { requestId } = await sendReportForReview(db, j.reportId, exec);
        expect((await reportRow(j.reportId)).content.annex1.equipment).toMatchObject([
          { name: "Salt spray chamber", machineCode: "SSC-01", calibrationDueOn: addDays(today, 60) },
          { name: "Thermal shock chamber", machineCode: "TS-03", calibrationDueOn: addDays(today, -12) },
          { name: "Humidity chamber", machineCode: "HC-02", calibrationDueOn: null },
        ]);
        // The policy says Block, but Maintenance is off: Lab work's own rule (reason, as the switch allows it) decides.
        await decideFlow(db, requestId, asst, "APPROVE", "Checked.");
        await expect(decideFlow(db, requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not authorised yet: .*Thermal shock chamber \(TS-03\) was due for calibration.*Humidity chamber \(HC-02\) has no calibration due date/);
        await as(exec);
        expect(await getReportPage(j.reportId)).toMatchObject({ allowExpiredCalibration: true, maintenanceBlock: false });
        await saveCalibrationRule(db, false);
        try {
          await expect(decideFlow(db, requestId, hod, "APPROVE", "Authorise.")).rejects.toThrow(/Not authorised: .*switched off in Settings > Lab work/);
          await expect(recordCalibrationReason(db, j.reportId, hod, "Verified by hand on the day.")).rejects.toThrow(/switched off in Settings > Lab work/);
        } finally {
          await saveCalibrationRule(db, true);
        }
        await recordCalibrationReason(db, j.reportId, hod, "Both chambers were verified by the lab manager on the test date.");
        await decideFlow(db, requestId, hod, "APPROVE", "Authorised with the recorded reason.");
        expect((await reportRow(j.reportId)).status).toBe("AUTHORISED");
      } finally {
        await setMaintenance(db, true);
        await setPolicy("OFF");
      }
      // Switched back on: the register is used again.
      expect((await equipmentOptions(today)).find((o) => o.id === sscFacility)).toMatchObject({ machineCode: "DEMO/R/01" });
    });

    it("a database that has not had Maintenance's SQL files run yet counts as off for Lab work: nothing stops", async () => {
      await db.execute(sql`alter table mnt_equipment rename to mnt_equipment_hold`);
      try {
        expect((await equipmentOptions(today)).find((o) => o.id === sscFacility)).toMatchObject({ machineCode: "SSC-01", calibrationDueOn: addDays(today, 60) });
        const j = await jobWithReport("No Maintenance tables");
        await saveSheet(db, j.sheetId, await sheetInput(j.sheetId, [sscFacility]), exec);
        await saveReport(db, j.reportId, contentOf(today, sscFacility), exec);
        await authorise(j.reportId);
        expect((await reportRow(j.reportId)).content.annex1.equipment[0]).toMatchObject({ machineCode: "SSC-01", calibrationDueOn: addDays(today, 60) });
      } finally {
        await db.execute(sql`alter table mnt_equipment_hold rename to mnt_equipment`);
      }
    });
  });
});
