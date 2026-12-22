/**
 * Test reports (ACDRI/LAB/F-11): one report per sample, numbered with a letter per sample (e.g. PFX/RPL/0926/0727A, B, C).
 *
 *   Draft (Execution team prepares)  ->  Waiting for review (approval row 9: Execution team asks, the Assistant Manager reviews)
 *   ->  Reviewed  ->  Authorised (the HOD authorises)  ->  Issued (released to the customer; only now can the PDF be downloaded).
 *
 * After authorisation nothing can be edited except by asking (approval row 8: Execution team, then the HOD, then the AGM) with a reason;
 * the approved request opens the report for one amendment, and every version is kept ("Amendment 1, 2 ..."). Equipment whose calibration
 * due date is empty or before the test date blocks authorisation unless the authoriser records a reason (kept in History and printed as a
 * note). Samples are kept for the retention period after the report date; then somebody records their disposal.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { cleanReportContent, ContentError, missingForReview, photoIdsOf } from "@/lib/lab/content";
import { calibrationWarnings } from "@/lib/lab/calibration";
import { reportNumber } from "@/lib/lab/numbers";
import { checklistAnnexures, retentionDueOn, withLayoutParts } from "@/lib/lab/report";
import { asLayoutChoice, FORMAT_SHORT, reportFormatFor } from "@/lib/lab/report-format";
import { LIMIT } from "@/lib/lab/limits";
import { equipmentIds } from "@/lib/lab/sheet";
import { deptReportSettings } from "./lab-report-format";
import { methodOf, readSheet, testFromReading, trfFactsOf } from "./lab-report-sheet";
import { emptyObsTable, emptyReportContent, normaliseReportContent, type ReportContent, type ReportEquipment, type ReportTest } from "@/lib/lab/types";
import { formatDate } from "@/lib/format";
import { resolveApprovers } from "@/lib/org/approval-table";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { raiseFlow } from "./flow-writer";
import { checkLabFiles, getLabSettings, labLog, nameOf, needReason, REPORT_ENTITY, timeline } from "./lab-common";
import { inwardOf, leadParty, linkedDatesOf } from "./lab-links";
import { reportNumberNotice, takeReportBase } from "./lab-numbers";
import { blockedMessage } from "@/lib/maintenance/policy";
import { BLOCK_NO_REASON, labCalibrationRule, overlayFromRegister, refuseBlockedPicks } from "./maintenance-lab-link";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import {
  appUsers,
  flowRequests,
  flowSteps,
  labJobCards,
  labOutbox,
  labReportVersions,
  labReports,
  labSheets,
  labTemplates,
  labTests,
  labUlrPrefixes,
  projectDeliveries,
  projects,
  quoteFacilities,
  quotations,
  type FlowRequest,
  type LabReport,
} from "./schema";

export const REPORT_SUBJECT = "lab_report";
const link = (id: string) => `/lab/reports/${id}`;

const asContentError = (e: unknown): never => {
  if (e instanceof ContentError) throw new UserFacingError(e.message);
  throw e;
};

// ---- Equipment and calibration ----------------------------------------------------------------------------------------------------------

/**
 * Takes each machine's name, machine ID and calibration due date from the facility list again (a typed machine is left as it is).
 * While Maintenance (Module 9) is on and a test date is given, a machine that the register knows gets its machine ID and the due date in
 * force on the test date from the register instead (maintenance-lab-link.ts); with Maintenance off nothing of that happens.
 */
export async function refreshEquipment(tx: DB | Tx, list: ReportEquipment[], testDate?: string): Promise<ReportEquipment[]> {
  const ids = list.map((e) => e.facilityId).filter((x): x is string => !!x);
  if (!ids.length) return list;
  const rows = await tx.select().from(quoteFacilities).where(inArray(quoteFacilities.id, ids));
  const by = new Map(rows.map((r) => [r.id, r]));
  const fromFacilities = list.map((e) => {
    const f = e.facilityId ? by.get(e.facilityId) : null;
    return f ? { ...e, name: f.name, machineCode: f.machineCode ?? "", calibrationDueOn: f.calibrationDueOn } : e;
  });
  return testDate ? overlayFromRegister(tx, fromFacilities, testDate) : fromFacilities;
}

/** The day the test was done: Annexure 1's date, else the report date, else today. */
export const testDateOf = (c: ReportContent, today: string = todayInIndia()): string => c.annex1.date ?? c.reportDate ?? today;

export async function calibrationProblemsOf(tx: DB | Tx, c: ReportContent): Promise<string[]> {
  const live = await refreshEquipment(tx, c.annex1.equipment, testDateOf(c));
  const out = calibrationWarnings(live, testDateOf(c), formatDate);
  // The machines of each test of a sample-wise report are checked against the day that test was done.
  for (const t of c.tests ?? []) {
    const day = t.date ?? testDateOf(c);
    out.push(...calibrationWarnings(await refreshEquipment(tx, t.equipment, day), day, formatDate));
  }
  return [...new Set(out)];
}

/** The report with every machine (Annexure 1 and each test) read from the facility list again, each as of the day its test was done. */
export async function refreshContentEquipment(tx: DB | Tx, c: ReportContent): Promise<ReportContent> {
  const tests: ReportTest[] = [];
  for (const t of c.tests ?? []) tests.push({ ...t, equipment: await refreshEquipment(tx, t.equipment, t.date ?? testDateOf(c)) });
  return { ...c, annex1: { ...c.annex1, equipment: await refreshEquipment(tx, c.annex1.equipment, testDateOf(c)) }, ...(c.tests ? { tests } : {}) };
}

/**
 * Refuses when a report may not go ahead with a machine that has no valid calibration: Maintenance's policy decides while Maintenance is on
 * and the policy is Warn (a reason is recorded first) or Block (refused); otherwise Settings > Lab work decides, exactly as before.
 * `problems` empty: the reason box is being used before any problem has been worked out.
 */
async function refuseIfNotAllowed(tx: DB | Tx, problems: string[], prefix: string) {
  const rule = await labCalibrationRule(tx);
  if (rule.block) throw new UserFacingError(problems.length ? blockedMessage(problems) : BLOCK_NO_REASON);
  if (rule.labRulesOnly && !(await getLabSettings(tx)).allowExpiredCalibration) {
    throw new UserFacingError(problems.length ? `${prefix}: ${problems.join(" ")} ${CALIBRATION_NOT_ALLOWED}` : CALIBRATION_NOT_ALLOWED);
  }
}

/** Said when Settings > Lab work does not allow authorising with an expired calibration (the switch is off). */
export const CALIBRATION_NOT_ALLOWED = "Authorising with an expired calibration is switched off in Settings > Lab work. Put the machine's calibration date right first (Settings > Projects, machine list).";

// ---- Making a report ----------------------------------------------------------------------------------------------------------------------

async function seedContent(tx: Tx, cardId: string, sheetId: string | null, sampleNo: number): Promise<ReportContent> {
  const [card] = await tx.select().from(labJobCards).where(eq(labJobCards.id, cardId));
  const [p] = await tx.select().from(projects).where(eq(projects.id, card.projectId));
  const party = await leadParty(tx, p.leadId);
  const [q] = p.quotationId ? await tx.select().from(quotations).where(eq(quotations.id, p.quotationId)) : [];
  const links = await linkedDatesOf(tx, p);
  const settings = await getLabSettings(tx);
  const [sheet] = sheetId ? await tx.select().from(labSheets).where(eq(labSheets.id, sheetId)) : [];
  const testName = sheet?.testName ?? card.testName;
  const [test] = p.deptCode && testName ? await tx.select().from(labTests).where(and(eq(labTests.deptCode, p.deptCode), eq(labTests.name, testName))) : [];
  const [ulr] = p.deptCode ? await tx.select().from(labUlrPrefixes).where(eq(labUlrPrefixes.deptCode, p.deptCode)) : [];
  let equipment: ReportEquipment[] = [];
  if (sheet) {
    const [tpl] = await tx.select().from(labTemplates).where(eq(labTemplates.id, sheet.templateId));
    const field = tpl?.definition.headerFields.find((f) => f.type === "equipment");
    const ids = field ? equipmentIds(sheet.headerValues[field.key]) : [];
    equipment = await refreshEquipment(tx, ids.map((facilityId) => ({ facilityId, name: "", machineCode: "", calibrationDueOn: null, details: "" })), links.testStart ?? todayInIndia());
  }
  const dept = await deptReportSettings(tx, p.deptCode);
  const trf = await trfFactsOf(tx, p.leadId);
  const reading = sheetId ? await readSheet(tx, sheetId) : null;
  const method = test?.standard ?? "";
  const sample = reading?.sampleDescription || trf.descriptions[sampleNo - 1] || trf.descriptions[0] || "";
  const sampleLayout = dept.format === "SAMPLE_WISE";
  return {
    ...emptyReportContent(),
    sampleDescription: sample,
    testRequested: trf.tests.join(", ") || testName,
    preConditioning: trf.preConditioning,
    sampleCondition: settings.reportSampleCondition ?? "",
    tests: sampleLayout && testName ? [reading ? testFromReading(reading, method, equipment) : { ...emptyReportTestFor(testName, method, links.testStart), equipment }] : [],
    ulrNo: ulr?.prefix ?? "",
    customerName: party?.customerName ?? "",
    customerAddress: party?.address ?? "",
    kindAttention: q?.kindAttention ?? party?.contactPerson ?? "",
    // The sample-wise form shows the request form's date; the consolidated form shows the customer's own reference (the quotation's email).
    requestRef: sampleLayout ? "" : (q?.refEmailSubject ?? ""),
    requestDate: sampleLayout ? trf.date : (q?.refEmailDate ?? null),
    testName,
    testStandard: test?.standard ?? "",
    sampleCount: "1",
    placeOfIssue: settings.placeOfIssue ?? "",
    annex1: { date: links.testStart, testName, equipment, spec: [], setupPhotos: [], observation: "", table: !sampleLayout && reading ? reading.table : emptyObsTable() },
    annexures: sampleLayout ? [] : checklistAnnexures(),
  };
}

const emptyReportTestFor = (name: string, method: string, date: string | null): ReportTest => ({ name, method, date, equipment: [], settings: [], table: { columns: [], rows: [] }, sheetId: null });

/** The figures of one data sheet of the job, for a test box of the report (the person chooses the sheet on the report). */
export async function readReportSheet(db: DB, reportId: string, sheetId: string): Promise<ReportTest> {
  const [r] = await db.select().from(labReports).where(eq(labReports.id, reportId));
  if (!r) throw new UserFacingError("This test report could not be found.");
  const [s] = await db.select({ id: labSheets.id }).from(labSheets).where(and(eq(labSheets.id, sheetId), eq(labSheets.cardId, r.cardId)));
  if (!s) throw new UserFacingError("This data sheet does not belong to this job.");
  const reading = await readSheet(db, sheetId);
  if (!reading) throw new UserFacingError("This data sheet could not be found.");
  const equipment = await refreshEquipment(db, reading.equipmentIds.map((facilityId) => ({ facilityId, name: "", machineCode: "", calibrationDueOn: null, details: "" })));
  return testFromReading(reading, await methodOf(db, r.deptCode, reading.name), equipment);
}

/** Makes the next sample's report of a job card: its number is the card's base number and the next letter. Refuses until numbering is set up. */
export async function createReport(db: DB, cardId: string, userId: string, sheetId?: string | null): Promise<{ id: string; number: string }> {
  const notice = await reportNumberNotice(db);
  if (notice) throw new UserFacingError(notice);
  return db.transaction(async (tx) => {
    const [card] = await tx.select().from(labJobCards).where(eq(labJobCards.id, cardId)).for("update");
    if (!card) throw new UserFacingError("This job card could not be found.");
    const [p] = await tx.select().from(projects).where(eq(projects.id, card.projectId));
    if (p.status === "CANCELLED") throw new UserFacingError("This project was cancelled, so it has no test reports.");
    if (sheetId) {
      const [s] = await tx.select({ id: labSheets.id }).from(labSheets).where(and(eq(labSheets.id, sheetId), eq(labSheets.cardId, cardId)));
      if (!s) throw new UserFacingError("This data sheet does not belong to this job.");
    }
    const base = await takeReportBase(tx, cardId, p.deptCode, todayInIndia());
    // A cancelled report keeps its letter: a number is never reused.
    const [last] = await tx.select({ n: labReports.sampleNo }).from(labReports).where(eq(labReports.cardId, cardId)).orderBy(desc(labReports.sampleNo)).limit(1);
    const sampleNo = (last?.n ?? 0) + 1;
    if (sampleNo > LIMIT.samples) throw new UserFacingError(`A job can have up to ${LIMIT.samples} samples with a letter each.`);
    const number = reportNumber(base, sampleNo);
    const by = await nameOf(tx, userId);
    const content = await seedContent(tx, cardId, sheetId ?? null, sampleNo);
    const inward = await inwardOf(tx, p.id);
    const [r] = await tx
      .insert(labReports)
      .values({ cardId, deptCode: p.deptCode, sheetId: sheetId ?? null, number, reportBase: base, sampleNo, content, inwardNo: inward.numbers, inwardOn: inward.firstOn, testedBy: userId, testedByName: by, createdBy: userId })
      .returning();
    await labLog(tx, { type: REPORT_ENTITY, id: r.id }, "created", `${by} started test report ${number}.`);
    await timeline(tx, p.id, "REPORT", `Test report ${number} started by ${by}.`, { id: userId, name: by });
    return { id: r.id, number };
  });
}

// ---- Saving ----------------------------------------------------------------------------------------------------------------------------------

async function checkPhotos(tx: DB | Tx, c: ReportContent) {
  const ids = [...new Set(photoIdsOf(c))];
  if (!ids.length) return;
  const rows = await checkLabFiles(tx, ids, "A photo could not be found. Please upload it again.");
  if (rows.some((f) => !/^image\//.test(f.mime))) throw new UserFacingError("Photos must be pictures (JPG, PNG or similar).");
}

async function lockReport(tx: Tx, id: string): Promise<LabReport> {
  const [r] = await tx.select().from(labReports).where(eq(labReports.id, id)).for("update");
  if (!r) throw new UserFacingError("This test report could not be found.");
  return r;
}

/** Saves a draft. (A report that is authorised is not changed here: see askReportEdit and saveAmendment.) */
export async function saveReport(db: DB, id: string, raw: unknown, userId: string) {
  let content: ReportContent;
  try {
    content = cleanReportContent(raw);
  } catch (e) {
    return asContentError(e);
  }
  return db.transaction(async (tx) => {
    const r = await lockReport(tx, id);
    if (r.status !== "DRAFT") {
      throw new UserFacingError(r.status === "AMENDING" ? "Use \"Save the amendment\" for this report." : "This report is not a draft any more. After it is authorised, it can only be changed by asking for an amendment (the approval table, Test report edit).");
    }
    await checkPhotos(tx, content);
    // Under Maintenance's Block policy a machine added now must be in calibration on the test date (nothing is checked while Maintenance is off).
    const before = new Set(r.content.annex1.equipment.map((e) => e.facilityId));
    await refuseBlockedPicks(tx, content.annex1.equipment.map((e) => e.facilityId).filter((x): x is string => !!x && !before.has(x)), testDateOf(content));
    await tx.update(labReports).set({ content, updatedAt: new Date() }).where(eq(labReports.id, id));
    await labLog(tx, { type: REPORT_ENTITY, id }, "saved", `${await nameOf(tx, userId)} saved test report ${r.number}.`);
    return { id };
  });
}

/**
 * Chooses the layout one report prints in (empty: its department's layout). Only a draft: after it goes for review the layout stays as it is.
 * The report is saved with what is on the screen, and the parts the other layout needs are made from what it holds (see withLayoutParts).
 */
export async function chooseReportLayout(db: DB, id: string, choice: unknown, raw: unknown, userId: string) {
  const picked = asLayoutChoice(choice);
  let content: ReportContent;
  try {
    content = cleanReportContent(raw);
  } catch (e) {
    return asContentError(e);
  }
  return db.transaction(async (tx) => {
    const r = await lockReport(tx, id);
    if (r.status !== "DRAFT") throw new UserFacingError("The layout can be chosen while the report is a draft. After it goes for review it stays as it is.");
    const dept = await deptReportSettings(tx, r.deptCode);
    const next = reportFormatFor(dept, picked).format;
    const saved = withLayoutParts({ ...content, layout: picked }, next);
    await checkPhotos(tx, saved);
    await tx.update(labReports).set({ content: saved, updatedAt: new Date() }).where(eq(labReports.id, id));
    await labLog(tx, { type: REPORT_ENTITY, id }, "layout", `${await nameOf(tx, userId)} chose the ${picked ? FORMAT_SHORT[picked] : `department's (${FORMAT_SHORT[dept.format]})`} layout for test report ${r.number}.`);
    return { id, content: saved };
  });
}

// ---- Review and authorisation (approval row 9) -----------------------------------------------------------------------------------------

/**
 * The Execution team sends a draft for review. The Assistant Manager reviews, then the HOD authorises (the approval table says who).
 * The person printed as "Reviewed By" is picked here (MOM, Issue #52); left empty, it is whoever entered the results (the person who made the
 * report). The person who gives the review approval in the approval flow is unchanged and is not the same thing.
 */
export async function sendReportForReview(db: DB, id: string, userId: string, reviewerUserId?: string | null) {
  return db.transaction(async (tx) => {
    const r = await lockReport(tx, id);
    if (r.status !== "DRAFT") throw new UserFacingError("Only a draft goes for review.");
    const reviewerId = reviewerUserId || r.testedBy || userId;
    const [reviewer] = await tx.select({ id: appUsers.id, name: appUsers.fullName, off: appUsers.deactivatedAt }).from(appUsers).where(eq(appUsers.id, reviewerId));
    if (!reviewer || (reviewer.off && reviewerId !== r.testedBy)) throw new UserFacingError("Please choose who reviewed the report.");
    const dept = await deptReportSettings(tx, r.deptCode);
    const own = normaliseReportContent(r.content);
    const shape = reportFormatFor(dept, asLayoutChoice(own.layout)); // the layout this report prints in, not only its department's
    const missing = missingForReview(own, shape.format, shape.choices);
    if (missing.length) throw new UserFacingError(`Please fill in ${missing.length > 1 ? `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)}` : missing[0]} before sending the report for review.`);
    const content: ReportContent = await refreshContentEquipment(tx, r.content);
    const by = await nameOf(tx, userId);
    const req = await raiseFlow(tx, {
      ruleKey: "final_report_review",
      subjectKind: REPORT_SUBJECT,
      subjectId: id,
      subjectLabel: `Test report ${r.number}`,
      link: link(id),
      deptCode: r.deptCode,
      summary: `Final review of test report ${r.number}`,
      reason: `Test report ${r.number} is ready for review.`,
      payload: { kind: "REVIEW" },
      requestedBy: userId,
    });
    await tx.update(labReports).set({ status: "IN_REVIEW", content, reviewRequestId: req.id, testedBy: userId, testedByName: by, reviewedBy: reviewer.id, reviewedByName: reviewer.name, reviewedAt: null, updatedAt: new Date() }).where(eq(labReports.id, id));
    await labLog(tx, { type: REPORT_ENTITY, id }, "sent for review", `${by} sent test report ${r.number} for review.`);
    return { requestId: req.id };
  });
}

/**
 * Before the final approval: equipment with no calibration due date, or one before the test date, needs a reason recorded by the
 * authoriser first (recordCalibrationReason). Registered as a flow hook (db/flow-hooks.ts).
 */
export async function reportBeforeFinal(tx: Tx, req: FlowRequest) {
  if ((req.payload as { kind?: string } | null)?.kind !== "REVIEW" || !req.subjectId) return;
  const [r] = await tx.select().from(labReports).where(eq(labReports.id, req.subjectId));
  if (!r) return;
  const problems = await calibrationProblemsOf(tx, r.content);
  if (!problems.length) return;
  await refuseIfNotAllowed(tx, problems, "Not authorised");
  if (!r.calibrationNote?.trim()) {
    throw new UserFacingError(`Not authorised yet: ${problems.join(" ")} Record why the report may go ahead first (the box on the report page), then authorise.`);
  }
}

/**
 * The authoriser records why a report may be authorised although a machine has no valid calibration date. Kept in History and printed as a
 * note. The same goes for an amendment that row 8 allowed (the person who approved the change finally records it, before the amendment is
 * saved): each amendment needs a reason of its own. Not possible when Settings > Lab work does not allow an expired calibration.
 */
export async function recordCalibrationReason(db: DB, id: string, userId: string, reason: string) {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const r = await lockReport(tx, id);
    const amending = r.status === "AMENDING";
    const requestId = amending ? r.editRequestId : r.status === "IN_REVIEW" ? r.reviewRequestId : null;
    if (!requestId) throw new UserFacingError("This report is not waiting for authorisation or open for an amendment.");
    await refuseIfNotAllowed(tx, [], "");
    const [req] = await tx.select().from(flowRequests).where(eq(flowRequests.id, requestId));
    const dir = await loadDirectory(tx);
    const mayDecide = req ? resolveApprovers(req.finalTokens, { deptCode: r.deptCode }, dir).userIds.includes(userId) : false;
    if (!mayDecide) throw new UserFacingError(amending ? "Only the person who approved the change records the reason." : "Only the person who authorises this report records the reason.");
    // An amendment's new content is only known when it is saved, so the check against the machines is made then (saveAmendment).
    const problems = amending ? [] : await calibrationProblemsOf(tx, r.content);
    if (!amending && !problems.length) throw new UserFacingError("Every machine on this report has a valid calibration date, so no reason is needed.");
    const by = await nameOf(tx, userId);
    const forNo = amending ? r.amendNo + 1 : r.amendNo;
    await tx.update(labReports).set({ calibrationNote: why, calibrationNoteBy: by, calibrationNoteFor: forNo }).where(eq(labReports.id, id));
    await labLog(
      tx,
      { type: REPORT_ENTITY, id },
      "calibration reason",
      amending ? `${by} recorded why amendment ${forNo} of test report ${r.number} may go ahead if a machine has no valid calibration date.` : `${by} recorded why test report ${r.number} may go ahead: ${problems.join(" ")}`,
      why,
    );
  });
}

async function approvers(tx: DB | Tx, requestId: string) {
  const steps = await tx.select().from(flowSteps).where(and(eq(flowSteps.requestId, requestId), eq(flowSteps.action, "APPROVE"))).orderBy(asc(flowSteps.id));
  return { first: steps.find((s) => s.stage === "FIRST") ?? null, last: steps.at(-1) ?? null };
}

/** The final approval arrived: row 9 authorises the report; row 8 opens it for one amendment. */
export async function applyReportApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const r = await lockReport(tx, req.subjectId);
  const kind = (req.payload as { kind?: string } | null)?.kind;
  if (kind === "EDIT") {
    await tx.update(labReports).set({ status: "AMENDING", editRequestId: req.id, updatedAt: new Date() }).where(eq(labReports.id, r.id));
    await labLog(tx, { type: REPORT_ENTITY, id: r.id }, "amendment allowed", `The request to change test report ${r.number} was approved. It is open for one amendment.`, req.reason);
    return;
  }
  const a = await approvers(tx, req.id);
  const reviewer = a.first ?? a.last;
  const content: ReportContent = await refreshContentEquipment(tx, r.content);
  const now = new Date();
  await tx
    .update(labReports)
    .set({
      status: "AUTHORISED",
      content,
      // The person picked when the report was sent for review stays "Reviewed By"; a report sent before that choice existed falls back to the first reviewer.
      reviewedBy: r.reviewedBy ?? reviewer?.userId ?? null,
      reviewedByName: r.reviewedBy ? r.reviewedByName : reviewer ? await nameOf(tx, reviewer.userId) : null,
      reviewedAt: reviewer?.at ?? now,
      authorisedBy: a.last?.userId ?? null,
      authorisedByName: a.last ? await nameOf(tx, a.last.userId) : null,
      authorisedAt: now,
      updatedAt: now,
    })
    .where(eq(labReports.id, r.id));
  await tx.insert(labReportVersions).values({ reportId: r.id, amendNo: r.amendNo, content, reason: "As authorised.", byName: a.last ? await nameOf(tx, a.last.userId) : "" });
  await labLog(tx, { type: REPORT_ENTITY, id: r.id }, "authorised", `Test report ${r.number} was authorised.`);
  const [card] = await tx.select().from(labJobCards).where(eq(labJobCards.id, r.cardId));
  if (card) await timeline(tx, card.projectId, "REPORT", `Test report ${r.number} authorised.`, { id: a.last?.userId ?? null, name: a.last ? await nameOf(tx, a.last.userId) : "System" });
}

/** A request ended without approval: a rejected review sends the draft back for changes; a refused edit leaves the report as it was. */
export async function reportRequestEnded(tx: Tx, req: FlowRequest, why: "rejected" | "withdrawn") {
  if (!req.subjectId) return;
  const [r] = await tx.select().from(labReports).where(eq(labReports.id, req.subjectId));
  if (!r) return;
  const kind = (req.payload as { kind?: string } | null)?.kind;
  const [last] = await tx.select().from(flowSteps).where(eq(flowSteps.requestId, req.id)).orderBy(desc(flowSteps.id)).limit(1);
  if (kind === "EDIT") {
    await labLog(tx, { type: REPORT_ENTITY, id: r.id }, "amendment refused", `The request to change test report ${r.number} was ${why}. The report stays as it is.`, last?.reason);
    return;
  }
  if (r.status === "IN_REVIEW") await tx.update(labReports).set({ status: "DRAFT", reviewRequestId: null, calibrationNote: null, calibrationNoteBy: null, calibrationNoteFor: null, updatedAt: new Date() }).where(eq(labReports.id, r.id));
  await labLog(tx, { type: REPORT_ENTITY, id: r.id }, why === "rejected" ? "review rejected" : "review withdrawn", `The review of test report ${r.number} was ${why}. It is a draft again.`, last?.reason);
}

// ---- Issue ------------------------------------------------------------------------------------------------------------------------------------

/** The authorised report is released to the customer: it is Issued, and only now can the PDF be downloaded. */
export async function issueReport(db: DB, id: string, userId: string) {
  return db.transaction(async (tx) => {
    const r = await lockReport(tx, id);
    if (r.status !== "AUTHORISED") throw new UserFacingError(r.status === "ISSUED" ? "This report is already issued." : "Only an authorised report is issued.");
    if (!r.content.reportDate) throw new UserFacingError("Please set the report date first.");
    const [card] = await tx.select().from(labJobCards).where(eq(labJobCards.id, r.cardId));
    const inward = await inwardOf(tx, card.projectId);
    const [out] = await tx.select({ d: projectDeliveries.deliveredOn }).from(projectDeliveries).where(eq(projectDeliveries.projectId, card.projectId)).orderBy(desc(projectDeliveries.deliveredOn)).limit(1);
    const by = await nameOf(tx, userId);
    await tx.update(labReports).set({ status: "ISSUED", issuedAt: new Date(), issuedBy: userId, issuedByName: by, inwardNo: inward.numbers, inwardOn: inward.firstOn, outwardOn: out?.d ?? null, updatedAt: new Date() }).where(eq(labReports.id, id));
    await labLog(tx, { type: REPORT_ENTITY, id }, "issued", `${by} issued test report ${r.number}.`);
    await timeline(tx, card.projectId, "REPORT", `Test report ${r.number} issued.`, { id: userId, name: by });
    return { number: r.number };
  });
}

// ---- Changing a report after authorisation (approval row 8) ---------------------------------------------------------------------------------

/** The Execution team asks to change an authorised or issued report, with a reason. The approval table decides who says yes. */
export async function askReportEdit(db: DB, id: string, userId: string, reason: string) {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const r = await lockReport(tx, id);
    if (r.status !== "AUTHORISED" && r.status !== "ISSUED") throw new UserFacingError(r.status === "AMENDING" ? "This report is already open for an amendment." : "Only an authorised or issued report needs an approved request to change it.");
    const req = await raiseFlow(tx, {
      ruleKey: "test_report_edit",
      subjectKind: REPORT_SUBJECT,
      subjectId: id,
      subjectLabel: `Test report ${r.number}`,
      link: link(id),
      deptCode: r.deptCode,
      summary: `Change test report ${r.number} (amendment ${r.amendNo + 1})`,
      reason: why,
      payload: { kind: "EDIT" },
      requestedBy: userId,
    });
    await labLog(tx, { type: REPORT_ENTITY, id }, "asked to change", `${await nameOf(tx, userId)} asked to change test report ${r.number}.`, why);
    return { requestId: req.id };
  });
}

/**
 * Saves the one amendment an approved request allows: a new version (Amendment 1, 2 ...), the earlier ones kept. The calibration check is
 * made again on the amended report (the machines' dates as they are now, the test date of the amended report): a machine with no valid
 * calibration date needs a reason recorded for this amendment first, or cannot go ahead at all when Settings > Lab work does not allow it.
 */
export async function saveAmendment(db: DB, id: string, raw: unknown, userId: string) {
  let typed: ReportContent;
  try {
    typed = cleanReportContent(raw);
  } catch (e) {
    return asContentError(e);
  }
  return db.transaction(async (tx) => {
    const r = await lockReport(tx, id);
    if (r.status !== "AMENDING") throw new UserFacingError("This report is not open for an amendment. Ask for one first (Test report edit).");
    await checkPhotos(tx, typed);
    const content: ReportContent = await refreshContentEquipment(tx, typed);
    const no = r.amendNo + 1;
    const problems = await calibrationProblemsOf(tx, content);
    if (problems.length) {
      await refuseIfNotAllowed(tx, problems, "Not saved");
      if (!r.calibrationNote?.trim() || r.calibrationNoteFor !== no) {
        throw new UserFacingError(`Not saved yet: ${problems.join(" ")} The person who approved the change records why the amendment may go ahead first (the box on the report page), then save the amendment again.`);
      }
    }
    const [req] = r.editRequestId ? await tx.select().from(flowRequests).where(eq(flowRequests.id, r.editRequestId)) : [];
    const by = await nameOf(tx, userId);
    await tx.insert(labReportVersions).values({ reportId: id, amendNo: no, content, reason: req?.reason ?? "", byName: by });
    // The note on the printed report belongs to the report as it stands: an amendment with every machine in date carries none.
    const note = problems.length ? {} : { calibrationNote: null, calibrationNoteBy: null, calibrationNoteFor: null };
    await tx
      .update(labReports)
      .set({ content, amendNo: no, status: r.issuedAt ? "ISSUED" : "AUTHORISED", editRequestId: null, updatedAt: new Date(), ...note })
      .where(eq(labReports.id, id));
    await labLog(tx, { type: REPORT_ENTITY, id }, "amended", `${by} saved amendment ${no} of test report ${r.number}. The earlier version is kept.`, req?.reason);
    return { amendNo: no };
  });
}

/** A draft that will not be used is cancelled, with a reason. Its number is not given out again. */
export async function cancelReport(db: DB, id: string, userId: string, reason: string) {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const r = await lockReport(tx, id);
    if (r.status !== "DRAFT") throw new UserFacingError("Only a draft report is cancelled.");
    await tx.update(labReports).set({ status: "CANCELLED", cancelReason: why, cancelledAt: new Date(), updatedAt: new Date() }).where(eq(labReports.id, id));
    await labLog(tx, { type: REPORT_ENTITY, id }, "cancelled", `${await nameOf(tx, userId)} cancelled test report ${r.number}. The number is not used again.`, why);
  });
}

export async function reportDept(db: DB, id: string): Promise<string | null | undefined> {
  const [r] = await db.select({ d: labReports.deptCode }).from(labReports).where(eq(labReports.id, id));
  return r ? r.d : undefined;
}

// ---- Sample retention ------------------------------------------------------------------------------------------------------------------

/** Somebody records that the sample was disposed of (or returned), with a note. */
export async function recordDisposal(db: DB, id: string, userId: string, note: string) {
  const n = String(note ?? "").trim();
  if (n.length > LIMIT.line) throw new UserFacingError(`Please keep the note under ${LIMIT.line} characters.`);
  return db.transaction(async (tx) => {
    const r = await lockReport(tx, id);
    if (r.status !== "AUTHORISED" && r.status !== "ISSUED" && r.status !== "AMENDING") throw new UserFacingError("Only the sample of an authorised or issued report is disposed of.");
    if (r.disposedAt) throw new UserFacingError("This sample is already recorded as disposed of.");
    const by = await nameOf(tx, userId);
    await tx.update(labReports).set({ disposedAt: new Date(), disposedByName: by, disposalNote: n || null }).where(eq(labReports.id, id));
    await labLog(tx, { type: REPORT_ENTITY, id }, "sample disposed", `${by} recorded that the sample of test report ${r.number} was disposed of.`, n || null);
  });
}

/**
 * Samples whose retention date has come and that are not recorded as disposed of: the department (its head, assistant managers and
 * members) is reminded, once per report. Run by the 15-minute job.
 */
export async function sendDisposalReminders(db: DB, now: Date = new Date()): Promise<{ reminded: number }> {
  const s = await getLabSettings(db);
  const today = todayInIndia(now);
  const open = await db
    .select()
    .from(labReports)
    .where(and(inArray(labReports.status, ["AUTHORISED", "ISSUED", "AMENDING"]), isNull(labReports.disposedAt), isNull(labReports.remindedAt)))
    .limit(300);
  let reminded = 0;
  const dir = await loadDirectory(db);
  for (const r of open) {
    const reportDate = r.content.reportDate;
    if (!reportDate || retentionDueOn(reportDate, s.sampleRetentionMonths) > today) continue;
    const done = await db.transaction(async (tx) => {
      const [c] = await tx.update(labReports).set({ remindedAt: now }).where(and(eq(labReports.id, r.id), isNull(labReports.remindedAt))).returning({ id: labReports.id });
      if (!c) return false;
      const people = new Set<string>([...(dir.heads.get(r.deptCode ?? "") ?? []), ...(dir.assistants.get(r.deptCode ?? "") ?? []), ...(dir.members.get(r.deptCode ?? "") ?? [])]);
      await sendNotices(
        tx,
        "lab",
        [...people].map((userId) => ({ userId, title: `Sample due for disposal: ${r.number}`, body: `The sample of test report ${r.number} has been kept for the retention period. Please dispose of it and record it.`, link: "/lab", key: `${r.id}:dispose` })),
      );
      return true;
    });
    if (done) reminded++;
  }
  return { reminded };
}

/** The retention date of a report, from its report date and the setting. */
export async function retentionDateOf(db: DB, r: Pick<LabReport, "content">): Promise<string | null> {
  const s = await getLabSettings(db);
  return r.content.reportDate ? retentionDueOn(r.content.reportDate, s.sampleRetentionMonths) : null;
}

// ---- The outbox (email is not connected yet) ----------------------------------------------------------------------------------------------

export interface MailInput {
  toEmail: string;
  subject: string;
  body: string;
}

/** Puts the email with an issued report in the outbox. It waits there: email is not connected, so the person previews it and downloads the PDF. */
export async function queueReportEmail(db: DB, id: string, userId: string, m: MailInput) {
  const to = String(m.toEmail ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 200) throw new UserFacingError("Please write a correct email address.");
  const subject = String(m.subject ?? "").trim();
  const body = String(m.body ?? "").trim();
  if (!subject || subject.length > 200) throw new UserFacingError("Please write a subject (under 200 characters).");
  if (!body || body.length > LIMIT.text) throw new UserFacingError(`Please write the message (under ${LIMIT.text} characters).`);
  return db.transaction(async (tx) => {
    const r = await lockReport(tx, id);
    if (r.status !== "ISSUED") throw new UserFacingError("Only an issued report is sent to the customer.");
    const [row] = await tx.insert(labOutbox).values({ reportId: id, toEmail: to, subject, body, createdBy: userId }).returning();
    await labLog(tx, { type: REPORT_ENTITY, id }, "email queued", `${await nameOf(tx, userId)} put the email with test report ${r.number} in the outbox (to ${to}).`);
    return { id: row.id };
  });
}


