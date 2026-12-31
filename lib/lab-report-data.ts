/**
 * What the test report page, the Lab work home page, the project page's Lab work panel and Settings > Lab work read (Module 6).
 * Same rules as lib/lab-data.ts: the signed-in person is checked first, and a switched-off module refuses every loader.
 */
import "server-only";
import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { getDocSettings } from "@/db/documents-common";
import { nablOfReport } from "@/db/documents-nabl";
import { flowLineFor } from "@/db/flow-writer";
import { ensureLabDefaults } from "@/db/lab-defaults";
import { getLabSettings } from "@/db/lab-common";
import { allDeptReportSettings, companyLogoFileId, deptReportSettings, designationsOf, getReportLayout } from "@/db/lab-report-format";
import { inwardOf, leadParty } from "@/db/lab-links";
import { reportNumberNotice } from "@/db/lab-numbers";
import { mayIssueReport } from "@/db/lab-issuer";
import { reviewersOf } from "@/db/lab-reviewers";
import { defaultReviewer } from "@/lib/lab/reviewers";
import { calibrationProblemsOf, testDateOf } from "@/db/lab-report-writer";
import { labCalibrationRule } from "@/db/maintenance-lab-link";
import { taxInvoiceNumbersOf } from "@/db/invoicing-read";
import { loadDirectory } from "@/db/org-writer";
import {
  appUsers,
  departments,
  flowRequests,
  labFeasibility,
  labForms,
  labDeptReportSettings,
  labJobCards,
  labLists,
  labOutbox,
  labReportVersions,
  labReports,
  labSheets,
  labSignoffs,
  labTemplates,
  labTests,
  labUlrPrefixes,
  leads,
  projectDeliveries,
  projects,
  settings,
} from "@/db/schema";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { reportFormKey, SIGNOFF_DEFAULTS, SIGN_FORMS, type SignForm } from "@/lib/lab/forms";
import { reportNumberProblem, sampleLetter } from "@/lib/lab/numbers";
import { disposalDue, reportPageCount, retentionDueOn, shownStatus, withLayoutParts } from "@/lib/lab/report";
import { asLayoutChoice, DEFAULT_FORMAT, type FieldChoices, type ReportFormat } from "@/lib/lab/report-format";
import { normaliseReportContent } from "@/lib/lab/types";
import type { ReportView } from "@/lib/lab/views";
import { resolveApprovers } from "@/lib/org/approval-table";
import { moduleOn } from "@/lib/module-switches";
import { todayInIndia } from "@/lib/tickets";
import { controlOf, equipmentOptions, isUuid, orgHeader, signLines } from "@/lib/lab-data";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// ---- Test report ------------------------------------------------------------------------------------------------------------------------------------

export async function getReportPage(id: string, version?: string | null): Promise<ReportView | null> {
  await connection();
  const me = await need("lab.view");
  if (!isUuid(id)) return null;
  const [r] = await db.select().from(labReports).where(eq(labReports.id, id));
  if (!r) return null;
  const [card] = await db.select().from(labJobCards).where(eq(labJobCards.id, r.cardId));
  const [p] = await db.select().from(projects).where(eq(projects.id, card.projectId));
  const wanted = version && /^\d+$/.test(version) ? Number(version) : null;
  const [versions, org, facilities, siblings, outbox, [ulr], party, waiting, notice, deptSettings, sheets] = await Promise.all([
    db.select().from(labReportVersions).where(eq(labReportVersions.reportId, id)).orderBy(asc(labReportVersions.amendNo)),
    orgHeader(),
    equipmentOptions(testDateOf(r.content)),
    db.select({ id: labReports.id, number: labReports.number, status: labReports.status }).from(labReports).where(and(eq(labReports.cardId, r.cardId), ne(labReports.id, id))).orderBy(asc(labReports.sampleNo)),
    db.select().from(labOutbox).where(eq(labOutbox.reportId, id)).orderBy(desc(labOutbox.createdAt)),
    r.deptCode ? db.select().from(labUlrPrefixes).where(eq(labUlrPrefixes.deptCode, r.deptCode)) : Promise.resolve([] as { prefix: string }[]),
    leadParty(db, p.leadId),
    db.select().from(flowRequests).where(and(eq(flowRequests.subjectKind, "lab_report"), eq(flowRequests.subjectId, id), eq(flowRequests.status, "WAITING"))).orderBy(desc(flowRequests.requestedAt)),
    reportNumberNotice(db),
    deptReportSettings(db, r.deptCode),
    db.select({ s: labSheets, t: labTemplates.name }).from(labSheets).innerJoin(labTemplates, eq(labTemplates.id, labSheets.templateId)).where(eq(labSheets.cardId, r.cardId)).orderBy(asc(labSheets.createdAt)),
  ]);
  const shown = wanted !== null ? versions.find((v) => v.amendNo === wanted) : null;
  // A report saved before the new fields existed is read with them empty.
  const stored = normaliseReportContent(shown?.content ?? r.content);
  // The layout is the report's own choice, else its department's. The document-control details are those of the printed format (A or B);
  // an empty form number prints no Document No. line.
  const layoutChoice = asLayoutChoice(stored.layout);
  const layout = await getReportLayout(db, r.deptCode, layoutChoice);
  // A report made while its lab printed the other layout (or before the lab's layout was set) is shown in the layout it now prints in: the
  // results that layout prints are made from what the report holds (no annexure is added), nothing is removed, and what is stored stays as it was.
  const content = withLayoutParts(stored, layout.format, false);
  const control = await controlOf(reportFormKey(layout.format));
  const wait = waiting[0] ?? null;
  const fl = wait ? await flowLineFor(db, wait.id, me.id) : null;
  const flow = wait && fl ? { requestId: wait.id, kind: ((wait.payload as { kind?: string } | null)?.kind === "EDIT" ? "EDIT" : "REVIEW") as "REVIEW" | "EDIT", stage: fl.stage, waitingFor: fl.waitingFor, mine: fl.mine } : null;
  const stage = flow?.kind === "REVIEW" ? flow.stage : null;
  const [out] = await db.select({ d: projectDeliveries.deliveredOn }).from(projectDeliveries).where(eq(projectDeliveries.projectId, p.id)).orderBy(desc(projectDeliveries.deliveredOn)).limit(1);
  const liveInward = r.issuedAt ? null : await inwardOf(db, p.id);
  const problems = r.status === "DRAFT" || r.status === "IN_REVIEW" || r.status === "AMENDING" ? await calibrationProblemsOf(db, content) : [];
  const dir = await loadDirectory(db);
  const signs = await signLines(
    "report",
    [
      r.testedBy ? { userId: r.testedBy, name: r.testedByName, at: null } : null,
      r.reviewedBy ? { userId: r.reviewedBy, name: r.reviewedByName, at: r.reviewedAt } : null,
      r.authorisedBy ? { userId: r.authorisedBy, name: r.authorisedByName, at: r.authorisedAt } : null,
    ],
    r.deptCode,
  );
  const designations = await designationsOf(db, [r.testedBy, r.reviewedBy, r.authorisedBy]);
  // Who may be printed as "Reviewed By" (Issue #106): this department's Assistant Managers and head who hold the review right, never the person who tested it
  // (the person looking at the page is the one who will send it, so becomes the tester). The server checks the same list.
  const reviewerChoices = await reviewersOf(db, r.deptCode, [me.id, r.testedBy]);
  const reviewerPick = defaultReviewer(reviewerChoices);
  const people = [r.testedBy, r.reviewedBy, r.authorisedBy];
  const signed = signs.map((s, i) => ({ ...s, designation: (people[i] && designations.get(people[i]!)) || "" }));
  const mayPrepare = can(me, "lab.prepare", { dept: r.deptCode });
  const reqFinal = wait ? resolveApprovers(wait.finalTokens, { deptCode: r.deptCode }, dir).userIds.includes(me.id) : false;
  // While Maintenance is on and its policy is Warn or Block, that policy decides (Warn: a reason is recorded; Block: refused); otherwise Settings > Lab work does.
  const rule = await labCalibrationRule(db);
  const allowExpired = rule.labRulesOnly ? (await getLabSettings(db)).allowExpiredCalibration : rule.askReason;
  // Issue #96: only the head of the report's department, or its alternate authorised signatory, issues.
  const issuer = r.status === "AUTHORISED" && wanted === null ? await mayIssueReport(db, me.id, r.deptCode) : false;
  // Issue #97: the version printed, the issued version it replaces, and whether it was itself replaced.
  const printedNo = shown ? shown.amendNo : r.amendNo;
  const before = versions.filter((v) => v.amendNo < printedNo && v.issuedAt).at(-1);
  // While an amendment is being prepared, reviewed or waits to be issued, the PDF and the email are of the version the customer holds.
  const pdfVersion = shown ? shown.amendNo : r.status !== "ISSUED" && r.issuedAmendNo !== null ? r.issuedAmendNo : null;
  // Module 11: an issued version keeps what was true on the day it was issued; anything not issued is checked against the scope as it is now.
  const printedVersion = versions.find((v) => v.amendNo === printedNo);
  const issuedAlready = shown ? !!shown.issuedAt : r.status === "ISSUED";
  const nabl = issuedAlready ? (printedVersion?.nabl ?? null) : await nablOfReport(db, r.deptCode, content, layout.format);
  return {
    id,
    cardId: r.cardId,
    projectId: p.id,
    projectRef: p.ref,
    deptCode: r.deptCode,
    number: r.number,
    sampleLetter: sampleLetter(r.sampleNo),
    status: r.status,
    shownStatus: shownStatus(r.status, stage),
    amendNo: shown ? shown.amendNo : r.amendNo,
    content,
    inwardNo: r.issuedAt ? r.inwardNo ?? "" : liveInward?.numbers ?? r.inwardNo ?? "",
    invoiceNos: (await moduleOn("invoicing")) ? (await taxInvoiceNumbersOf(db, p.id, p.quotationId)).join(", ") : "",
    materialIn: r.issuedAt ? r.inwardOn : liveInward?.firstOn ?? r.inwardOn,
    materialOut: r.issuedAt ? r.outwardOn : out?.d ?? r.outwardOn,
    pages: reportPageCount(content, layout.format),
    testedByName: r.testedByName,
    reviewerChoices,
    reviewerDefault: reviewerChoices.some((p) => p.id === r.reviewedBy) ? r.reviewedBy : reviewerPick,
    signs: signed,
    calibrationProblems: problems,
    calibrationNote: r.calibrationNote,
    calibrationNoteBy: r.calibrationNoteBy,
    calibrationNoteFor: r.calibrationNoteFor,
    allowExpiredCalibration: allowExpired,
    maintenanceBlock: rule.block,
    org,
    control,
    versions: versions.map((v) => ({ amendNo: v.amendNo, reason: v.reason, byName: v.byName, at: v.at.toISOString(), issuedAt: iso(v.issuedAt), supersededAt: iso(v.supersededAt) })),
    viewingVersion: shown ? shown.amendNo : null,
    issuedAmendNo: r.issuedAmendNo,
    pdfVersion,
    notIssued: shown ? !shown.issuedAt : r.status !== "ISSUED",
    pdfNotIssued: shown ? !shown.issuedAt : r.issuedAmendNo === null,
    replaces: printedNo > 0 && before ? { amendNo: before.amendNo, issuedOn: before.issuedAt ? todayInIndia(before.issuedAt) : null } : null,
    supersededOn: shown?.supersededAt ? todayInIndia(shown.supersededAt) : null,
    nabl,
    nablMarkFileId: nabl?.covered ? (await getDocSettings(db)).nablMarkFileId : null,
    flow,
    outbox: outbox.map((o) => ({ id: o.id, toEmail: o.toEmail, subject: o.subject, body: o.body, status: o.status, createdAt: o.createdAt.toISOString(), amendNo: o.amendNo })),
    retentionOn: content.reportDate ? retentionDueOn(content.reportDate, (await getLabSettings(db)).sampleRetentionMonths) : null,
    disposedAt: iso(r.disposedAt),
    disposalNote: r.disposalNote,
    issuedAt: iso(r.issuedAt),
    facilities,
    ulrPrefix: ulr?.prefix ?? "",
    siblings,
    layout,
    deptFormat: deptSettings.format,
    layoutChoice,
    sheets: sheets.map((x) => ({ id: x.s.id, testName: x.s.testName, template: x.t, status: x.s.status })),
    issuedOn: r.issuedAt ? todayInIndia(r.issuedAt) : null,
    customerEmail: party?.email ?? "",
    numberNotice: notice,
    can: {
      chooseLayout: r.status === "DRAFT" && mayPrepare && wanted === null,
      edit: r.status === "DRAFT" && mayPrepare,
      send: (r.status === "DRAFT" || r.status === "AMENDING") && mayPrepare && wanted === null,
      amend: r.status === "AMENDING" && mayPrepare,
      askEdit: (r.status === "AUTHORISED" || r.status === "ISSUED") && mayPrepare && !flow,
      issue: issuer,
      // The email always goes with the version the customer holds, also while an amendment is under way.
      mail: r.issuedAmendNo !== null && wanted === null && can(me, "lab.send", { dept: r.deptCode }),
      cancel: r.status === "DRAFT" && mayPrepare,
      dispose: can(me, "lab.authorise", { dept: r.deptCode }) && !r.disposedAt && (r.status === "AUTHORISED" || r.status === "ISSUED" || r.issuedAmendNo !== null),
      pdf: shown ? !!shown.issuedAt : r.issuedAmendNo !== null,
      // Row 9: the authoriser, when a machine has no valid date (an amendment is authorised again, so the same goes for it).
      calibrationReason: allowExpired && r.status === "IN_REVIEW" && reqFinal && problems.length > 0,
      withdraw: !!wait && wait.requestedBy === me.id,
    },
  };
}

// ---- The Lab work home page ------------------------------------------------------------------------------------------------------------------

export interface LabHome {
  feasibility: { id: string; leadNo: string; customer: string; deptCode: string | null; status: string; decision: string; formDate: string }[];
  cards: { id: string; projectRef: string; customer: string; deptCode: string | null; testName: string; status: string; reworkNo: number }[];
  sheets: { id: string; projectRef: string; testName: string; template: string; status: string }[];
  reports: { id: string; number: string; customer: string; testName: string; status: string; shown: string; reportDate: string | null }[];
  due: { id: string; number: string; customer: string; deptCode: string | null; reportDate: string; dueOn: string; overdueDays: number }[];
  retentionMonths: number;
  numberNotice: string | null;
  can: { dispose: boolean };
}

export async function getLabHome(): Promise<LabHome> {
  await connection();
  const me = await need("lab.view");
  await ensureLabDefaults(db);
  const s = await getLabSettings(db);
  const today = todayInIndia();
  const [feas, cards, sheets, reports, kept] = await Promise.all([
    db.select({ f: labFeasibility, leadNo: leads.leadNo }).from(labFeasibility).innerJoin(leads, eq(leads.id, labFeasibility.leadId)).orderBy(sql`${labFeasibility.status} = 'APPROVED'`, desc(labFeasibility.createdAt)).limit(200),
    db.select({ c: labJobCards, ref: projects.ref, dept: projects.deptCode, customer: leads.companyName }).from(labJobCards).innerJoin(projects, eq(projects.id, labJobCards.projectId)).innerJoin(leads, eq(leads.id, projects.leadId)).orderBy(sql`${labJobCards.status} = 'APPROVED'`, desc(labJobCards.createdAt)).limit(200),
    db.select({ s: labSheets, t: labTemplates.name, ref: projects.ref }).from(labSheets).innerJoin(labTemplates, eq(labTemplates.id, labSheets.templateId)).innerJoin(labJobCards, eq(labJobCards.id, labSheets.cardId)).innerJoin(projects, eq(projects.id, labJobCards.projectId)).orderBy(sql`${labSheets.status} = 'APPROVED'`, desc(labSheets.createdAt)).limit(200),
    db.select().from(labReports).orderBy(sql`${labReports.status} in ('ISSUED', 'CANCELLED')`, desc(labReports.createdAt)).limit(200),
    // Every report whose sample is still kept, however old: the alert must not depend on what the list shows.
    db.select().from(labReports).where(isNull(labReports.disposedAt)),
  ]);
  const flowStages = new Map(
    (await db.select({ s: flowRequests.subjectId, stage: flowRequests.stage, payload: flowRequests.payload }).from(flowRequests).where(and(eq(flowRequests.subjectKind, "lab_report"), eq(flowRequests.status, "WAITING"))))
      .filter((f) => (f.payload as { kind?: string } | null)?.kind !== "EDIT")
      .map((f) => [f.s ?? "", f.stage]),
  );
  const due = kept
    .filter((r) => disposalDue(r.content.reportDate, s.sampleRetentionMonths, today, !!r.disposedAt) && (r.status === "AUTHORISED" || r.status === "ISSUED" || r.status === "AMENDING" || r.issuedAmendNo !== null))
    .map((r) => {
      const dueOn = retentionDueOn(r.content.reportDate!, s.sampleRetentionMonths);
      return { id: r.id, number: r.number, customer: r.content.customerName, deptCode: r.deptCode, reportDate: r.content.reportDate!, dueOn, overdueDays: Math.max(0, Math.round((Date.parse(today) - Date.parse(dueOn)) / 86_400_000)) };
    })
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return {
    feasibility: feas.map((x) => ({ id: x.f.id, leadNo: x.leadNo, customer: x.f.customerName, deptCode: x.f.deptCode, status: x.f.status, decision: x.f.decision, formDate: x.f.formDate })),
    cards: cards.map((x) => ({ id: x.c.id, projectRef: x.ref, customer: x.customer, deptCode: x.dept, testName: x.c.testName, status: x.c.status, reworkNo: x.c.reworkNo })),
    sheets: sheets.map((x) => ({ id: x.s.id, projectRef: x.ref, testName: x.s.testName, template: x.t, status: x.s.status })),
    reports: reports.map((r) => ({ id: r.id, number: r.number, customer: r.content.customerName, testName: r.content.testName, status: r.status, shown: shownStatus(r.status, flowStages.get(r.id) ?? null), reportDate: r.content.reportDate })),
    due,
    retentionMonths: s.sampleRetentionMonths,
    numberNotice: await reportNumberNotice(db),
    can: { dispose: can(me, "lab.authorise") },
  };
}

// ---- The Lab work panel of the project page ------------------------------------------------------------------------------------------------

export interface LabPanel {
  card: { id: string; status: string; reworkNo: number; amendNo: number } | null;
  sheets: { id: string; testName: string; status: string }[];
  reports: { id: string; number: string; status: string; shown: string }[];
  /** Hints for the Execution team: the matching sheet is approved, so the project step may be ticked. Nothing is ticked automatically. */
  hints: { rawDataSheet: boolean; reportToCustomer: boolean };
  can: { open: boolean };
  numberNotice: string | null;
}

export async function getLabPanel(projectId: string): Promise<LabPanel | null> {
  const me = await need("lab.view");
  const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!p) return null;
  const [card] = await db.select().from(labJobCards).where(eq(labJobCards.projectId, projectId));
  const sheets = card ? await db.select().from(labSheets).where(eq(labSheets.cardId, card.id)).orderBy(asc(labSheets.createdAt)) : [];
  const reports = card ? await db.select().from(labReports).where(and(eq(labReports.cardId, card.id), ne(labReports.status, "CANCELLED"))).orderBy(asc(labReports.sampleNo)) : [];
  return {
    card: card ? { id: card.id, status: card.status, reworkNo: card.reworkNo, amendNo: card.amendNo } : null,
    sheets: sheets.map((s) => ({ id: s.id, testName: s.testName, status: s.status })),
    reports: reports.map((r) => ({ id: r.id, number: r.number, status: r.status, shown: shownStatus(r.status, null) })),
    hints: { rawDataSheet: sheets.length > 0 && sheets.every((s) => s.status === "APPROVED"), reportToCustomer: reports.length > 0 && reports.every((r) => r.status === "ISSUED" || r.issuedAmendNo !== null) },
    can: { open: can(me, "lab.prepare", { dept: p.deptCode }) },
    numberNotice: await reportNumberNotice(db),
  };
}

// ---- Settings > Lab work ----------------------------------------------------------------------------------------------------------------------------

export interface LabSettingsData {
  allowExpiredCalibration: boolean;
  numbering: { reportPrefix: string; fallbackPrefix: string; reportPattern: string; reportScope: string; reportReset: string; sampleRetentionMonths: number; placeOfIssue: string; notice: string | null };
  forms: { formKey: string; title: string; formNo: string; issueNo: string; issueDate: string; amendNo: string; amendDate: string }[];
  lists: { id: number; listKey: string; value: string; isActive: boolean }[];
  depts: { code: string; name: string }[];
  ulr: Record<string, string>;
  tests: { id: string; deptCode: string; name: string; standard: string; templateId: string | null; isActive: boolean }[];
  templates: { id: string; code: string | null; name: string; deptCode: string | null; isGeneral: boolean; formNo: string; issueNo: string; issueDate: string; amendNo: string; amendDate: string; isActive: boolean; definition: import("@/lib/lab/types").TemplateDefinition }[];
  signoffs: { formKey: SignForm; position: number; label: string; token: string; signatureFileId: string | null; holders: string }[];
  /** The report layout texts (Settings > Lab work > Report layout), what each falls back to, and each lab department's choices. */
  report: {
    orgName: string;
    supportLine: string;
    isoLine: string;
    phone: string;
    disclaimer: string;
    keepingText: string;
    sampleCondition: string;
    trfDateLabel: string;
    logoFileId: string | null;
    sealFileId: string | null;
    signSampleLeft: string;
    signSampleRight: string;
    signConsLeft: string;
    signConsRight: string;
    fallbackOrgName: string;
    fallbackIsoLine: string;
    /** Whether the institute's logo (Settings > Invoicing) exists: it prints at the top left while no logo is uploaded here. */
    fallbackLogo: boolean;
  };
  deptReport: { code: string; name: string; email: string; format: ReportFormat; choices: FieldChoices }[];
  /** Issue #96: who issues each lab department's reports: its head(s), from Settings > Organisation, and the alternate signatory chosen here. */
  issuers: { code: string; name: string; heads: string; alternateId: string | null }[];
  /** Active people, for the alternate signatory list. */
  people: { id: string; name: string }[];
}

export async function getLabSettingsPage(): Promise<LabSettingsData> {
  await connection();
  await need("lab.settings");
  await ensureLabDefaults(db);
  const [s, forms, lists, depts, ulr, tests, templates, signs, [q], deptReports] = await Promise.all([
    getLabSettings(db),
    db.select().from(labForms),
    db.select().from(labLists).orderBy(asc(labLists.listKey), asc(labLists.sortOrder)),
    db.select({ code: departments.code, name: departments.name }).from(departments).where(and(eq(departments.isLab, true), eq(departments.isActive, true))).orderBy(asc(departments.sortOrder)),
    db.select().from(labUlrPrefixes),
    db.select().from(labTests).orderBy(asc(labTests.deptCode), asc(labTests.sortOrder), asc(labTests.name)),
    db.select().from(labTemplates).orderBy(asc(labTemplates.sortOrder), asc(labTemplates.name)),
    db.select().from(labSignoffs).orderBy(asc(labSignoffs.formKey), asc(labSignoffs.position)),
    db.select({ p: settings.quoteNumberPrefix, orgName: settings.orgName, iso: settings.quoteIsoLine }).from(settings).where(eq(settings.id, 1)),
    allDeptReportSettings(db),
  ]);
  const dir = await loadDirectory(db);
  const users = await db.select({ id: appUsers.id, n: appUsers.fullName, off: appUsers.deactivatedAt }).from(appUsers).orderBy(asc(appUsers.fullName));
  const names = new Map(users.map((u) => [u.id, u.n]));
  const alternates = new Map((await db.select({ code: labDeptReportSettings.deptCode, id: labDeptReportSettings.alternateSignatoryId }).from(labDeptReportSettings)).map((x) => [x.code, x.id]));
  const d = (x: string | null) => x ?? "";
  return {
    allowExpiredCalibration: s.allowExpiredCalibration,
    numbering: {
      reportPrefix: d(s.reportPrefix),
      fallbackPrefix: q?.p ?? "",
      reportPattern: s.reportPattern,
      reportScope: d(s.reportScope),
      reportReset: d(s.reportReset),
      sampleRetentionMonths: s.sampleRetentionMonths,
      placeOfIssue: d(s.placeOfIssue),
      notice: reportNumberProblem({ reportPrefix: s.reportPrefix, fallbackPrefix: q?.p ?? "", reportPattern: s.reportPattern, reportScope: s.reportScope, reportReset: s.reportReset }),
    },
    forms: forms.map((f) => ({ formKey: f.formKey, title: f.title, formNo: d(f.formNo), issueNo: d(f.issueNo), issueDate: d(f.issueDate), amendNo: d(f.amendNo), amendDate: d(f.amendDate) })),
    lists: lists.map((l) => ({ id: l.id, listKey: l.listKey, value: l.value, isActive: l.isActive })),
    depts,
    ulr: Object.fromEntries(ulr.map((u) => [u.deptCode, u.prefix])),
    tests: tests.map((t) => ({ id: t.id, deptCode: t.deptCode, name: t.name, standard: d(t.standard), templateId: t.templateId, isActive: t.isActive })),
    templates: templates.map((t) => ({ id: t.id, code: t.code, name: t.name, deptCode: t.deptCode, isGeneral: t.isGeneral, formNo: d(t.formNo), issueNo: d(t.issueNo), issueDate: d(t.issueDate), amendNo: d(t.amendNo), amendDate: d(t.amendDate), isActive: t.isActive, definition: t.definition })),
    report: {
      orgName: d(s.reportOrgName),
      supportLine: d(s.reportSupportLine),
      isoLine: d(s.reportIsoLine),
      phone: d(s.reportPhone),
      disclaimer: d(s.reportDisclaimer),
      keepingText: d(s.reportKeepingText),
      sampleCondition: d(s.reportSampleCondition),
      trfDateLabel: d(s.reportTrfDateLabel),
      logoFileId: s.reportLogoFileId,
      sealFileId: s.reportSealFileId,
      signSampleLeft: d(s.reportSignSampleLeft),
      signSampleRight: d(s.reportSignSampleRight),
      signConsLeft: d(s.reportSignConsLeft),
      signConsRight: d(s.reportSignConsRight),
      fallbackOrgName: q?.orgName ?? "",
      fallbackIsoLine: q?.iso ?? "",
      fallbackLogo: !!(await companyLogoFileId(db)),
    },
    issuers: depts.map((x) => ({ code: x.code, name: x.name, heads: (dir.heads.get(x.code) ?? []).map((id) => names.get(id) ?? "").filter(Boolean).join(", "), alternateId: alternates.get(x.code) ?? null })),
    people: users.filter((u) => !u.off).map((u) => ({ id: u.id, name: u.n })),
    deptReport: depts.map((x) => ({ code: x.code, name: x.name, email: deptReports[x.code]?.email ?? "", format: deptReports[x.code]?.format ?? DEFAULT_FORMAT, choices: deptReports[x.code]?.choices ?? {} })),
    signoffs: SIGN_FORMS.flatMap((form) => {
      const rows = signs.filter((x) => x.formKey === form);
      const list = rows.length ? rows : SIGNOFF_DEFAULTS[form].map((x) => ({ ...x, signatureFileId: null as string | null }));
      return list.map((x) => ({ formKey: form, position: x.position, label: x.label, token: x.token, signatureFileId: x.signatureFileId, holders: x.token ? resolveApprovers([x.token], {}, dir).userIds.map((id) => names.get(id) ?? "").filter(Boolean).join(" / ") : "" }));
    }),
  };
}

