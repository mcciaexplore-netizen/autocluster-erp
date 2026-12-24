/**
 * Demo data for Lab work (Module 6): made-up projects, each with a job card; a salt spray raw data sheet; test reports in every state
 * (draft, in review, reviewed, authorised, issued, amended); three samples (A, B and C) on one job; one machine whose calibration date
 * has passed; a feasibility form at each stage. Every company and person is made up. Run from loadModuleDemos (scripts/demo-modules.ts),
 * after the Projects demo.
 *
 * Safe to run again (see scripts/demo-kit.ts): each demo job, enquiry and its forms are found by the title of the enquiry and added only when
 * missing (the old check, "does any job card exist", skipped everything on a database with even one job card). The report numbering, each
 * form's document-control line and each machine's ID are filled only while empty; a test is added only when its name is not on the list.
 *
 * The report number choices are set here as a DEMO choice so the demo reports can be numbered. A real database leaves them empty
 * until ACDRI decides (Settings > Lab work), and the screens say so. The same goes for the form numbers typed below: made up.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import type { DB } from "../db/client";
import "../db/flow-hooks";
import { decideFlow } from "../db/flow-writer";
import { saveFormControl, saveNumbering, saveTemplate, saveTest } from "../db/lab-settings-writer";
import { approveFeasibility, checkFeasibility, openFeasibility, saveFeasibility } from "../db/lab-feasibility-writer";
import { approveJobCard, checkJobCard, openJobCard, saveJobCard } from "../db/lab-jobcard-writer";
import { approveSheet, checkSheet, createSheet, saveSheet } from "../db/lab-sheet-writer";
import { askReportEdit, createReport, issueReport, recordCalibrationReason, saveAmendment, saveReport, sendReportForReview } from "../db/lab-report-writer";
import { ensureLabDefaults } from "../db/lab-defaults";
import { createLead, moveLead } from "../db/lead-writer";
import { loadDirectory } from "../db/org-writer";
import { recordInward } from "../db/project-inward-writer";
import { changePlanDirect, endTest, startTest } from "../db/project-plan-writer";
import { saveFacilityMachine } from "../db/project-settings-writer";
import { openProject } from "../db/project-writer";
import * as s from "../db/schema";
import { packEquipment } from "../lib/lab/sheet";
import type { ReportContent } from "../lib/lab/types";
import { addDays, todayInIndia } from "../lib/tickets";
import { DemoRun, runFor } from "./demo-kit";

const userId = async (db: DB, name: string) => (await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, name)))[0]?.id ?? null;

interface Made {
  projectId: string;
  leadId: string;
  dept: string;
}

export async function loadLabDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  const poStage = (await db.select().from(s.crmStages).where(eq(s.crmStages.key, "receipt_of_po")))[0];
  const feasStage = (await db.select().from(s.crmStages).where(eq(s.crmStages.key, "feasibility")))[0];
  const kavita = await userId(db, "Kavita Rao");
  const rohan = await userId(db, "Rohan Deshpande");
  const sanjay = await userId(db, "Sanjay More");
  // Feasibility forms are filled in by Level 2 (Quotation), 4 or 5; the Execution team prepares job cards, sheets and reports.
  const neha = await userId(db, "Neha Kulkarni");
  const acdriMissing = kit.stateOf("crm:acdri-stages") === "would-add";
  if ((!poStage || !feasStage) && !acdriMissing) return void kit.skip("lab:all", "Lab work demo", "ACDRI's stages are missing");
  if (!kavita || !rohan || !sanjay || !neha) return void kit.skip("lab:all", "Lab work demo", "the demo users are missing");
  const today = todayInIndia();
  const dir = await loadDirectory(db);
  const head = (d: string) => dir.heads.get(d)?.[0] ?? null;
  const assistant = (d: string) => dir.assistants.get(d)?.find((u) => u !== head(d)) ?? dir.members.get(d)?.find((u) => u !== head(d) && u !== rohan) ?? null;
  const agm = dir.agm[0];
  if (!head("ENV") || !head("RPL") || !assistant("ENV") || !assistant("RPL") || !agm) return void kit.skip("lab:all", "Lab work demo", "the demo departments have no head or assistant");

  // The module's own starting rows (forms, lists, templates): added the way the module adds them at first use. A dry run only looks.
  if (!kit.dryRun) await ensureLabDefaults(db);
  // A DEMO choice so the demo reports can be numbered. A real database leaves these empty until ACDRI decides (Settings > Lab work):
  // made only while none of them has been chosen, and never replacing one that has.
  const [cur] = await db.select().from(s.labSettings).where(eq(s.labSettings.id, 1));
  const numberingChosen = !!cur && !!((cur.reportScope ?? "").trim() || (cur.reportReset ?? "").trim() || (cur.placeOfIssue ?? "").trim());
  await kit.piece("lab:numbering", `report numbering choices (${numberingChosen ? "already chosen, left as they are" : "none chosen yet"})`, async () => numberingChosen, async () => {
    await saveNumbering(db, { reportPrefix: cur?.reportPrefix ?? "", reportPattern: cur?.reportPattern || "{prefix}/{dept}/{mm}{yy}/{seq4}", reportScope: "DEPARTMENT", reportReset: "MONTH", sampleRetentionMonths: cur?.sampleRetentionMonths ?? 1, placeOfIssue: "Pune" });
  });
  const control = (formNo: string) => ({ formNo, issueNo: "01", issueDate: addDays(today, -300), amendNo: "00", amendDate: "" });
  const forms = await db.select().from(s.labForms);
  for (const [key, no] of [["feasibility", "DEMO/F-10"], ["job_card", "DEMO/F-12"], ["report", "DEMO/F-11"]] as const) {
    const f = forms.find((x) => x.formKey === key);
    await kit.piece(`lab:form:${key}`, `document-control line of the ${key.replace("_", " ")} form`, async () => !!(f?.formNo ?? "").trim(), async () => {
      await saveFormControl(db, key, control(no));
    });
  }
  // The default report layout of the two labs, as db/manual/2026-12-lab-report-default-formats.sql sets it: made only where the lab has no
  // setting yet, and never replacing what somebody chose.
  for (const [dept, format] of [["RPL", "SAMPLE_WISE"], ["ENV", "CONSOLIDATED"]] as const) {
    await kit.piece(`lab:report-layout:${dept}`, `report layout of ${dept} (${format.toLowerCase().replace("_", "-")})`, async () => (await db.select().from(s.labDeptReportSettings).where(eq(s.labDeptReportSettings.deptCode, dept))).length > 0, async () => {
      await db.insert(s.labDeptReportSettings).values({ deptCode: dept, reportFormat: format }).onConflictDoNothing();
    });
  }
  const saltTpl = (await db.select().from(s.labTemplates).where(eq(s.labTemplates.code, "salt_spray")))[0];
  const generalTpl = (await db.select().from(s.labTemplates).where(eq(s.labTemplates.code, "general")))[0];
  if (saltTpl) {
    await kit.piece("lab:template:salt_spray", "document-control line of the salt spray data sheet", async () => !!(saltTpl.formNo ?? "").trim(), async () => {
      await saveTemplate(db, { id: saltTpl.id, name: saltTpl.name, deptCode: "ENV", isGeneral: false, control: control("DEMO/F-19"), definition: saltTpl.definition, active: true });
    });
  }
  const haveTests = new Set((await db.select({ d: s.labTests.deptCode, n: s.labTests.name }).from(s.labTests)).map((x) => `${x.d}|${x.n}`));
  for (const [dept, name, standard, tpl] of [["ENV", "Salt spray test", "ASTM B117", saltTpl], ["ENV", "Thermal shock test", "IEC 60068-2-14", generalTpl], ["RPL", "Compression set test", "ISO 815-1", generalTpl]] as const) {
    await kit.piece(`lab:test:${dept}:${name}`, `test "${name}" (${dept}) on the list`, async () => haveTests.has(`${dept}|${name}`), async () => {
      await saveTest(db, { deptCode: dept, name, standard, templateId: tpl?.id ?? null, active: true });
    });
  }

  // Machines: the salt spray chamber is in date, the thermal shock chamber's calibration date has passed. A machine that already has an ID is left alone.
  const facility = async (dept: string, name: string) => (await db.select().from(s.quoteFacilities).where(and(eq(s.quoteFacilities.deptCode, dept), eq(s.quoteFacilities.name, name))))[0];
  const salt = await facility("ENV", "Salt spray chamber");
  const shock = await facility("ENV", "Thermal shock chamber");
  for (const [f, code, due] of [[salt, "ENV-SS-01", 40], [shock, "ENV-TS-02", -12]] as const) {
    if (!f) continue;
    // The Projects demo of this same run may have just set this machine's ID and a date in the future: that value is the demo's own, so the
    // Lab demo moves the shock chamber's date to the one that has passed (its story needs it). A value set by anyone else is never touched.
    const justSetByDemo = kit.stateOf(`projects:machine:${code}`) === "added";
    await kit.piece(`lab:machine:${code}`, `machine ID ${code} on ${f.name}`, async () => !!(f.machineCode ?? "").trim() && !(justSetByDemo && due < 0), async () => {
      await saveFacilityMachine(db, f.id, { machineCode: code, calibrationDueOn: addDays(today, due) });
    });
  }

  const companies = await db.select().from(s.crmCompanies).where(isNull(s.crmCompanies.deletedAt)).orderBy(asc(s.crmCompanies.name));
  if (!companies.length && !kit.dryRun) return void kit.skip("lab:all", "Lab work demo", "there are no demo companies");
  const haveLeads = new Set((await db.select({ t: s.leads.title }).from(s.leads).where(isNull(s.leads.deletedAt))).map((x) => x.t));
  /** One demo job or enquiry with its forms: found by the title of its enquiry; the story is written only when no enquiry has that title. */
  const story = (title: string, write: () => Promise<void>) => kit.piece(`lab:${title}`, `"${title}"`, async () => haveLeads.has(title), write);
  let n = 4;
  const lead = async (title: string, dept: string, stageId: string, confirm: boolean) => {
    const c = companies[n++ % companies.length];
    const l = await createLead(db, { title, companyId: c.id, companyName: c.name, contactName: "Demo Contact", phone: "9000100991", email: "contact@demo-customer.example", deptCodes: [dept] });
    await moveLead(db, l.id, stageId, confirm ? { confirmation: { kind: "PO", note: `PO 46${String(2000 + n)} received by email` } } : {});
    return l.id;
  };
  /** A confirmed enquiry with a project, material in, a plan, and the test started and ended. */
  const job = async (title: string, dept: string, facilityId: string | undefined, ended: boolean): Promise<Made> => {
    const leadId = await lead(title, dept, poStage!.id, true);
    const { id: projectId } = await openProject(db, leadId, kavita);
    await recordInward(db, { projectId, receivedOn: addDays(today, -9), receivedBy: sanjay, note: "", items: [{ description: "Test samples", quantity: 3, unit: "nos", returnable: true }] }, sanjay, today);
    await changePlanDirect(db, { projectId, deptCode: dept }, { op: "ADD", facilityId: facilityId ?? null, activity: "Run the test", planDate: today, startsAt: "09:00", endsAt: "17:00" }, head(dept)!, "First plan for this project", today);
    await startTest(db, { projectId, deptCode: dept }, rohan);
    if (ended) await endTest(db, { projectId, deptCode: dept }, rohan);
    return { projectId, leadId, dept };
  };

  // Feasibility forms: one approved (on the first job's enquiry), one checked, one draft.
  const feasibilityInput = (dept: string, customerName: string, decision: string) => ({
    formDate: today,
    deptCode: dept,
    customerName,
    customerAddress: "Demo Industrial Estate, Pune",
    contactPerson: "Demo Contact",
    contactNumber: "9000100991",
    email: "contact@demo-customer.example",
    technicalRequirement: "Salt spray exposure of zinc plated fasteners for 96 hours.",
    isOutsourced: false,
    decision,
    rows: [
      { scopeOfWork: "Salt spray test, 96 hours", technicalRequirement: "Neutral salt spray, 5% sodium chloride", capabilityAvailable: "Yes", capabilityDetails: "Chamber 1 m³", capabilitySpecification: "Up to 1000 hours", specialRequirements: "None", drawingFileId: null },
      { scopeOfWork: "Rating of corrosion after the test", technicalRequirement: "White and red rust ratings", capabilityAvailable: "Yes", capabilityDetails: "Visual rating by a test engineer", capabilitySpecification: "", specialRequirements: "", drawingFileId: null },
    ],
  });
  const feas = async (leadId: string, dept: string, how: "draft" | "checked" | "approved") => {
    const lead = (await db.select().from(s.leads).where(eq(s.leads.id, leadId)))[0];
    const { id } = await openFeasibility(db, leadId, neha, dept);
    await saveFeasibility(db, id, feasibilityInput(dept, lead.companyName ?? "Demo customer", how === "draft" ? "" : "Feasible"), neha);
    if (how !== "draft") await checkFeasibility(db, id, assistant(dept)!);
    if (how === "approved") await approveFeasibility(db, id, head(dept)!);
    return id;
  };

  /** The job card: filled by the Execution team, checked by the Assistant Manager, approved by the head. */
  const card = async (m: Made, testName: string, how: "draft" | "approved") => {
    const { id } = await openJobCard(db, m.projectId, rohan);
    await saveJobCard(
      db,
      id,
      {
        cardDate: addDays(today, -9),
        testName,
        rows: [{ rowKey: "testing_requirement_date", yes: true, remark: "By email", manualDate: addDays(today, -30) }],
        materialSpec: [
          { label: "Material", value: "Mild steel, zinc plated" },
          { label: "Size", value: "M8 x 40" },
          { label: "Quantity", value: "3 samples" },
        ],
        files: [],
      },
      rohan,
    );
    if (how === "approved") {
      await checkJobCard(db, id, assistant(m.dept)!);
      await approveJobCard(db, id, head(m.dept)!);
    }
    return id;
  };
  /** A raw data sheet from the template, with a few readings (one is out of range: marked, not blocked). */
  const sheet = async (cardId: string, m: Made, templateId: string, testName: string, facilityId: string | undefined, how: "draft" | "approved") => {
    const { id } = await createSheet(db, cardId, templateId, testName, rohan);
    const isSalt = templateId === saltTpl?.id;
    // The new sheet starts with the job's own values (date, test name, customer, inward number...): keep them and add the typed ones.
    const seeded = (await db.select({ h: s.labSheets.headerValues }).from(s.labSheets).where(eq(s.labSheets.id, id)))[0]?.h ?? {};
    await saveSheet(
      db,
      id,
      {
        headerValues: { ...seeded, sample_description: "Zinc plated M8 bolts, three lots", equipment: facilityId ? packEquipment([facilityId]) : "", email_date: addDays(today, -30) },
        testValues: isSalt ? { salt_solution: "5% sodium chloride", exposure_period: "96 hours", support_method: "Racks at 20 degrees" } : { objective: "Measure the permanent deformation", acceptance_criteria: "As the customer's specification", test_condition: "Room temperature" },
        rows: isSalt
          ? {
              observations: [
                { test_hours: "24", observation: "No change", air_pressure: "15", tower_temp: "47", zone_temp: "35", collected_near: "1.5", collected_far: "1.4", specific_gravity: "1.031", ph: "6.9" },
                { test_hours: "48", observation: "White spots on one part", air_pressure: "15", tower_temp: "47", zone_temp: "38", collected_near: "1.6", collected_far: "1.5", specific_gravity: "1.031", ph: "6.9" },
              ],
              part_results: [
                { part_no: "P-01", after_24: "No rust", after_48: "White spots" },
                { part_no: "P-02", after_24: "No rust", after_48: "No rust" },
              ],
            }
          : { observations: [{ on: addDays(today, -7), start: "09:00", end: "17:00" }, { on: addDays(today, -6), start: "09:00", end: "13:30" }], annexure: [] },
      },
      rohan,
    );
    if (how === "approved") {
      await checkSheet(db, id, assistant(m.dept)!);
      await approveSheet(db, id, head(m.dept)!);
    }
    return id;
  };
  /** Fills the content of a draft report with made-up results. */
  const fill = async (reportId: string, testName: string, standard: string, extra: Partial<ReportContent> = {}) => {
    const [r] = await db.select().from(s.labReports).where(eq(s.labReports.id, reportId));
    const c: ReportContent = {
      ...r.content,
      reportDate: today,
      kindAttention: "Demo Contact",
      envCondition: "Ambient: 27 degrees C and 55% RH",
      testName,
      testStandard: standard,
      sampleCount: "1",
      conclusion: "The sample was tested as asked. The results are in the annexure.",
      placeOfIssue: "Pune",
      annex1: { ...r.content.annex1, testName, spec: [{ parameter: "Test duration", value: "96 hours" }, { parameter: "Salt solution", value: "5% sodium chloride" }], observation: "No red rust was seen up to the end of the test." },
      ...extra,
    };
    await saveReport(db, reportId, c, rohan);
  };
  const review = async (reportId: string, dept: string, upTo: "first" | "final") => {
    const { requestId } = await sendReportForReview(db, reportId, rohan, assistant(dept)); // Reviewed By: the department's Assistant Manager, never the tester (Issue #106)
    await decideFlow(db, requestId, assistant(dept)!, "APPROVE", "Checked the readings against the data sheet.");
    if (upTo === "final") await decideFlow(db, requestId, head(dept)!, "APPROVE", "Authorised.");
    return requestId;
  };


  await story("Demo enquiry: corrosion test of brackets (feasibility stage)", async () => {
    const feasOnly1 = await lead("Demo enquiry: corrosion test of brackets (feasibility stage)", "ENV", feasStage!.id, false);
    await feas(feasOnly1, "ENV", "draft");
  });
  await story("Demo enquiry: compression set of seals (feasibility stage)", async () => {
    const feasOnly2 = await lead("Demo enquiry: compression set of seals (feasibility stage)", "RPL", feasStage!.id, false);
    await feas(feasOnly2, "RPL", "checked");
  });

  // 1. Three samples on one job: A issued, B waiting for the Assistant Manager's review, C a draft.
  await story("Demo job: salt spray test of fasteners (three samples)", async () => {
    const j1 = await job("Demo job: salt spray test of fasteners (three samples)", "ENV", salt?.id, true);
    await feas(j1.leadId, "ENV", "approved");
    const c1 = await card(j1, "Salt spray test", "approved");
    const sh1 = saltTpl ? await sheet(c1, j1, saltTpl.id, "Salt spray test", salt?.id, "approved") : null;
    const repA = await createReport(db, c1, rohan, sh1);
    await fill(repA.id, "Salt spray test", "ASTM B117");
    await review(repA.id, "ENV", "final");
    await issueReport(db, repA.id, head("ENV")!); // only the head of the department issues (Issue #96)
    const repB = await createReport(db, c1, rohan, sh1);
    await fill(repB.id, "Salt spray test", "ASTM B117");
    await sendReportForReview(db, repB.id, rohan, assistant("ENV"));
    await createReport(db, c1, rohan, sh1);
  });

  // 2. A report that was reviewed and waits for the head's authorisation.
  await story("Demo job: salt spray test of painted panels", async () => {
    const j2 = await job("Demo job: salt spray test of painted panels", "ENV", salt?.id, true);
    const c2 = await card(j2, "Salt spray test", "approved");
    const sh2 = saltTpl ? await sheet(c2, j2, saltTpl.id, "Salt spray test", salt?.id, "approved") : null;
    const rep2 = await createReport(db, c2, rohan, sh2);
    await fill(rep2.id, "Salt spray test", "ASTM B117");
    await review(rep2.id, "ENV", "first");
  });

  // 3. Authorised, not yet issued: the thermal shock chamber's calibration date has passed, so the head recorded why it may go ahead.
  await story("Demo job: thermal shock test of a control box", async () => {
    const j3 = await job("Demo job: thermal shock test of a control box", "ENV", shock?.id, true);
    const c3 = await card(j3, "Thermal shock test", "approved");
    const sh3 = generalTpl ? await sheet(c3, j3, generalTpl.id, "Thermal shock test", shock?.id, "approved") : null;
    const rep3 = await createReport(db, c3, rohan, sh3);
    await fill(rep3.id, "Thermal shock test", "IEC 60068-2-14", { conclusion: "The control box worked normally after 50 cycles." });
    const { requestId: req3 } = await sendReportForReview(db, rep3.id, rohan, assistant("ENV"));
    await decideFlow(db, req3, assistant("ENV")!, "APPROVE", "Checked.");
    await recordCalibrationReason(db, rep3.id, head("ENV")!, "The chamber's own recorder was checked against a reference thermometer on the test day; the formal calibration visit is booked.");
    await decideFlow(db, req3, head("ENV")!, "APPROVE", "Authorised.");
  });

  // 4. Issued, then changed: Amendment 1 (the approved request, then the saved change).
  await story("Demo job: compression set test of gasket material", async () => {
    const j4 = await job("Demo job: compression set test of gasket material", "RPL", undefined, true);
    const c4 = await card(j4, "Compression set test", "approved");
    const sh4 = generalTpl ? await sheet(c4, j4, generalTpl.id, "Compression set test", undefined, "approved") : null;
    const rep4 = await createReport(db, c4, rohan, sh4);
    await fill(rep4.id, "Compression set test", "ISO 815-1", { conclusion: "The compression set was 18% after 22 hours at 70 degrees C." });
    await review(rep4.id, "RPL", "final");
    await issueReport(db, rep4.id, head("RPL")!); // only the head of the department issues (Issue #96)
    const req4 = (await askReportEdit(db, rep4.id, rohan, "The customer's PO number was written wrongly in the request reference.")).requestId;
    await decideFlow(db, req4, head("RPL")!, "APPROVE", "Agreed.");
    await decideFlow(db, req4, agm, "APPROVE", "Agreed.");
    const [r4] = await db.select().from(s.labReports).where(eq(s.labReports.id, rep4.id));
    await saveAmendment(db, rep4.id, { ...r4.content, requestRef: "Customer email with the corrected PO number" }, rohan);
  });

  // 5. A job still being tested: the job card and the data sheet are drafts, no report yet.
  await story("Demo job: salt spray test, still running", async () => {
    const j5 = await job("Demo job: salt spray test, still running", "ENV", salt?.id, false);
    const c5 = await card(j5, "Salt spray test", "draft");
    if (saltTpl) await sheet(c5, j5, saltTpl.id, "Salt spray test", salt?.id, "draft");
  });

  // An old issued report whose sample is past its keeping time (it shows in the list of samples due for disposal).
  await story("Demo job: compression set test of rubber seals (old)", async () => {
    const j6 = await job("Demo job: compression set test of rubber seals (old)", "RPL", undefined, true);
    const c6 = await card(j6, "Compression set test", "approved");
    const rep6 = await createReport(db, c6, rohan, null);
    await fill(rep6.id, "Compression set test", "ISO 815-1", { reportDate: addDays(today, -45) });
    await review(rep6.id, "RPL", "final");
    await issueReport(db, rep6.id, head("RPL")!); // only the head of the department issues (Issue #96)
  });
  log(kit.summary("Lab work", from));
}
