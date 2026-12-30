/**
 * Demo data for Projects (Module 5): made-up projects on the Project board at every column, in-house and outsourced, with plans, material
 * received, challans (one late, one partly returned), a delivery, a project on hold, a cancelled one and one waiting to be cancelled, and
 * two plan-change requests (one ordinary, one special issue) waiting in My approvals. Every company, vendor and person here is made up.
 * Run from loadModuleDemos (scripts/demo-modules.ts), after the CRM and Quotations demos.
 *
 * Safe to run again (see scripts/demo-kit.ts): each demo project is found by the title of its enquiry and added only when missing (the old
 * check, "does anything exist in projects", skipped everything on a database that had even one project). The number settings and each
 * machine's ID are filled only while empty; a vendor is added only when no vendor has that name; nothing it did not make is changed.
 *
 * The numbers: a DEMO choice is made so the demo records can be numbered (Settings > Projects). A real database leaves the pattern choices
 * empty until ACDRI decides, and the screens say so.
 */
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import "../db/flow-hooks";
import { decideFlow } from "../db/flow-writer";
import { createLead, moveLead } from "../db/lead-writer";
import { loadDirectory } from "../db/org-writer";
import { recordInward } from "../db/project-inward-writer";
import { createChallanIn, createChallanOut } from "../db/project-challan-writer";
import { recordDelivery } from "../db/project-delivery-writer";
import { addPlanNote, askPlanChange, changePlanDirect, startTest } from "../db/project-plan-writer";
import { saveFacilityMachine, saveProjectNumbers } from "../db/project-settings-writer";
import { askProjectCancel, holdProject, markStepDone, openProject, orderedStepsOf, setProjectOutsourced, setPromiseDate } from "../db/project-writer";
import * as s from "../db/schema";
import { addDays, todayInIndia } from "../lib/tickets";
import { DemoRun, runFor } from "./demo-kit";

const userId = async (db: DB, name: string) => (await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, name)))[0]?.id ?? null;

/** Who marks a step done: a person holding the level that owns it (the head of the department for levels 4 to 6). */
const HEAD_OF: Record<string, string> = { ENV: "Suresh Nair", RPL: "Suresh Nair", RPT: "Meera Iyer", PPF: "Meera Iyer", MET: "Meera Iyer" };
const BY_LEVEL: Record<number, string> = { 1: "Kavita Rao", 2: "Neha Kulkarni", 3: "Neha Kulkarni", 7: "Sanjay More", 8: "Sanjay More", 9: "Arjun Mehta", 11: "Vikram Shah" };

interface Made {
  id: string;
  dept: string;
}

export async function loadProjectsDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  const stageRow = (await db.select().from(s.crmStages).where(eq(s.crmStages.key, "receipt_of_po")))[0];
  const people = Object.fromEntries(
    await Promise.all(["Kavita Rao", "Neha Kulkarni", "Meera Iyer", "Suresh Nair", "Rohan Deshpande", "Sanjay More", "Arjun Mehta", "Vikram Shah"].map(async (n) => [n, await userId(db, n)] as const)),
  ) as Record<string, string | null>;
  const acdriMissing = kit.stateOf("crm:acdri-stages") === "would-add";
  if ((!stageRow && !acdriMissing) || Object.values(people).some((v) => !v)) return void kit.skip("projects:all", "Projects demo", "the demo users or ACDRI's stages are missing");
  const P = people as Record<string, string>;
  const today = todayInIndia();

  // A DEMO choice so the demo records can be numbered. A real database leaves these empty until ACDRI decides (Settings > Projects):
  // it is made only while none of the choices has been made, and never replaces one that has.
  const [cur] = await db.select().from(s.projectSettings).where(eq(s.projectSettings.id, 1));
  const chosen = cur ? [cur.inwardScope, cur.inwardReset, cur.challanScope, cur.challanReset, cur.challanOutPattern, cur.challanInPattern, cur.deliveryPattern].filter((x) => (x ?? "").trim()).length : 0;
  await kit.piece("projects:numbers", `the number choices (${chosen ? "already chosen, left as they are" : "none chosen yet"})`, async () => chosen > 0, async () => {
    await saveProjectNumbers(db, {
      numberPrefix: "",
      inwardPattern: cur?.inwardPattern || "{prefix}/{dept}/{mm}{yy}/{seq}",
      inwardScope: "DEPARTMENT",
      inwardReset: "MONTH",
      challanOutPattern: "{prefix}/CH-OUT/{fy}/{seq3}",
      challanInPattern: "{prefix}/CH-IN/{fy}/{seq3}",
      deliveryPattern: "{prefix}/DC/{fy}/{seq3}",
      challanScope: "INSTITUTE",
      challanReset: "YEAR",
      feedbackLink: cur?.feedbackLink || "https://feedback.institute.example/form",
    });
  });

  // Made-up vendors (added only when no vendor has that name) and a few made-up machine IDs and calibration dates (a machine that already
  // has an ID is left alone; a real database leaves them empty until ACDRI gives them).
  const VENDORS = [
    { name: "Demo Anodising Works", phone: "020 0000 1101", email: "works@demo-anodising.example", address: "Plot 12, Demo Industrial Estate, Pune" },
    { name: "Kothrud Precision Coaters", phone: "020 0000 1102", email: "office@kothrud-coaters.example", address: "Shed 7, Demo Industrial Estate, Pune" },
  ];
  const haveVendors = new Set((await db.select({ n: s.vendors.name }).from(s.vendors)).map((x) => x.n.trim().toLowerCase()));
  for (const v of VENDORS) {
    await kit.piece(`projects:vendor:${v.name}`, `vendor ${v.name}`, async () => haveVendors.has(v.name.toLowerCase()), async () => {
      await db.insert(s.vendors).values(v);
    });
  }
  const facility = async (dept: string, name: string) => (await db.select().from(s.quoteFacilities).where(and(eq(s.quoteFacilities.deptCode, dept), eq(s.quoteFacilities.name, name))))[0];
  const salt = await facility("ENV", "Salt spray chamber");
  const shock = await facility("ENV", "Thermal shock chamber");
  const sla = await facility("RPT", "SLA printer");
  const sls = await facility("RPT", "SLS printer");
  for (const [f, code, due] of [[salt, "ENV-SS-01", 21], [shock, "ENV-TS-02", 120], [sla, "RPT-SLA-01", 200]] as const) {
    if (!f) continue;
    await kit.piece(`projects:machine:${code}`, `machine ID ${code} on ${f.name}`, async () => !!(f.machineCode ?? "").trim(), async () => {
      await saveFacilityMachine(db, f.id, { machineCode: code, calibrationDueOn: addDays(today, due) });
    });
  }
  const vendor = async (name: string) => (await db.select({ id: s.vendors.id }).from(s.vendors).where(sql`lower(${s.vendors.name}) like ${`${name.toLowerCase()}%`}`).orderBy(asc(s.vendors.createdAt)).limit(1))[0]?.id;

  const companies = await db.select().from(s.crmCompanies).where(isNull(s.crmCompanies.deletedAt)).orderBy(asc(s.crmCompanies.name));
  if (!companies.length && !kit.dryRun) return void kit.skip("projects:all", "Projects demo", "there are no demo companies");
  const haveTitles = new Set((await db.select({ t: s.leads.title }).from(s.projects).innerJoin(s.leads, eq(s.leads.id, s.projects.leadId))).map((x) => x.t));
  /** One demo project: found by the title of its enquiry; the story is written only when no project has that title. */
  const story = (title: string, write: () => Promise<void>) => kit.piece(`projects:${title}`, `project "${title}"`, async () => haveTitles.has(title), write);
  let n = 0;
  /** A new enquiry of one department, confirmed by a PO: the project opens. */
  const make = async (title: string, dept: string, opts: { outsourced?: boolean; promiseInDays?: number; byEmail?: boolean } = {}): Promise<Made> => {
    const c = companies[n++ % companies.length];
    const lead = await createLead(db, { title, companyId: c.id, companyName: c.name, contactName: "Demo Contact", phone: "9000100990", email: "contact@demo-customer.example", deptCodes: [dept] });
    await moveLead(db, lead.id, stageRow.id, { confirmation: opts.byEmail ? { kind: "EMAIL", note: "Email of the customer accepting the quotation" } : { kind: "PO", note: `PO 45${String(1000 + n)} received by email` } });
    const { id } = await openProject(db, lead.id, P["Kavita Rao"]);
    if (opts.outsourced) await setProjectOutsourced(db, id, true, P["Kavita Rao"], "The work is done by a vendor");
    if (opts.promiseInDays != null) await setPromiseDate(db, id, addDays(today, opts.promiseInDays), P["Neha Kulkarni"]);
    return { id, dept };
  };

  /** Marks every step before `key` (in board order) done, each by the person who owns it. */
  const doneBefore = async (m: Made, key: string | null) => {
    const [p] = await db.select().from(s.projects).where(eq(s.projects.id, m.id));
    for (const st of await orderedStepsOf(db, p)) {
      if (st.key === key) break;
      if (st.status === "DONE") continue;
      const lv = st.ownerLevel ?? 1;
      const who = lv >= 4 && lv <= 6 ? P[HEAD_OF[m.dept] ?? "Meera Iyer"] : P[BY_LEVEL[lv] ?? "Neha Kulkarni"];
      await markStepDone(db, m.id, st.stageId, who);
    }
  };
  const stageId = async (key: string) => (await db.select({ id: s.projectStages.id }).from(s.projectStages).where(eq(s.projectStages.key, key)))[0].id;
  const received = (m: Made, daysAgo: number, items: { description: string; quantity: number; unit: string; returnable: boolean }[]) =>
    recordInward(db, { projectId: m.id, receivedOn: addDays(today, -daysAgo), receivedBy: P["Sanjay More"], note: "", items }, P["Sanjay More"], today);
  const plan = async (m: Made, headName: string, facilityId: string | undefined, rows: { activity: string; inDays: number; from?: string; to?: string }[]) => {
    for (const r of rows) {
      await changePlanDirect(db, { projectId: m.id, deptCode: m.dept }, { op: "ADD", facilityId: facilityId ?? null, activity: r.activity, planDate: addDays(today, r.inDays), startsAt: r.from ?? "09:00", endsAt: r.to ?? "17:00" }, P[headName], "First plan for this project", today);
    }
    return (await db.select().from(s.projectPlans).where(and(eq(s.projectPlans.projectId, m.id), eq(s.projectPlans.deptCode, m.dept))))[0];
  };


  // 1. Material in: confirmed, the material has not come yet.
  await story("Salt spray test of 24 fuel-pump housings", async () => {
    await make("Salt spray test of 24 fuel-pump housings", "ENV", { promiseInDays: 21 });
  });

  // 2. Planning: material is in, the head is planning the tests.
  await story("Thermal shock test of lamp assemblies", async () => {
    const p2 = await make("Thermal shock test of lamp assemblies", "ENV", { promiseInDays: 16 });
    await received(p2, 3, [{ description: "Lamp assembly, sample set", quantity: 12, unit: "nos", returnable: true }, { description: "Mounting fixture", quantity: 2, unit: "nos", returnable: true }]);
    await plan(p2, "Suresh Nair", shock?.id, [{ activity: "Thermal shock, 200 cycles", inDays: 4 }, { activity: "Visual check after the cycles", inDays: 7, from: "10:00", to: "12:00" }]);
    await addPlanNote(db, p2.id, { heldOn: addDays(today, -1), note: "The customer asked for the test in the first week of next month. We offered the date above; they will confirm by email.", emailId: null }, P["Suresh Nair"]);
    // The sales order was raised on the customer's PO before planning finished: a step done ahead of an earlier one (shows "Skipped ahead" on the timeline).
    await markStepDone(db, p2.id, await stageId("sales_order"), P["Neha Kulkarni"], "Sales order raised on the customer's PO");
  });

  // 3. Execution, test started: the plan is locked and a special issue waits for approval.
  await story("Rapid prototype of 8 sensor brackets, two iterations", async () => {
    const p3 = await make("Rapid prototype of 8 sensor brackets, two iterations", "RPT", { promiseInDays: 9 });
    await received(p3, 6, [{ description: "CAD files and the master sample", quantity: 1, unit: "set", returnable: false }]);
    const plan3 = await plan(p3, "Meera Iyer", sla?.id, [{ activity: "Print, iteration one", inDays: 0, from: "09:00", to: "15:00" }, { activity: "Print, iteration two", inDays: 2 }]);
    await doneBefore(p3, "execution");
    await startTest(db, { planId: plan3.id }, P["Rohan Deshpande"]);
    const entry3 = (await db.select().from(s.projectPlanEntries).where(and(eq(s.projectPlanEntries.planId, plan3.id), eq(s.projectPlanEntries.activity, "Print, iteration two"))))[0];
    await askPlanChange(db, { planId: plan3.id }, { op: "MOVE", entryId: entry3.id, planDate: addDays(today, 4) }, P["Rohan Deshpande"], "The printer needs a resin change after iteration one", today);
  });

  // 4. Execution, not started: the Execution team asked for an ordinary change (waiting for the head, then the AGM).
  await story("SLA housings for a diagnostic device", async () => {
    const p4 = await make("SLA housings for a diagnostic device", "RPT", { promiseInDays: 12, byEmail: true });
    await received(p4, 4, [{ description: "Housing drawings", quantity: 1, unit: "set", returnable: false }]);
    const plan4 = await plan(p4, "Meera Iyer", sls?.id, [{ activity: "Print and post-cure", inDays: 3 }, { activity: "Finishing and inspection", inDays: 5 }]);
    await doneBefore(p4, "execution");
    const entry4 = (await db.select().from(s.projectPlanEntries).where(eq(s.projectPlanEntries.planId, plan4.id)).orderBy(asc(s.projectPlanEntries.planDate)))[0];
    await askPlanChange(db, { planId: plan4.id }, { op: "MOVE", entryId: entry4.id, planDate: addDays(today, 5) }, P["Rohan Deshpande"], "The customer wants to be present at the print", today);
  });

  // 5. Invoice: the work is done, waiting for the sales order and invoice.
  await story("Tensile and hardness tests of rubber seals", async () => {
    const p5 = await make("Tensile and hardness tests of rubber seals", "RPL", { promiseInDays: 2 });
    await received(p5, 14, [{ description: "Rubber seal, test pieces", quantity: 30, unit: "nos", returnable: false }]);
    await doneBefore(p5, "sales_order");
  });

  // 6. Material out: invoiced, the report and the delivery are next.
  await story("Compression set test of gasket material", async () => {
    const p6 = await make("Compression set test of gasket material", "RPL", { promiseInDays: -1 });
    await received(p6, 18, [{ description: "Gasket material, strips", quantity: 20, unit: "nos", returnable: false }]);
    await doneBefore(p6, "report_to_customer");
  });

  // 7. Payment: delivered, payment follow-up is next.
  await story("Dust and water ingress test of a control box", async () => {
    const p7 = await make("Dust and water ingress test of a control box", "ENV", { promiseInDays: -10 });
    await received(p7, 25, [{ description: "Control box with fixtures", quantity: 3, unit: "nos", returnable: true }]);
    await doneBefore(p7, "material_out");
    await recordDelivery(db, { projectId: p7.id, deliveredOn: addDays(today, -6), sentBy: P["Sanjay More"], itemsNote: "Control box and fixtures, returned after the test", note: "Handed over at the gate" }, P["Sanjay More"], today);
  });

  // 8. Customer feedback: everything is done except the customer's feedback.
  await story("Prototype machining of 5 aluminium plates", async () => {
    const p8 = await make("Prototype machining of 5 aluminium plates", "PPF", { promiseInDays: -20 });
    await received(p8, 40, [{ description: "Aluminium plate blanks", quantity: 5, unit: "nos", returnable: false }]);
    await doneBefore(p8, "material_out");
    await recordDelivery(db, { projectId: p8.id, deliveredOn: addDays(today, -15), sentBy: P["Sanjay More"], itemsNote: "Five machined plates", note: "" }, P["Sanjay More"], today);
    await doneBefore(p8, "customer_feedback");
  });

  // 9. Outsourced, in Execution: the vendor has the items and they are late.
  await story("Anodising of 60 machined plates", async () => {
    const p9 = await make("Anodising of 60 machined plates", "PPF", { outsourced: true, promiseInDays: 8 });
    await received(p9, 9, [{ description: "Machined plates", quantity: 60, unit: "nos", returnable: true }]);
    await doneBefore(p9, "os_material_dispatch");
    await createChallanOut(db, { projectId: p9.id, vendorId: (await vendor("Demo Anodising"))!, challanDate: addDays(today, -8), purpose: "Hard anodising, 25 micron", noOrderReason: "Demo job made before Purchase", expectedReturnOn: addDays(today, -3), note: "Packed in two crates", items: [{ description: "Machined plates", quantity: 60, unit: "nos" }] }, P["Sanjay More"], today);
  });

  // 10. Outsourced, partly returned: waiting for the rest and the GRN.
  await story("Coating of 25 gauges", async () => {
    const p10 = await make("Coating of 25 gauges", "MET", { outsourced: true, promiseInDays: 6 });
    await received(p10, 12, [{ description: "Gauges", quantity: 25, unit: "nos", returnable: true }]);
    await doneBefore(p10, "os_material_dispatch");
    const out10 = await createChallanOut(db, { projectId: p10.id, vendorId: (await vendor("Kothrud"))!, challanDate: addDays(today, -9), purpose: "Hard chrome coating", noOrderReason: "Demo job made before Purchase", expectedReturnOn: addDays(today, 3), note: "", items: [{ description: "Gauges", quantity: 25, unit: "nos" }, { description: "Gauge holders", quantity: 5, unit: "nos" }] }, P["Sanjay More"], today);
    const lines10 = await db.select().from(s.projectChallanItems).where(eq(s.projectChallanItems.challanId, out10.id)).orderBy(asc(s.projectChallanItems.sortOrder));
    await createChallanIn(db, { outChallanId: out10.id, challanDate: addDays(today, -2), note: "First lot back", items: [{ outItemId: lines10[0].id, quantity: 15 }] }, P["Sanjay More"], today);
    await markStepDone(db, p10.id, await stageId("os_work_at_vendor"), P["Arjun Mehta"], "Coating finished at the vendor");
  });

  // 11. On hold (a marker: the card stays where it was).
  await story("Xenon weathering of dashboard samples", async () => {
    const p11 = await make("Xenon weathering of dashboard samples", "ENV", { promiseInDays: 30 });
    await received(p11, 2, [{ description: "Dashboard samples", quantity: 8, unit: "nos", returnable: true }]);
    await holdProject(db, p11.id, P["Neha Kulkarni"], "Waiting for the customer's revised test standard");
  });

  // 12. Cancelled through the approval table (row 4): the head asked, the AGM and the MD approved.
  await story("Vibration test of a battery pack", async () => {
    const p12 = await make("Vibration test of a battery pack", "RPT", { promiseInDays: 15 });
    const dir = await loadDirectory(db);
    const ask12 = await askProjectCancel(db, p12.id, P["Meera Iyer"], "The customer withdrew the order");
    await decideFlow(db, ask12.requestId, dir.agm[0], "APPROVE", "The customer confirmed by email.");
    await decideFlow(db, ask12.requestId, dir.md[0], "APPROVE", "Agreed.");
  });

  // 13. Waiting to be cancelled: the request is with the AGM (shows in My approvals).
  await story("Surface roughness checks of 40 shafts", async () => {
    const p13 = await make("Surface roughness checks of 40 shafts", "MET", { promiseInDays: 10 });
    await askProjectCancel(db, p13.id, P["Meera Iyer"], "The customer may withdraw the order after a price discussion");
  });

  // Enquiries the CRM demo already confirmed get their projects too: it opens projects for enquiries this loader did not make, so only on a database just emptied.
  if (kit.fresh && !kit.dryRun) {
    const confirmed = await db.select({ id: s.leads.id }).from(s.leads).where(and(isNull(s.leads.deletedAt), isNotNull(s.leads.confirmedAt)));
    let backfilled = 0;
    for (const l of confirmed) if ((await openProject(db, l.id, P["Kavita Rao"])).created) backfilled++;
    if (backfilled) log(`Projects: ${backfilled} earlier confirmed enquiries got their projects.`);
  }
  log(kit.summary("Projects", from));
}
