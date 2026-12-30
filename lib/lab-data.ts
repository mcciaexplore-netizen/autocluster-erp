/**
 * What the Lab work screens read (Module 6): the signed-in person is checked first (a switched-off module has no permissions, so every
 * loader refuses), then each loader reads one form with what it links to (the enquiry, the quotation, the project, the facility list),
 * the document-control details and the sign-off lines from Settings > Lab work, and what this person may do with it.
 */
import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { activeLists } from "@/db/lab-feasibility-writer";
import { ensureLabDefaults } from "@/db/lab-defaults";
import { inwardOf, leadParty, linkedDatesOf, quotationNoOf } from "@/db/lab-links";
import { overlayOptions } from "@/db/maintenance-lab-link";
import { reportNumberNotice } from "@/db/lab-numbers";
import { headerSourcesFor } from "@/db/lab-sheet-writer";
import { loadDirectory } from "@/db/org-writer";
import {
  departments,
  files,
  labChanges,
  labFeasibility,
  labFeasibilityRows,
  labForms,
  labJobCardFiles,
  labJobCardRows,
  labJobCards,
  labReports,
  labSheetRows,
  labSheets,
  labSignoffs,
  labTemplates,
  labTests,
  projects,
  quoteFacilities,
} from "@/db/schema";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import type { CurrentUser } from "@/lib/auth/current-user";
import { emptyControl, SIGNOFF_DEFAULTS, type ControlDetails, type FormKey, type SignForm } from "@/lib/lab/forms";
import { viewRows, type StoredRow } from "@/lib/lab/jobcard";
import { equipmentIds } from "@/lib/lab/sheet";
import { resolveApprovers } from "@/lib/org/approval-table";
import { sheetOrg } from "@/lib/quotes-data";
import { signatureDataUrl } from "@/lib/quotes/signature";
import { todayInIndia } from "@/lib/tickets";
import type { ChangeView, EquipmentOption, FeasibilityView, JobCardView, OrgHeader, SheetView, SignView } from "@/lib/lab/views";

export const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// ---- Shared pieces -----------------------------------------------------------------------------------------------------------------------------

export async function orgHeader(): Promise<OrgHeader> {
  const o = await sheetOrg();
  return { isoLine: o.isoLine, orgName: o.orgName, letterhead: o.letterhead, website: o.website, registeredOffice: o.registeredOffice, cin: o.cin };
}

export async function controlOf(formKey: FormKey): Promise<ControlDetails> {
  await ensureLabDefaults(db);
  const [f] = await db.select().from(labForms).where(eq(labForms.formKey, formKey));
  return f ? { formNo: f.formNo, issueNo: f.issueNo, issueDate: f.issueDate, amendNo: f.amendNo, amendDate: f.amendDate } : emptyControl();
}

export interface SignActual {
  userId: string | null;
  name: string | null;
  at: Date | null;
}

/**
 * The signature lines of a form. A line shows the name of the person who really did it; their signature picture shows only when they
 * hold the role the line follows (Settings > Lab work) and a picture was uploaded: nobody's signature appears for somebody else.
 */
export async function signLines(form: SignForm, actual: (SignActual | null)[], deptCode: string | null): Promise<SignView[]> {
  const rows = await db.select().from(labSignoffs).where(eq(labSignoffs.formKey, form)).orderBy(asc(labSignoffs.position));
  const list = rows.length ? rows : SIGNOFF_DEFAULTS[form].map((d) => ({ ...d, signatureFileId: null as string | null }));
  const dir = await loadDirectory(db);
  const out: SignView[] = [];
  for (const [i, g] of list.entries()) {
    const a = actual[i] ?? null;
    let signature: string | null = null;
    if (a?.userId && g.token && g.signatureFileId) {
      const holders = resolveApprovers([g.token], { deptCode }, dir).userIds;
      if (holders.includes(a.userId)) signature = await signatureDataUrl(g.signatureFileId);
    }
    out.push({ label: g.label, name: a?.name ?? "", signature, at: iso(a?.at) });
  }
  return out;
}

export async function changesFor(kind: "lab_feasibility" | "lab_job_card" | "lab_sheet", id: string): Promise<ChangeView[]> {
  const rows = await db.select().from(labChanges).where(and(eq(labChanges.entityKind, kind), eq(labChanges.entityId, id))).orderBy(asc(labChanges.id));
  return rows.map((r) => ({ id: r.id, kind: r.kind === "REWORK" ? "REWORK" : "AMENDMENT", no: r.no, reason: r.reason, byName: r.byName, at: r.at.toISOString() }));
}

const docCan = (me: CurrentUser, dept: string | null, status: string, preparer: string | null, edit: Parameters<typeof can>[1], check: Parameters<typeof can>[1], approve: Parameters<typeof can>[1]) => ({
  edit: can(me, edit, { dept }),
  check: can(me, check, { dept }) && status === "DRAFT" && preparer !== me.id,
  approve: can(me, approve, { dept }) && status === "CHECKED",
  sendBack: (can(me, check, { dept }) || can(me, approve, { dept })) && status === "CHECKED",
});

async function fileRefs(ids: (string | null)[]): Promise<Map<string, { id: string; name: string }>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map();
  const rows = await db.select({ id: files.id, n: files.fileName }).from(files).where(inArray(files.id, list));
  return new Map(rows.map((r) => [r.id, { id: r.id, name: r.n }]));
}

/** The machines to pick from. While Maintenance is on, the machine ID and due date on the test date come from the machine register (maintenance-lab-link.ts). */
export async function equipmentOptions(testDate: string = todayInIndia(), alreadyPicked: string[] = []): Promise<EquipmentOption[]> {
  const rows = await db.select().from(quoteFacilities).where(eq(quoteFacilities.isActive, true)).orderBy(asc(quoteFacilities.deptCode), asc(quoteFacilities.sortOrder), asc(quoteFacilities.name));
  return overlayOptions(db, rows.map((f) => ({ id: f.id, name: f.name, machineCode: f.machineCode ?? "", calibrationDueOn: f.calibrationDueOn, deptCode: f.deptCode })), testDate, alreadyPicked);
}

const statusOf = (s: string) => (s === "APPROVED" ? "APPROVED" : s === "CHECKED" ? "CHECKED" : "DRAFT") as "DRAFT" | "CHECKED" | "APPROVED";

// ---- Feasibility form ----------------------------------------------------------------------------------------------------------------------

export async function getFeasibilityPage(id: string): Promise<FeasibilityView | null> {
  await connection();
  const me = await need("lab.view");
  if (!isUuid(id)) return null;
  const [f] = await db.select().from(labFeasibility).where(eq(labFeasibility.id, id));
  if (!f) return null;
  const [rows, lists, depts, party, project, control, org, changes] = await Promise.all([
    db.select().from(labFeasibilityRows).where(eq(labFeasibilityRows.formId, id)).orderBy(asc(labFeasibilityRows.sortOrder)),
    activeLists(db),
    db.select({ code: departments.code, name: departments.name }).from(departments).where(and(eq(departments.isLab, true), eq(departments.isActive, true))).orderBy(asc(departments.sortOrder)),
    leadParty(db, f.leadId),
    db.select().from(projects).where(eq(projects.leadId, f.leadId)),
    controlOf("feasibility"),
    orgHeader(),
    changesFor("lab_feasibility", id),
  ]);
  const drawings = await fileRefs(rows.map((r) => r.drawingFileId));
  const quotationNo = await quotationNoOf(db, f.leadId, project[0]?.quotationId);
  const signs = await signLines("feasibility", [f.checkedBy ? { userId: f.checkedBy, name: f.checkedByName, at: f.checkedAt } : null, f.approvedBy ? { userId: f.approvedBy, name: f.approvedByName, at: f.approvedAt } : null], f.deptCode);
  return {
    id,
    status: statusOf(f.status),
    amendNo: f.amendNo,
    preparedByName: f.preparedByName,
    checkedByName: f.checkedByName,
    checkedAt: iso(f.checkedAt),
    approvedByName: f.approvedByName,
    approvedAt: iso(f.approvedAt),
    leadId: f.leadId,
    leadNo: party?.leadNo ?? "",
    projectId: project[0]?.id ?? null,
    formDate: f.formDate,
    deptCode: f.deptCode,
    deptName: depts.find((d) => d.code === f.deptCode)?.name ?? f.deptCode ?? "",
    quotationNo,
    customerName: f.customerName,
    customerAddress: f.customerAddress,
    contactPerson: f.contactPerson,
    contactNumber: f.contactNumber,
    email: f.email,
    technicalRequirement: f.technicalRequirement,
    isOutsourced: f.isOutsourced,
    decision: f.decision,
    reason: f.reason,
    reasonNote: f.reasonNote,
    rows: rows.map((r) => ({ scopeOfWork: r.scopeOfWork, technicalRequirement: r.technicalRequirement, capabilityAvailable: r.capabilityAvailable, capabilityDetails: r.capabilityDetails, capabilitySpecification: r.capabilitySpecification, specialRequirements: r.specialRequirements, withVendor: r.withVendor, drawing: r.drawingFileId ? drawings.get(r.drawingFileId) ?? null : null })),
    lists,
    departments: depts,
    org,
    control,
    signs,
    changes,
    can: docCan(me, f.deptCode, f.status, f.preparedBy, "lab.feasibility", "lab.review", "lab.authorise"),
  };
}

/** The form of an enquiry, if there is one (for the CRM board and the enquiry page). */
export async function feasibilityOfLead(leadId: string): Promise<{ id: string; status: string; decision: string } | null> {
  const [f] = await db.select({ id: labFeasibility.id, status: labFeasibility.status, decision: labFeasibility.decision }).from(labFeasibility).where(eq(labFeasibility.leadId, leadId));
  return f ?? null;
}

// ---- Job card -------------------------------------------------------------------------------------------------------------------------------------

export async function getJobCardPage(id: string): Promise<JobCardView | null> {
  await connection();
  const me = await need("lab.view");
  if (!isUuid(id)) return null;
  const [c] = await db.select().from(labJobCards).where(eq(labJobCards.id, id));
  if (!c) return null;
  const [p] = await db.select().from(projects).where(eq(projects.id, c.projectId));
  if (!p) return null;
  const [rows, fileRows, party, links, inward, control, org, changes, sheets, reports, tests, templates, dir, notice] = await Promise.all([
    db.select().from(labJobCardRows).where(eq(labJobCardRows.cardId, id)),
    db.select().from(labJobCardFiles).where(eq(labJobCardFiles.cardId, id)).orderBy(asc(labJobCardFiles.sortOrder)),
    leadParty(db, p.leadId),
    linkedDatesOf(db, p),
    inwardOf(db, p.id),
    controlOf("job_card"),
    orgHeader(),
    changesFor("lab_job_card", id),
    db.select({ s: labSheets, t: labTemplates.name }).from(labSheets).innerJoin(labTemplates, eq(labTemplates.id, labSheets.templateId)).where(eq(labSheets.cardId, id)).orderBy(asc(labSheets.createdAt)),
    db.select().from(labReports).where(eq(labReports.cardId, id)).orderBy(asc(labReports.sampleNo)),
    p.deptCode ? db.select().from(labTests).where(and(eq(labTests.deptCode, p.deptCode), eq(labTests.isActive, true))).orderBy(asc(labTests.sortOrder), asc(labTests.name)) : Promise.resolve([]),
    db.select({ id: labTemplates.id, name: labTemplates.name }).from(labTemplates).where(eq(labTemplates.isActive, true)).orderBy(asc(labTemplates.sortOrder), asc(labTemplates.name)),
    loadDirectory(db),
    reportNumberNotice(db),
  ]);
  const stored = new Map<string, StoredRow>(rows.map((r) => [r.rowKey, { yes: r.yes, remark: r.remark, manualDate: r.manualDate }]));
  const names = await fileRefs(fileRows.map((f) => f.fileId));
  const quotationNo = await quotationNoOf(db, p.leadId, p.quotationId);
  const signs = await signLines("job_card", [c.checkedBy ? { userId: c.checkedBy, name: c.checkedByName, at: c.checkedAt } : null, c.approvedBy ? { userId: c.approvedBy, name: c.approvedByName, at: c.approvedAt } : null], p.deptCode);
  const base = docCan(me, p.deptCode, c.status, c.preparedBy, "lab.prepare", "lab.review", "lab.authorise");
  const isHead = !!p.deptCode && (dir.heads.get(p.deptCode) ?? []).includes(me.id);
  return {
    id,
    status: statusOf(c.status),
    amendNo: c.amendNo,
    preparedByName: c.preparedByName,
    checkedByName: c.checkedByName,
    checkedAt: iso(c.checkedAt),
    approvedByName: c.approvedByName,
    approvedAt: iso(c.approvedAt),
    projectId: p.id,
    projectRef: p.ref,
    projectOutsourced: p.isOutsourced,
    deptCode: p.deptCode,
    cardDate: c.cardDate,
    quotationNo,
    inwardNo: inward.numbers,
    customerName: party?.customerName ?? "",
    testName: c.testName,
    reportNo: reports.length ? reports.map((r) => r.number).join(", ") : c.reportBase ?? "",
    reworkNo: c.reworkNo,
    reworkRemarks: c.reworkRemarks,
    rows: viewRows(links, stored).map(({ def, ...r }) => ({ ...r, key: def.key, label: def.label, stage: def.stage, source: def.source })),
    materialSpec: c.materialSpec,
    files: fileRows.map((f) => ({ id: f.fileId, label: f.label, name: names.get(f.fileId)?.name ?? "File" })),
    tests: tests.map((t) => ({ name: t.name, standard: t.standard ?? "" })),
    sheets: sheets.map((s) => ({ id: s.s.id, testName: s.s.testName, template: s.t, status: s.s.status })),
    reports: reports.map((r) => ({ id: r.id, number: r.number, status: r.status })),
    org,
    control,
    signs,
    changes,
    can: { ...base, rework: isHead && c.status === "APPROVED", makeSheet: can(me, "lab.prepare", { dept: p.deptCode }), makeReport: can(me, "lab.prepare", { dept: p.deptCode }) },
    templates,
    numberNotice: notice,
  };
}

// ---- Data sheet --------------------------------------------------------------------------------------------------------------------------------------

export async function getSheetPage(id: string): Promise<SheetView | null> {
  await connection();
  const me = await need("lab.view");
  if (!isUuid(id)) return null;
  const [s] = await db.select().from(labSheets).where(eq(labSheets.id, id));
  if (!s) return null;
  const [tpl] = await db.select().from(labTemplates).where(eq(labTemplates.id, s.templateId));
  const [card] = await db.select().from(labJobCards).where(eq(labJobCards.id, s.cardId));
  const [p] = await db.select().from(projects).where(eq(projects.id, card.projectId));
  const links = await linkedDatesOf(db, p);
  const testDate = s.headerValues[tpl.definition.headerFields.find((f) => f.key === "start_date")?.key ?? "start_date"] ?? links.testStart ?? todayInIndia();
  const eqField = tpl.definition.headerFields.find((f) => f.type === "equipment");
  const picked = eqField ? equipmentIds(s.headerValues[eqField.key]) : [];
  const [rows, all, org, changes] = await Promise.all([
    db.select().from(labSheetRows).where(eq(labSheetRows.sheetId, id)).orderBy(asc(labSheetRows.tableKey), asc(labSheetRows.sortOrder)),
    equipmentOptions(testDate, picked),
    orgHeader(),
    changesFor("lab_sheet", id),
  ]);
  const byTable: Record<string, Record<string, string>[]> = {};
  for (const t of tpl.definition.tables) byTable[t.key] = [];
  for (const r of rows) (byTable[r.tableKey] ??= []).push(r.values);
  const equipment = picked.map((i) => all.find((a) => a.id === i)).filter((x): x is EquipmentOption => !!x);
  const signs = await signLines(
    "sheet",
    [s.testedBy ? { userId: s.testedBy, name: s.testedByName, at: null } : null, s.checkedBy ? { userId: s.checkedBy, name: s.checkedByName, at: s.checkedAt } : null, s.approvedBy ? { userId: s.approvedBy, name: s.approvedByName, at: s.approvedAt } : null],
    p.deptCode,
  );
  return {
    id,
    status: statusOf(s.status),
    amendNo: s.amendNo,
    checkedByName: s.checkedByName,
    checkedAt: iso(s.checkedAt),
    approvedByName: s.approvedByName,
    approvedAt: iso(s.approvedAt),
    cardId: s.cardId,
    projectId: p.id,
    projectRef: p.ref,
    deptCode: p.deptCode,
    testName: s.testName,
    templateName: tpl.name,
    definition: tpl.definition,
    headerValues: s.headerValues,
    testValues: s.testValues,
    rows: byTable,
    testedByName: s.testedByName,
    equipment,
    equipmentChoices: all.filter((a) => !p.deptCode || a.deptCode === p.deptCode || picked.includes(a.id)),
    testDate,
    org,
    // A data sheet has its own form number, typed on its template (Settings > Lab work).
    control: tpl.formNo || tpl.issueNo || tpl.issueDate || tpl.amendNo || tpl.amendDate ? { formNo: tpl.formNo, issueNo: tpl.issueNo, issueDate: tpl.issueDate, amendNo: tpl.amendNo, amendDate: tpl.amendDate } : emptyControl(),
    signs,
    changes,
    can: docCan(me, p.deptCode, s.status, s.testedBy, "lab.prepare", "lab.review", "lab.authorise"),
  };

}

/** Every header source a new sheet can take, for the "make a data sheet" box. */
export async function sheetStartInfo(cardId: string, testName: string) {
  return headerSourcesFor(db, cardId, testName);
}


