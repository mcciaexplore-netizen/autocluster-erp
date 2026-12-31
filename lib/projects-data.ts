/**
 * Read-only queries for the Projects module (Module 5): the Project board, one project's page (steps, timeline, plans, material in, challans,
 * delivery), the plan day view, the inward register, the challan list and print sheet, and Settings > Projects. Every function checks who is
 * signed in first (need): hiding a button is never enough. Everyone who can see projects sees prices and costs (none are shown here).
 */
import "server-only";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { partsOfLead, type FeasibilityPart } from "@/db/crm-outsource-writer";
import { mayAsk } from "@/db/flow-writer";
import { loadDirectory } from "@/db/org-writer";
import { actorOf, AUTO_DOER, getProjectSettings, orderedStepsOf, projectColumnsInOrder, projectDepts } from "@/db/project-writer";
import { wholeVendorLeads } from "@/db/vendor-parts-read";
import { numberNotice, seriesSettingsOf } from "@/db/project-numbers";
import {
  invoiceDocs,
  invoiceOutbox,
  labJobCards,
  labOutbox,
  labReports,
  salesOrders,
  appUsers,
  crmLeadEmails,
  crmStages,
  departments,
  flowRequests,
  inwardEntries,
  inwardItems,
  leadDepartments,
  leadEvents,
  leadInwards,
  leads,
  projectChallanItems,
  projectChallans,
  crmCompanies,
  files,
  inwardReturns,
  projectDeliveries,
  projectEvents,
  projectPlanEntries,
  projectPlanNotes,
  projectPlans,
  projectStages,
  projectSteps,
  projects,
  quoteFacilities,
  settings,
  vendors,
} from "@/db/schema";
import { can } from "@/lib/auth/can";
import { requestScopeOf } from "@/lib/purchase/access";
import { need } from "@/lib/auth/guard";
import { getProjectInvoicingPanel, type ProjectInvoicingPanel } from "@/lib/invoicing-project-data";
import { getLabPanel, type LabPanel } from "@/lib/lab-report-data";
import { isInvoicingStepKey } from "@/lib/invoicing/steps";
import { seesDept, viewDepts } from "@/lib/invoicing/scope";
import { moduleOn } from "@/lib/module-switches";
import { byColumnThenOrder, columnOfProject, columnOfStage, currentStepOf, mayActOnStep, ownerLabel, peopleOfStep, stepsFor, withoutLabSteps } from "@/lib/projects/board";
import { challanLinks, ordersForChallan, type ChallanOrder } from "@/db/challan-order-read";
import { returnedInward, type ReturnedItem } from "@/db/inward-return-read";
import { challanState, daysLate, returnedByItem } from "@/lib/projects/challan";
import { vendorReportsOf, type VendorReportFile } from "@/db/vendor-report-writer";
import { sendableOn, type SentWith } from "@/db/project-delivery-writer";
import { stateByCode } from "@/lib/india";
import { blobEnv } from "@/lib/blob";
import type { BlobEnv } from "@/lib/files";
import { sharedState, type SharedState } from "@/lib/projects/shared";
import { seriesNotices, type Series } from "@/lib/projects/numbers";
import { isSpecialSummary } from "@/lib/projects/plan";
import { CRM_TIMELINE_TYPES, mergeTimeline, promiseState, skippedAheadFrom, type TimelineItem } from "@/lib/projects/timeline";
import type { SheetOrg } from "@/lib/quotes/sheet";
import { sheetOrg } from "@/lib/quotes-data";
import { todayInIndia } from "@/lib/tickets";

const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** The names of uploaded files, by id. */
const fileNames = async (ids: string[]) => new Map(ids.length ? (await db.select({ id: files.id, n: files.fileName }).from(files).where(inArray(files.id, [...new Set(ids)]))).map((f) => [f.id, f.n]) : []);
const filesOf = (names: Map<string, string>, ids: string[]) => ids.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : []));

const userNames = async () => new Map((await db.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers)).map((u) => [u.id, u.n]));

/** Departments the person sees plans of: all of them, or only their own when their role is limited to their departments. */
const visibleDept = (me: { allDepartments: boolean; departments: string[] }, code: string) => me.allDepartments || me.departments.includes(code);

// ---- The Project board -----------------------------------------------------------------------------------------------------------

export interface BoardCard {
  id: string;
  ref: string;
  company: string;
  title: string;
  deptCodes: string[];
  isOutsourced: boolean;
  promiseDate: string | null;
  promise: { label: string; tone: "ok" | "soon" | "late" } | null;
  status: string;
  holdReason: string | null;
  cancelReason: string | null;
  columnKey: string | null;
  stepName: string | null;
  ownerName: string | null;
  /** People for the "person" filter: the owner, the named owner of the current step, and the heads of its departments. */
  people: string[];
  cancelAsked: boolean;
  special: boolean;
}

export interface BoardData {
  columns: { key: string; name: string }[];
  cards: BoardCard[];
  people: { id: string; name: string }[];
  departments: { code: string; name: string }[];
  today: string;
  /** Enquiries whose customer has confirmed but that have no project yet (the "Open project" button is on the enquiry). */
  waitingToOpen: { id: string; leadNo: string; title: string; company: string }[];
  canOpen: boolean;
}

export async function getBoard(): Promise<BoardData> {
  await connection();
  const me = await need("projects.view");
  const today = todayInIndia();
  const [cols, stages, rows, stepRows, deptRows, flows, dir, names, depts] = await Promise.all([
    projectColumnsInOrder(db),
    db.select().from(projectStages).orderBy(asc(projectStages.sortOrder)),
    db
      .select({ p: projects, leadNo: leads.leadNo, title: leads.title, company: leads.companyName })
      .from(projects)
      .innerJoin(leads, eq(leads.id, projects.leadId))
      .orderBy(asc(projects.promiseDate), asc(projects.openedAt)),
    db.select({ projectId: projectSteps.projectId, stageId: projectSteps.stageId, status: projectSteps.status }).from(projectSteps),
    db.select({ leadId: leadDepartments.leadId, c: leadDepartments.deptCode }).from(leadDepartments),
    db.select({ payload: flowRequests.payload }).from(flowRequests).where(and(eq(flowRequests.subjectKind, "plan_change"), eq(flowRequests.status, "WAITING"))),
    loadDirectory(db),
    userNames(),
    db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder)),
  ]);
  const whole = await wholeVendorLeads(db, rows.filter((r) => r.p.isOutsourced).map((r) => r.p.leadId));
  const doneByProject = new Map<string, Map<string, string>>();
  for (const s of stepRows) {
    const m = doneByProject.get(s.projectId) ?? new Map<string, string>();
    m.set(s.stageId, s.status);
    doneByProject.set(s.projectId, m);
  }
  const deptsOfLead = new Map<string, string[]>();
  for (const d of deptRows) deptsOfLead.set(d.leadId, [...(deptsOfLead.get(d.leadId) ?? []), d.c]);
  const specialProjects = new Set(flows.map((f) => f.payload as { special?: boolean; projectId?: string } | null).filter((x) => x?.special && x.projectId).map((x) => x!.projectId!));
  const cards: BoardCard[] = rows.map(({ p, title, company }) => {
    const status = doneByProject.get(p.id) ?? new Map<string, string>();
    const steps = withoutLabSteps(stepsFor(stages, p.isOutsourced, cols)
      .sort(byColumnThenOrder(cols))
      .map((s) => ({ ...s, stageId: s.id, status: status.get(s.id) ?? "PENDING", column: columnOfStage(s) })), p.isOutsourced && whole.has(p.leadId));
    const cur = currentStepOf(steps);
    const deptCodes = [...new Set([...(p.deptCode ? [p.deptCode] : []), ...(deptsOfLead.get(p.leadId) ?? [])])];
    const heads = deptCodes.flatMap((c) => [...(dir.heads.get(c) ?? [])]);
    // Who may work on the current step: its named person and the holders of its owner level (levels 4 to 6: this project's departments only).
    const deptPeople = new Set(deptCodes.flatMap((c) => [...(dir.heads.get(c) ?? []), ...(dir.assistants.get(c) ?? []), ...(dir.members.get(c) ?? [])]));
    const stepPeople = cur ? peopleOfStep(cur, dir.levelHolders, deptPeople) : [];
    return {
      id: p.id,
      ref: p.ref,
      company,
      title,
      deptCodes,
      isOutsourced: p.isOutsourced,
      promiseDate: p.promiseDate,
      promise: p.status === "CANCELLED" || p.status === "CLOSED" ? null : promiseState(today, p.promiseDate),
      status: p.status,
      holdReason: p.holdReason,
      cancelReason: p.cancelReason,
      columnKey: columnOfProject(steps, cols),
      stepName: cur?.name ?? (steps.length ? "All steps done" : null),
      ownerName: p.ownerUserId ? names.get(p.ownerUserId) ?? null : null,
      people: [...new Set([...(p.ownerUserId ? [p.ownerUserId] : []), ...stepPeople, ...heads])],
      cancelAsked: !!p.cancelRequestId && p.status !== "CANCELLED",
      special: specialProjects.has(p.id),
    };
  });
  const waiting = await db
    .select({ id: leads.id, leadNo: leads.leadNo, title: leads.title, company: leads.companyName })
    .from(leads)
    .leftJoin(projects, eq(projects.leadId, leads.id))
    .where(and(isNull(leads.deletedAt), sql`${leads.confirmedAt} is not null`, isNull(projects.id)))
    .orderBy(desc(leads.confirmedAt))
    .limit(50);
  const peopleIds = new Set(cards.flatMap((c) => c.people));
  return {
    columns: cols.map((c) => ({ key: c.key, name: c.name })),
    cards,
    people: [...peopleIds].map((id) => ({ id, name: names.get(id) ?? "Someone" })).sort((a, b) => a.name.localeCompare(b.name)),
    departments: depts,
    today,
    waitingToOpen: waiting,
    canOpen: can(me, "projects.edit"),
  };
}

// ---- One project -----------------------------------------------------------------------------------------------------------------

export interface StepRow {
  stageId: string;
  name: string;
  columnName: string | null;
  ownerLabel: string;
  status: string;
  doneByName: string | null;
  /** The ERP ticked it by itself, because the work behind it was done. */
  automatic: boolean;
  doneAt: string | null;
  note: string | null;
  mayAct: boolean;
  /** Sales Order, Invoice and Payment Follow-up are ticked from the Invoicing panel while Invoicing is on, not from the board. */
  byInvoicing: boolean;
  isCurrent: boolean;
  outsourcedOnly: boolean;
}

export interface PlanEntryRow {
  id: string;
  facilityId: string | null;
  facilityName: string;
  activity: string;
  planDate: string;
  startsAt: string | null;
  endsAt: string | null;
  note: string | null;
}

export interface PlanSection {
  planId: string | null;
  deptCode: string;
  deptName: string;
  locked: boolean;
  startedAt: string | null;
  startedByName: string | null;
  /** Lab work: the day the testing was ended with "End test". */
  endedAt: string | null;
  endedByName: string | null;
  mayEnd: boolean;
  entries: PlanEntryRow[];
  facilities: { id: string; name: string; machineCode: string | null; calibrationDueOn: string | null }[];
  /** The viewer is the head of this department and the plan is open: they change it directly. */
  mayEdit: boolean;
  /** The viewer is the Execution team: they ask for a change (row 6, or row 7 when locked). */
  mayAsk: boolean;
  mayStart: boolean;
  headNames: string[];
  waiting: { id: string; summary: string; special: boolean }[];
}

/** One line of an inward entry; `returned` is what has gone back to the customer. */
export interface InwardItemRow {
  /** Empty for material on an enquiry (no project yet). */
  id: string | null;
  description: string;
  quantity: string;
  unit: string | null;
  returnable: boolean;
  returned: ReturnedItem | null;
}

export interface ChallanRow {
  id: string;
  direction: string;
  number: string;
  challanDate: string;
  vendorName: string;
  purpose: string | null;
  expectedReturnOn: string | null;
  status: string;
  late: number;
  poNo: string | null;
  pcsNo: string | null;
  grnNo: string | null;
  noOrderReason: string | null;
  state: ReturnType<typeof challanState>;
  outNumber: string | null;
  note: string | null;
  cancelReason: string | null;
  items: { id: string; description: string; quantity: string; unit: string | null; returned: number }[];
}

export interface ProjectPage {
  project: {
    id: string;
    ref: string;
    leadId: string;
    leadNo: string;
    title: string;
    company: string;
    companyId: string | null;
    quotationId: string | null;
    deptCodes: string[];
    isOutsourced: boolean;
    promiseDate: string | null;
    promise: { label: string; tone: "ok" | "soon" | "late" } | null;
    status: string;
    holdReason: string | null;
    cancelReason: string | null;
    cancelledAt: string | null;
    confirmedVia: string | null;
    confirmedNote: string | null;
    ownerName: string | null;
    hodNames: string[];
    currentStep: string | null;
    columnName: string | null;
  };
  /** Who does each part, when the feasibility form said "with vendor help". */
  parts: FeasibilityPart[];
  steps: StepRow[];
  timeline: TimelineItem[];
  plans: PlanSection[];
  notes: { id: string; roundNo: number; heldOn: string; note: string; emailSubject: string | null; by: string }[];
  emails: { id: string; subject: string }[];
  inward: { id: string; number: string; receivedOn: string; receivedByName: string; note: string | null; cancelled: boolean; files: { id: string; name: string }[]; items: InwardItemRow[] }[];
  challans: ChallanRow[];
  deliveries: { id: string; number: string; deliveredOn: string; sentByName: string; itemsNote: string | null; note: string | null; /** It took back returnable material. */ returned: boolean; sentWith: SentWith[] }[];
  /** Raised invoices and issued test reports that can go with a delivery. */
  canSend: SentWith[];
  vendors: { id: string; name: string }[];
  /** The vendors' approved purchase orders for this job, for a challan out. */
  orders: ChallanOrder[];
  people: { id: string; name: string }[];
  notices: { inward: string | null; challanOut: string | null; challanIn: string | null; delivery: string | null };
  cancelRequest: { id: string; summary: string } | null;
  /** The customer feedback link and whether the report and invoice have been shared (their own steps; Modules 6 and 7 fill them in). */
  feedbackLink: string | null;
  shared: { report: SharedState; invoice: SharedState };
  /** The vendor's report(s) of an outsourced job. */
  vendorReports: VendorReportFile[];
  uploadEnv: BlobEnv;
  /** Lab work (Module 6): the job card, data sheets and reports of this project; null when the module is off or the person may not see it. */
  lab: LabPanel | null;
  /** Invoicing (Module 7): the sales orders and invoices of this project and the steps it can help to tick; null when the module is off or the person may not see it. */
  invoicing: ProjectInvoicingPanel | null;
  today: string;
  can: { edit: boolean; steps: boolean; askCancel: boolean; material: boolean };
}

export async function getProjectPage(id: string): Promise<ProjectPage | null> {
  await connection();
  const me = await need("projects.view");
  if (!isUuid(id)) return null;
  const [row] = await db
    .select({ p: projects, leadNo: leads.leadNo, title: leads.title, company: leads.companyName })
    .from(projects)
    .innerJoin(leads, eq(leads.id, projects.leadId))
    .where(eq(projects.id, id));
  if (!row) return null;
  const p = row.p;
  const today = todayInIndia();
  const [dir, names, cols, steps, depts, planRows, noteRows, emails, inwardRows, challanRows, deliveryRows, vendorRows, flows, events, crmEvents, pset, actor, allFacilities, deptNames] = await Promise.all([
    loadDirectory(db),
    userNames(),
    projectColumnsInOrder(db),
    orderedStepsOf(db, p),
    projectDepts(db, p),
    db.select().from(projectPlans).where(eq(projectPlans.projectId, id)),
    db.select().from(projectPlanNotes).where(eq(projectPlanNotes.projectId, id)).orderBy(asc(projectPlanNotes.roundNo)),
    db.select({ id: crmLeadEmails.id, subject: crmLeadEmails.subject }).from(crmLeadEmails).where(eq(crmLeadEmails.leadId, p.leadId)).orderBy(desc(crmLeadEmails.receivedAt)),
    db.select().from(inwardEntries).where(eq(inwardEntries.projectId, id)).orderBy(desc(inwardEntries.receivedOn), desc(inwardEntries.createdAt)),
    db.select().from(projectChallans).where(eq(projectChallans.projectId, id)).orderBy(desc(projectChallans.challanDate), desc(projectChallans.createdAt)),
    db.select().from(projectDeliveries).where(eq(projectDeliveries.projectId, id)).orderBy(desc(projectDeliveries.deliveredOn)),
    db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.isActive, true)).orderBy(asc(vendors.name)),
    db.select().from(flowRequests).where(and(eq(flowRequests.status, "WAITING"), inArray(flowRequests.subjectKind, ["plan_change", "project_cancel"]))),
    db.select().from(projectEvents).where(eq(projectEvents.projectId, id)).orderBy(asc(projectEvents.at), asc(projectEvents.id)),
    db.select().from(leadEvents).where(and(eq(leadEvents.leadId, p.leadId), inArray(leadEvents.type, [...CRM_TIMELINE_TYPES]))).orderBy(asc(leadEvents.createdAt)),
    seriesSettingsOf(db),
    actorOf(db, me.id),
    db.select().from(quoteFacilities).where(eq(quoteFacilities.isActive, true)).orderBy(asc(quoteFacilities.sortOrder), asc(quoteFacilities.name)),
    db.select({ code: departments.code, name: departments.name }).from(departments),
  ]);
  const deptName = new Map(deptNames.map((d) => [d.code, d.name]));
  const cur = currentStepOf(steps);
  const colName = new Map(cols.map((c) => [c.key, c.name]));
  const mayStep = can(me, "projects.steps");
  const invoicingOn = await moduleOn("invoicing");
  const stepRows: StepRow[] = steps.map((s) => ({
    stageId: s.stageId,
    name: s.name,
    columnName: s.column ? colName.get(s.column) ?? null : null,
    ownerLabel: ownerLabel(s, names),
    status: s.status,
    doneByName: s.step?.doneByName ?? null,
    automatic: s.status === "DONE" && !s.step?.doneBy && s.step?.doneByName === AUTO_DOER.name,
    doneAt: iso(s.step?.doneAt),
    note: s.step?.note ?? null,
    mayAct: mayStep && p.status !== "CANCELLED" && p.status !== "ON_HOLD" && mayActOnStep(s, actor, depts),
    byInvoicing: invoicingOn && s.status !== "DONE" && !!s.key && isInvoicingStepKey(s.key),
    isCurrent: cur?.stageId === s.stageId,
    outsourcedOnly: s.path === "OUTSOURCED",
  }));
  const viewable = viewDepts(me);
  const seesInvoicing = invoicingOn && can(me, "invoicing.view") && (viewable === null || depts.some((d) => seesDept(viewable, d)));
  // The timeline: what happened on the enquiry (stage moves, confirmation, quotations) and on the project, in the order it happened.
  const crmItems: TimelineItem[] = crmEvents.map((e) => ({ source: "CRM", kind: e.type, at: e.createdAt.toISOString(), who: e.createdBy, summary: e.message, reason: null, promiseDate: null, special: false, skippedAhead: [] }));
  const projItems: TimelineItem[] = events.map((e) => ({ source: "PROJECT", kind: e.kind, at: e.at.toISOString(), who: e.byName, summary: e.summary, reason: e.reason, promiseDate: e.promiseDate, special: /special issue/i.test(e.summary), skippedAhead: e.kind === "STEP_DONE" ? skippedAheadFrom(e.data) : [] }));
  // Plans, one section per department of the project that the viewer may see.
  const waitingPlan = flows.filter((f) => f.subjectKind === "plan_change");
  const plans: PlanSection[] = [];
  for (const code of depts.filter((c) => visibleDept(me, c)).sort()) {
    const plan = planRows.find((r) => r.deptCode === code) ?? null;
    const entries = plan ? await db.select().from(projectPlanEntries).where(and(eq(projectPlanEntries.planId, plan.id), eq(projectPlanEntries.status, "PLANNED"))).orderBy(asc(projectPlanEntries.planDate), asc(projectPlanEntries.startsAt)) : [];
    const isHead = !!dir.heads.get(code)?.includes(me.id);
    const open = p.status === "ACTIVE" || p.status === "ON_HOLD";
    const locked = !!plan?.startedAt;
    plans.push({
      planId: plan?.id ?? null,
      deptCode: code,
      deptName: deptName.get(code) ?? code,
      locked,
      startedAt: iso(plan?.startedAt),
      startedByName: plan?.startedByName ?? null,
      endedAt: iso(plan?.endedAt),
      endedByName: plan?.endedByName ?? null,
      mayEnd: open && locked && !plan?.endedAt && can(me, "projects.run", { dept: code }),
      entries: entries.map((e) => ({ id: e.id, facilityId: e.facilityId, facilityName: e.facilityName, activity: e.activity, planDate: e.planDate, startsAt: e.startsAt?.slice(0, 5) ?? null, endsAt: e.endsAt?.slice(0, 5) ?? null, note: e.note })),
      facilities: allFacilities.filter((f) => f.deptCode === code).map((f) => ({ id: f.id, name: f.name, machineCode: f.machineCode, calibrationDueOn: f.calibrationDueOn })),
      mayEdit: open && isHead && can(me, "projects.plan", { dept: code }) && !locked,
      mayAsk: open && !isHead && can(me, "projects.run", { dept: code }),
      mayStart: open && p.status === "ACTIVE" && !locked && can(me, "projects.run", { dept: code }),
      headNames: [...(dir.heads.get(code) ?? [])].map((u) => names.get(u) ?? "Someone"),
      waiting: plan ? waitingPlan.filter((f) => f.subjectId === plan.id).map((f) => ({ id: f.id, summary: f.summary, special: isSpecialSummary(f.summary) })) : [],
    });
  }
  const inwardFileNames = await fileNames(inwardRows.flatMap((e) => e.fileIds));
  const emailSubject = new Map(emails.map((e) => [e.id, e.subject]));
  const inwardItemRows = inwardRows.length ? await db.select().from(inwardItems).where(inArray(inwardItems.entryId, inwardRows.map((r) => r.id))).orderBy(asc(inwardItems.sortOrder)) : [];
  const [returnedRows, links, orders] = await Promise.all([returnedInward(db, inwardItemRows.map((i) => i.id)), challanLinks(db, challanRows), p.isOutsourced ? ordersForChallan(db, p) : Promise.resolve([])]);
  const challanItemRows = challanRows.length ? await db.select().from(projectChallanItems).where(inArray(projectChallanItems.challanId, challanRows.map((r) => r.id))).orderBy(asc(projectChallanItems.sortOrder)) : [];
  const liveIn = challanRows.filter((c) => c.direction === "IN" && c.status !== "CANCELLED");
  const back = returnedByItem(challanItemRows.filter((i) => liveIn.some((c) => c.id === i.challanId)).map((i) => ({ outItemId: i.outItemId, quantity: Number(i.quantity) })));
  const numberOf = new Map(challanRows.map((c) => [c.id, c.number]));
  const stepByKey = (k: string) => steps.find((s) => s.key === k);
  const flag = (k: string): boolean | null => {
    const s = stepByKey(k);
    return s ? s.status === "DONE" : null;
  };
  // Sent to the customer or not: the emails of the project's tax invoices and test reports say so (Issue #129).
  const [invoiceMails, reportMails] = await Promise.all([
    db
      .select({ status: invoiceOutbox.status, sentAt: invoiceOutbox.sentAt })
      .from(invoiceOutbox)
      .innerJoin(invoiceDocs, eq(invoiceDocs.id, invoiceOutbox.docId))
      .leftJoin(salesOrders, eq(salesOrders.id, invoiceDocs.salesOrderId))
      .where(and(or(eq(invoiceDocs.projectId, id), eq(salesOrders.projectId, id)), eq(invoiceDocs.kind, "TAX"), ne(invoiceDocs.status, "CANCELLED"))),
    db
      .select({ status: labOutbox.status, sentAt: labOutbox.sentAt })
      .from(labOutbox)
      .innerJoin(labReports, eq(labReports.id, labOutbox.reportId))
      .innerJoin(labJobCards, eq(labJobCards.id, labReports.cardId))
      .where(and(eq(labJobCards.projectId, id), ne(labReports.status, "CANCELLED"))),
  ]);
  const shared = { report: sharedState(reportMails, flag("report_to_customer") === true), invoice: sharedState(invoiceMails, flag("invoice") === true) };
  const cancelReq = flows.find((f) => f.subjectKind === "project_cancel" && f.subjectId === id);
  const askCancel = can(me, "projects.edit") && p.status !== "CANCELLED" && p.status !== "CLOSED" && !cancelReq && (await mayAsk(db, "project_cancel", me.id));
  return {
    project: {
      id: p.id,
      ref: p.ref,
      leadId: p.leadId,
      leadNo: row.leadNo,
      title: row.title,
      company: row.company,
      companyId: p.companyId,
      quotationId: p.quotationId,
      deptCodes: depts,
      isOutsourced: p.isOutsourced,
      promiseDate: p.promiseDate,
      promise: p.status === "CANCELLED" || p.status === "CLOSED" ? null : promiseState(today, p.promiseDate),
      status: p.status,
      holdReason: p.holdReason,
      cancelReason: p.cancelReason,
      cancelledAt: iso(p.cancelledAt),
      confirmedVia: p.confirmedVia,
      confirmedNote: p.confirmedNote,
      ownerName: p.ownerUserId ? names.get(p.ownerUserId) ?? null : null,
      hodNames: [...new Set(depts.flatMap((c) => [...(dir.heads.get(c) ?? [])]))].map((u) => names.get(u) ?? "Someone"),
      currentStep: cur?.name ?? (steps.length ? "All steps done" : null),
      columnName: (() => {
        const k = columnOfProject(steps, cols);
        return k ? colName.get(k) ?? null : null;
      })(),
    },
    parts: p.isOutsourced ? await partsOfLead(db, p.leadId) : [],
    steps: stepRows,
    timeline: mergeTimeline(crmItems, projItems),
    plans,
    notes: noteRows.map((n) => ({ id: n.id, roundNo: n.roundNo, heldOn: n.heldOn, note: n.note, emailSubject: n.emailId ? emailSubject.get(n.emailId) ?? null : null, by: n.createdBy ? names.get(n.createdBy) ?? "Someone" : "Someone" })),
    emails,
    inward: inwardRows.map((e) => ({
      id: e.id,
      number: e.number,
      receivedOn: e.receivedOn,
      receivedByName: e.receivedByName,
      note: e.note,
      cancelled: !!e.cancelledAt,
      files: filesOf(inwardFileNames, e.fileIds),
      items: inwardItemRows.filter((i) => i.entryId === e.id).map((i) => ({ id: i.id, returned: returnedRows.get(i.id) ?? null, description: i.description, quantity: i.quantity, unit: i.unit, returnable: i.returnable })),
    })),
    challans: challanRows.map((c) => {
      const items = challanItemRows.filter((i) => i.challanId === c.id);
      return {
        id: c.id,
        direction: c.direction,
        number: c.number,
        challanDate: c.challanDate,
        vendorName: c.vendorName,
        purpose: c.purpose,
        expectedReturnOn: c.expectedReturnOn,
        status: c.status,
        late: c.direction === "OUT" ? daysLate(today, c.expectedReturnOn, c.status) : 0,
        poNo: links.get(c.id)?.poNo ?? null,
        pcsNo: links.get(c.id)?.pcsNo ?? null,
        grnNo: links.get(c.id)?.grnNo ?? null,
        noOrderReason: c.noOrderReason,
        state: challanState({ direction: c.direction, status: c.status, ordered: !!c.orderId, grnNo: links.get(c.id)?.grnNo ?? null }),
        outNumber: c.outChallanId ? numberOf.get(c.outChallanId) ?? null : null,
        note: c.note,
        cancelReason: c.cancelReason,
        items: items.map((i) => ({ id: i.id, description: i.description, quantity: i.quantity, unit: i.unit, returned: back.get(i.id) ?? 0 })),
      };
    }),
    canSend: can(me, "projects.material") ? await sendableOn(db, p.id, invoicingOn) : [],
    deliveries: deliveryRows.map((d) => ({ id: d.id, number: d.number, deliveredOn: d.deliveredOn, sentByName: d.sentByName, itemsNote: d.itemsNote, note: d.note, sentWith: d.sentWith, returned: [...returnedRows.values()].some((r) => r.deliveries.some((x) => x.number === d.number)) })),
    vendors: vendorRows,
    orders,
    people: [...names].map(([uid, name]) => ({ id: uid, name })).sort((a, b) => a.name.localeCompare(b.name)),
    notices: {
      inward: (seriesNotices(pset, ["INWARD"])[0] ?? null),
      challanOut: seriesNotices(pset, ["CHALLAN_OUT"])[0] ?? null,
      challanIn: seriesNotices(pset, ["CHALLAN_IN"])[0] ?? null,
      delivery: seriesNotices(pset, ["DELIVERY"])[0] ?? null,
    },
    cancelRequest: cancelReq ? { id: cancelReq.id, summary: cancelReq.summary } : null,
    feedbackLink: pset.feedbackLink,
    shared,
    vendorReports: p.isOutsourced ? await vendorReportsOf(db, id) : [],
    uploadEnv: blobEnv(),
    lab: (await moduleOn("lab")) && can(me, "lab.view") ? await getLabPanel(id) : null,
    // The panel is for a person who may open Invoicing for this project's departments (a head of department: their own), and for the owner of
    // a step that is ticked from here (without the orders, invoices and amounts when they may not open Invoicing).
    invoicing: invoicingOn && (seesInvoicing || stepRows.some((r) => r.byInvoicing && r.mayAct)) ? await getProjectInvoicingPanel({ id: p.id, quotationId: p.quotationId }, steps.map((s, i) => ({ key: s.key, stageId: s.stageId, name: s.name, status: s.status, mayAct: stepRows[i].mayAct })), { limited: !seesInvoicing, outsourced: (await moduleOn("purchase")) ? { leadId: p.leadId, scope: requestScopeOf(me) } : undefined }) : null,
    today,
    can: { edit: can(me, "projects.edit"), steps: mayStep, askCancel, material: can(me, "projects.material") },
  };
}

/** For the enquiry page: has this enquiry a project, and may this person open one? */
export async function projectOfLead(leadId: string): Promise<{ id: string; ref: string; status: string } | null> {
  const [p] = await db.select({ id: projects.id, ref: projects.ref, status: projects.status }).from(projects).where(eq(projects.leadId, leadId));
  return p ?? null;
}

// ---- The plan day view -------------------------------------------------------------------------------------------------------------

export interface PlanDayRow {
  id: string;
  projectId: string;
  ref: string;
  company: string;
  deptCode: string;
  facilityName: string;
  machineCode: string | null;
  activity: string;
  planDate: string;
  startsAt: string | null;
  endsAt: string | null;
  locked: boolean;
  special: boolean;
  projectStatus: string;
}

export interface PlanDayData {
  rows: PlanDayRow[];
  departments: { code: string; name: string }[];
  today: string;
}

export async function getPlanDay(): Promise<PlanDayData> {
  await connection();
  const me = await need("projects.view");
  const today = todayInIndia();
  const [rows, depts, flows, facs] = await Promise.all([
    db
      .select({ e: projectPlanEntries, deptCode: projectPlans.deptCode, startedAt: projectPlans.startedAt, planId: projectPlans.id, p: projects, company: leads.companyName })
      .from(projectPlanEntries)
      .innerJoin(projectPlans, eq(projectPlans.id, projectPlanEntries.planId))
      .innerJoin(projects, eq(projects.id, projectPlans.projectId))
      .innerJoin(leads, eq(leads.id, projects.leadId))
      .where(and(eq(projectPlanEntries.status, "PLANNED"), ne(projects.status, "CANCELLED")))
      .orderBy(asc(projectPlanEntries.planDate), asc(projectPlanEntries.startsAt))
      .limit(3000),
    db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder)),
    db.select({ subjectId: flowRequests.subjectId, summary: flowRequests.summary }).from(flowRequests).where(and(eq(flowRequests.subjectKind, "plan_change"), eq(flowRequests.status, "WAITING"))),
    db.select({ id: quoteFacilities.id, machineCode: quoteFacilities.machineCode }).from(quoteFacilities),
  ]);
  const special = new Set(flows.filter((f) => isSpecialSummary(f.summary)).map((f) => f.subjectId));
  const machine = new Map(facs.map((f) => [f.id, f.machineCode]));
  return {
    rows: rows
      .filter((r) => visibleDept(me, r.deptCode))
      .map((r) => ({
        id: r.e.id,
        projectId: r.p.id,
        ref: r.p.ref,
        company: r.company,
        deptCode: r.deptCode,
        facilityName: r.e.facilityName,
        machineCode: r.e.facilityId ? machine.get(r.e.facilityId) ?? null : null,
        activity: r.e.activity,
        planDate: r.e.planDate,
        startsAt: r.e.startsAt?.slice(0, 5) ?? null,
        endsAt: r.e.endsAt?.slice(0, 5) ?? null,
        locked: !!r.startedAt,
        special: special.has(r.planId),
        projectStatus: r.p.status,
      })),
    departments: depts.filter((d) => visibleDept(me, d.code)),
    today,
  };
}

// ---- The inward register -------------------------------------------------------------------------------------------------------------

export interface InwardRow {
  id: string;
  number: string;
  /** Empty for material that came for an enquiry's feasibility check (then `leadId` says which). */
  projectId: string | null;
  leadId: string | null;
  returnedOn: string | null;
  ref: string;
  company: string;
  deptCode: string | null;
  receivedOn: string;
  receivedByName: string;
  note: string | null;
  cancelled: boolean;
  cancelReason: string | null;
  files: { id: string; name: string }[];
  items: InwardItemRow[];
}

export interface InwardData {
  uploadEnv: BlobEnv;
  rows: InwardRow[];
  notice: string | null;
  projects: { id: string; ref: string; company: string; deptCode: string | null }[];
  /** Open enquiries with no project yet, for material that comes for a feasibility check. */
  enquiries: { id: string; leadNo: string; company: string; title: string }[];
  people: { id: string; name: string }[];
  today: string;
  canRecord: boolean;
}

export async function getInwardRegister(): Promise<InwardData> {
  await connection();
  const me = await need("projects.view");
  const canRecord = can(me, "projects.material");
  const [rows, items, open, names, notice, forLeads, enquiries] = await Promise.all([
    db
      .select({ e: inwardEntries, ref: projects.ref, company: leads.companyName, deptCode: projects.deptCode })
      .from(inwardEntries)
      .innerJoin(projects, eq(projects.id, inwardEntries.projectId))
      .innerJoin(leads, eq(leads.id, projects.leadId))
      .orderBy(desc(inwardEntries.receivedOn), desc(inwardEntries.createdAt))
      .limit(1000),
    db.select().from(inwardItems).orderBy(asc(inwardItems.sortOrder)),
    db.select({ id: projects.id, ref: projects.ref, company: leads.companyName, deptCode: projects.deptCode }).from(projects).innerJoin(leads, eq(leads.id, projects.leadId)).where(inArray(projects.status, ["ACTIVE", "ON_HOLD"])).orderBy(asc(projects.ref)),
    userNames(),
    numberNotice(db, "INWARD"),
    // Material on an enquiry that has not joined a project (once it has, the project's entry is the one shown).
    db
      .select({ e: leadInwards, ref: leads.leadNo, company: leads.companyName })
      .from(leadInwards)
      .innerJoin(leads, eq(leads.id, leadInwards.leadId))
      .where(isNull(leadInwards.inwardEntryId))
      .orderBy(desc(leadInwards.receivedOn), desc(leadInwards.createdAt))
      .limit(1000),
    canRecord
      ? db
          .select({ id: leads.id, leadNo: leads.leadNo, company: leads.companyName, title: leads.title })
          .from(leads)
          .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
          .leftJoin(projects, eq(projects.leadId, leads.id))
          .where(and(isNull(leads.deletedAt), isNull(projects.id), ne(crmStages.type, "LOST")))
          .orderBy(desc(leads.createdAt))
          .limit(500)
      : Promise.resolve([]),
  ]);
  const returnedRows = await returnedInward(db, items.filter((i) => i.returnable).map((i) => i.id));
  const named = await fileNames([...rows, ...forLeads].flatMap((r) => r.e.fileIds));
  const byEntry = new Map<string, typeof items>();
  for (const i of items) byEntry.set(i.entryId, [...(byEntry.get(i.entryId) ?? []), i]);
  return {
    rows: [...rows.map((r) => ({
      id: r.e.id,
      number: r.e.number,
      projectId: r.e.projectId as string | null,
      leadId: null as string | null,
      returnedOn: null as string | null,
      ref: r.ref,
      company: r.company,
      deptCode: r.deptCode,
      receivedOn: r.e.receivedOn,
      receivedByName: r.e.receivedByName,
      note: r.e.note,
      cancelled: !!r.e.cancelledAt,
      cancelReason: r.e.cancelReason,
      files: filesOf(named, r.e.fileIds),
      items: (byEntry.get(r.e.id) ?? []).map((i) => ({ id: i.id as string | null, returned: returnedRows.get(i.id) ?? null, description: i.description, quantity: i.quantity, unit: i.unit, returnable: i.returnable })),
    })), ...forLeads.map((r) => ({
      id: r.e.id,
      number: r.e.number,
      projectId: null,
      leadId: r.e.leadId,
      returnedOn: r.e.returnedOn,
      ref: r.ref,
      company: r.company,
      deptCode: null,
      receivedOn: r.e.receivedOn,
      receivedByName: r.e.receivedByName,
      note: r.e.note,
      cancelled: !!r.e.cancelledAt,
      cancelReason: r.e.cancelReason,
      files: filesOf(named, r.e.fileIds),
      items: r.e.items.map((i) => ({ id: null, returned: null, description: i.description, quantity: String(i.quantity), unit: i.unit, returnable: i.returnable })),
    }))].sort((a, b) => b.receivedOn.localeCompare(a.receivedOn)),
    notice,
    projects: open,
    enquiries,
    people: [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    today: todayInIndia(),
    canRecord,
    uploadEnv: blobEnv(),
  };
}

// ---- Challans ------------------------------------------------------------------------------------------------------------------------

export interface ChallanListRow {
  id: string;
  direction: string;
  number: string;
  challanDate: string;
  projectId: string;
  ref: string;
  company: string;
  vendorName: string;
  expectedReturnOn: string | null;
  status: string;
  late: number;
  state: ReturnType<typeof challanState>;
  itemCount: number;
}

export async function getChallanList(): Promise<{ rows: ChallanListRow[]; today: string }> {
  await connection();
  await need("projects.view");
  const today = todayInIndia();
  const rows = await db
    .select({ c: projectChallans, ref: projects.ref, company: leads.companyName, n: sql<number>`(select count(*)::int from project_challan_items i where i.challan_id = ${projectChallans.id})` })
    .from(projectChallans)
    .innerJoin(projects, eq(projects.id, projectChallans.projectId))
    .innerJoin(leads, eq(leads.id, projects.leadId))
    .orderBy(desc(projectChallans.challanDate), desc(projectChallans.createdAt))
    .limit(1000);
  const links = await challanLinks(db, rows.map((r) => r.c));
  return {
    today,
    rows: rows.map((r) => ({
      id: r.c.id,
      direction: r.c.direction,
      number: r.c.number,
      challanDate: r.c.challanDate,
      projectId: r.c.projectId,
      ref: r.ref,
      company: r.company,
      vendorName: r.c.vendorName,
      expectedReturnOn: r.c.expectedReturnOn,
      status: r.c.status,
      late: r.c.direction === "OUT" ? daysLate(today, r.c.expectedReturnOn, r.c.status) : 0,
      state: challanState({ direction: r.c.direction, status: r.c.status, ordered: !!r.c.orderId, grnNo: links.get(r.c.id)?.grnNo ?? null }),
      itemCount: r.n,
    })),
  };
}

export interface ChallanSheet {
  id: string;
  direction: string;
  number: string;
  challanDate: string;
  status: string;
  projectId: string;
  /** The project number only: this paper goes to the vendor, so the customer is never named on it. */
  ref: string;
  vendor: { name: string; phone: string | null; email: string | null; address: string | null };
  purpose: string | null;
  expectedReturnOn: string | null;
  poNo: string | null;
  pcsNo: string | null;
  state: ReturnType<typeof challanState>;
  outNumber: string | null;
  note: string | null;
  cancelReason: string | null;
  items: { description: string; quantity: string; unit: string | null }[];
  org: SheetOrg;
  by: string;
}

export async function getChallanSheet(id: string): Promise<ChallanSheet | null> {
  await connection();
  await need("projects.view");
  if (!isUuid(id)) return null;
  const [r] = await db
    .select({ c: projectChallans, ref: projects.ref })
    .from(projectChallans)
    .innerJoin(projects, eq(projects.id, projectChallans.projectId))
    .where(eq(projectChallans.id, id));
  if (!r) return null;
  const [items, v, out, names, org, links] = await Promise.all([
    db.select().from(projectChallanItems).where(eq(projectChallanItems.challanId, id)).orderBy(asc(projectChallanItems.sortOrder)),
    r.c.vendorId ? db.select().from(vendors).where(eq(vendors.id, r.c.vendorId)) : Promise.resolve([]),
    r.c.outChallanId ? db.select({ n: projectChallans.number }).from(projectChallans).where(eq(projectChallans.id, r.c.outChallanId)) : Promise.resolve([]),
    userNames(),
    sheetOrg(),
    challanLinks(db, [r.c]),
  ]);
  const link = links.get(r.c.id);
  return {
    id: r.c.id,
    poNo: link?.poNo ?? null,
    pcsNo: link?.pcsNo ?? null,
    state: challanState({ direction: r.c.direction, status: r.c.status, ordered: !!r.c.orderId, grnNo: link?.grnNo ?? null }),
    direction: r.c.direction,
    number: r.c.number,
    challanDate: r.c.challanDate,
    status: r.c.status,
    projectId: r.c.projectId,
    ref: r.ref,
    vendor: { name: r.c.vendorName, phone: v[0]?.phone ?? null, email: v[0]?.email ?? null, address: v[0]?.address ?? null },
    purpose: r.c.purpose,
    expectedReturnOn: r.c.expectedReturnOn,
    outNumber: out[0]?.n ?? null,
    note: r.c.note,
    cancelReason: r.c.cancelReason,
    items: items.map((i) => ({ description: i.description, quantity: i.quantity, unit: i.unit })),
    org,
    by: r.c.createdBy ? names.get(r.c.createdBy) ?? "" : "",
  };
}

// ---- The delivery challan for the customer --------------------------------------------------------------------------------------------

export interface DeliverySheet {
  number: string;
  deliveredOn: string;
  sentByName: string;
  ref: string;
  customer: { name: string; address: string };
  poNumber: string | null;
  itemsNote: string | null;
  note: string | null;
  sentWith: SentWith[];
  returned: { description: string; inwardNo: string; quantity: string; unit: string | null }[];
  org: SheetOrg;
}

export async function getDeliverySheet(id: string): Promise<DeliverySheet | null> {
  await connection();
  await need("projects.view");
  if (!isUuid(id)) return null;
  const [r] = await db
    .select({ d: projectDeliveries, ref: projects.ref, name: leads.companyName, poNumber: leads.poNumber, c: crmCompanies })
    .from(projectDeliveries)
    .innerJoin(projects, eq(projects.id, projectDeliveries.projectId))
    .innerJoin(leads, eq(leads.id, projects.leadId))
    .leftJoin(crmCompanies, eq(crmCompanies.id, leads.companyId))
    .where(eq(projectDeliveries.id, id));
  if (!r) return null;
  const [org, returned] = await Promise.all([
    sheetOrg(),
    db
      .select({ description: inwardItems.description, inwardNo: inwardEntries.number, quantity: inwardReturns.quantity, unit: inwardItems.unit })
      .from(inwardReturns)
      .innerJoin(inwardItems, eq(inwardItems.id, inwardReturns.inwardItemId))
      .innerJoin(inwardEntries, eq(inwardEntries.id, inwardItems.entryId))
      .where(and(eq(inwardReturns.deliveryId, id), isNull(inwardReturns.cancelledAt)))
      .orderBy(asc(inwardEntries.number), asc(inwardItems.sortOrder)),
  ]);
  const c = r.c;
  const address = c ? [c.addressLine1, c.addressLine2, [c.city, c.pincode].filter(Boolean).join(" "), stateByCode(c.stateCode)?.name].filter(Boolean).join(", ") : "";
  return { number: r.d.number, deliveredOn: r.d.deliveredOn, sentByName: r.d.sentByName, ref: r.ref, customer: { name: c?.name ?? r.name, address }, poNumber: r.poNumber, itemsNote: r.d.itemsNote, note: r.d.note, sentWith: r.d.sentWith, returned, org };
}

// ---- Settings > Projects -------------------------------------------------------------------------------------------------------------

export interface ProjectSettingsData {
  columns: { key: string; name: string; steps: number }[];
  stages: { id: string; name: string; path: string; ownerLabel: string; column: string; isDefault: boolean }[];
  numbers: {
    numberPrefix: string;
    quotePrefix: string;
    inwardPattern: string;
    inwardScope: string;
    inwardReset: string;
    challanOutPattern: string;
    challanInPattern: string;
    deliveryPattern: string;
    challanScope: string;
    challanReset: string;
    feedbackLink: string;
  };
  notices: Record<Series, string | null>;
  facilities: { id: string; deptCode: string; name: string; machineCode: string; calibrationDueOn: string }[];
  vendors: { id: string; name: string; phone: string; email: string; address: string; isActive: boolean }[];
  missingWorkStep: boolean;
}

export async function getProjectSettingsData(): Promise<ProjectSettingsData> {
  await connection();
  await need("settings.edit");
  const [cols, stages, pset, facs, vend, names, q] = await Promise.all([
    projectColumnsInOrder(db),
    db.select().from(projectStages).orderBy(asc(projectStages.sortOrder)),
    getProjectSettings(db),
    db.select().from(quoteFacilities).where(eq(quoteFacilities.isActive, true)).orderBy(asc(quoteFacilities.deptCode), asc(quoteFacilities.sortOrder), asc(quoteFacilities.name)),
    db.select().from(vendors).orderBy(asc(vendors.name)),
    userNames(),
    db.select({ p: settings.quoteNumberPrefix }).from(settings).where(eq(settings.id, 1)),
  ]);
  const eff = await seriesSettingsOf(db);
  const notices = Object.fromEntries((["INWARD", "CHALLAN_OUT", "CHALLAN_IN", "DELIVERY"] as const).map((s) => [s, seriesNotices(eff, [s])[0] ?? null])) as Record<Series, string | null>;
  const colCount = new Map<string, number>();
  for (const s of stages) {
    const c = columnOfStage(s);
    if (c) colCount.set(c, (colCount.get(c) ?? 0) + 1);
  }
  return {
    columns: cols.map((c) => ({ key: c.key, name: c.name, steps: colCount.get(c.key) ?? 0 })),
    stages: stages.map((s) => ({ id: s.id, name: s.name, path: s.path, ownerLabel: ownerLabel(s, names), column: columnOfStage(s) ?? "", isDefault: s.boardColumn === null })),
    numbers: {
      numberPrefix: pset.numberPrefix ?? "",
      quotePrefix: q[0]?.p ?? "",
      inwardPattern: pset.inwardPattern,
      inwardScope: pset.inwardScope ?? "",
      inwardReset: pset.inwardReset ?? "",
      challanOutPattern: pset.challanOutPattern ?? "",
      challanInPattern: pset.challanInPattern ?? "",
      deliveryPattern: pset.deliveryPattern ?? "",
      challanScope: pset.challanScope ?? "",
      challanReset: pset.challanReset ?? "",
      feedbackLink: pset.feedbackLink ?? "",
    },
    notices,
    facilities: facs.map((f) => ({ id: f.id, deptCode: f.deptCode, name: f.name, machineCode: f.machineCode ?? "", calibrationDueOn: f.calibrationDueOn ?? "" })),
    vendors: vend.map((v) => ({ id: v.id, name: v.name, phone: v.phone ?? "", email: v.email ?? "", address: v.address ?? "", isActive: v.isActive })),
    missingWorkStep: stages.some((s) => s.key === "os_vendor_po") && !stages.some((s) => s.key === "os_work_at_vendor"),
  };
}
