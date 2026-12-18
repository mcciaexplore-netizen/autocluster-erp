import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { importSummaryLines, importWebsiteData } from "@/lib/website-import-run";
import { freshDemoData, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
afterAll(async () => {
  await pool.end();
});
const folder = path.join(__dirname, "fixtures", "website");
const NOW = new Date("2026-12-02T06:00:00Z");

describe.skipIf(skip)("website:import (database)", () => {
  const stored: string[] = [];
  const run = () =>
    importWebsiteData(db, { folder, csv: path.join(folder, "google-form.csv"), blobFolder: "local", now: NOW, upload: async (p) => void stored.push(p) });
  beforeAll(async () => {
    await freshDemoData(db);
  }, 120_000);

  it("imports enquiries (stage, department, details, attachment) and companies; a second run adds nothing", async () => {
    const first = await run();
    expect(first.enquiries).toEqual({ added: 7, already: 0, fromCsv: 1, fromBookings: 2, skippedRows: 0 });
    expect(first.attachments).toEqual({ added: 1, missing: 1, skippedNoStorage: 0 });
    expect(first.companies).toEqual({ added: 1, updated: 0, already: 0 });
    // Job openings: the demo already has "VMC Operator"; an inactive one comes in retired.
    expect(first.openings).toEqual({ added: 2, already: 1 });
    const jobs = await db.select().from(s.jobOpenings);
    expect(jobs.find((j) => j.title === "Lab Assistant — Environmental Lab")?.status).toBe("PUBLISHED");
    expect(jobs.find((j) => j.title === "Accounts Assistant")?.status).toBe("RETIRED");
    expect(first.laterPhase).toEqual([{ file: "halls.json", records: 2, when: "not imported: the halls are set up in the ERP (only their names are used for the bookings)" }]);
    expect(importSummaryLines(first)[0]).toBe("Enquiries: 7 added, 0 already in the ERP (including 2 hall bookings, as Venue hire enquiries) (1 from the Google Form).");

    const refs = ["AC-2026-AAAA11", "AC-2026-BBBB22", "AC-2026-CCCC33", "AC-2026-DDDD44"];
    const rows = await db
      .select({ ref: s.leads.websiteRef, id: s.leads.id, stage: s.crmStages.name, type: s.crmStages.type, source: s.crmSources.name, details: s.leads.websiteDetails, createdAt: s.leads.createdAt, topic: s.leads.websiteTopic, reason: s.crmLostReasons.name })
      .from(s.leads)
      .innerJoin(s.crmStages, eq(s.crmStages.id, s.leads.stageId))
      .innerJoin(s.crmSources, eq(s.crmSources.id, s.leads.sourceId))
      .leftJoin(s.crmLostReasons, eq(s.crmLostReasons.id, s.leads.lostReasonId))
      .where(inArray(s.leads.websiteRef, refs));
    const by = (ref: string) => rows.find((r) => r.ref === ref)!;
    expect(rows.every((r) => r.source === "Website")).toBe(true);
    expect(by("AC-2026-AAAA11")).toMatchObject({ stage: "Contacted", topic: "rubber-polymer-testing", details: { "Sample description": "EPDM gasket", "Standard / test": "ASTM D412", "Sample count": "5", "NABL scope required": true, "Type of company": "MSME" } });
    expect(by("AC-2026-AAAA11").createdAt.toISOString()).toBe("2026-11-18T05:30:00.000Z");
    expect(by("AC-2026-BBBB22").stage).toBe("Negotiation");
    expect(by("AC-2026-CCCC33")).toMatchObject({ type: "LOST", reason: "Spam" });
    const depts = await db.select({ leadId: s.leadDepartments.leadId, code: s.leadDepartments.deptCode }).from(s.leadDepartments).where(inArray(s.leadDepartments.leadId, rows.map((r) => r.id)));
    expect(depts.filter((d) => d.leadId === by("AC-2026-AAAA11").id).map((d) => d.code)).toEqual(["RPL"]);
    expect(depts.filter((d) => d.leadId === by("AC-2026-BBBB22").id).map((d) => d.code)).toEqual(["PPF"]);
    // Battery testing goes to EV, the sixth department.
    expect(depts.filter((d) => d.leadId === by("AC-2026-DDDD44").id).map((d) => d.code)).toEqual(["EV"]);
    const attached = await db.select({ label: s.leadFiles.label, name: s.files.fileName, kind: s.files.kind }).from(s.leadFiles).innerJoin(s.files, eq(s.files.id, s.leadFiles.fileId)).where(eq(s.leadFiles.leadId, by("AC-2026-AAAA11").id));
    expect(attached).toEqual([{ label: "Drawing / CAD file", name: "Gasket drawing.pdf", kind: "WEBSITE" }]);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatch(/^local\/website\/import-[0-9a-f]{16}\/Gasket-drawing.pdf$/);
    const [created] = await db.select({ message: s.leadEvents.message }).from(s.leadEvents).where(eq(s.leadEvents.leadId, by("AC-2026-AAAA11").id)).limit(1);
    expect(created.message).toBe("Created via website (imported, reference AC-2026-AAAA11)");
    expect((await db.select().from(s.gstCompanies).where(eq(s.gstCompanies.gstin, "27AAKCK1234M1Z9")))[0]).toMatchObject({ source: "website", legalName: "KALE ENGINEERING PRIVATE LIMITED" });

    const second = await run();
    expect(second.enquiries).toMatchObject({ added: 0, already: 7 });
    expect(second.openings).toEqual({ added: 0, already: 3 });
    expect(second.companies).toEqual({ added: 0, updated: 0, already: 1 });
    expect(stored).toHaveLength(1);
    expect(await db.select().from(s.leads).where(inArray(s.leads.websiteRef, refs))).toHaveLength(4);
  });

  it("old-website hall bookings come in as Venue hire enquiries, routed like new ones: paid is won, an abandoned hold is lost", async () => {
    const rows = await db
      .select({ ref: s.leads.websiteRef, title: s.leads.title, type: s.crmStages.type, topic: s.leads.websiteTopic, details: s.leads.websiteDetails, assignedTo: s.leads.assignedTo, company: s.leads.companyName })
      .from(s.leads)
      .innerJoin(s.crmStages, eq(s.crmStages.id, s.leads.stageId))
      .where(inArray(s.leads.websiteRef, ["HB-2026-ZZZZ99", "HB-2026-YYYY88"]));
    const by = (ref: string) => rows.find((r) => r.ref === ref)!;
    const [route] = await db.select().from(s.websiteRoutes).where(eq(s.websiteRoutes.serviceId, "venue-hire"));
    expect(rows.every((r) => r.topic === "venue-hire" && r.assignedTo === route.assigneeId)).toBe(true);
    expect(by("HB-2026-ZZZZ99")).toMatchObject({ type: "WON", company: "Pune Auto Expo LLP", title: "Hall booking: Exhibition Centre (Hall A + B), 2027-01-10 to 2027-01-11 (Auto Parts Expo)" });
    expect(by("HB-2026-ZZZZ99").details).toMatchObject({ Hall: "Exhibition Centre (Hall A + B)", "Dates blocked (with set-up)": "2027-01-09 to 2027-01-12", "Total (with GST)": "₹9,44,000", Paid: "₹9,44,000", "Booking status on the website": "Confirmed" });
    expect(by("HB-2026-YYYY88")).toMatchObject({ type: "LOST", company: "Amol Joshi" });
    expect(by("HB-2026-YYYY88").details).toMatchObject({ Hours: "10:00–13:00", Rate: "Half day", "Booking status on the website": "Waiting for payment" });
  });

  it("a dry run counts without saving; a missing folder is reported in plain words", async () => {
    const dry = await importWebsiteData(db, { folder: "/no/such/folder", blobFolder: "local", now: NOW, upload: null, dryRun: true });
    expect(dry.problems).toEqual(["No website data was found in /no/such/folder (expected a folder with db/enquiries.json and the like)."]);
    expect(importSummaryLines(dry, true)[0]).toBe("Enquiries: 0 would be added, 0 already in the ERP.");
  });
});
