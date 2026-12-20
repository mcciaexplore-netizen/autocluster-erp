/**
 * What the Purchase screens read (Module 8): the signed-in person is checked first (a switched-off module has no permissions, so
 * every loader refuses), then each loader reads one screen's data and what this person may do with it.
 */
import "server-only";
import { and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { flowLineFor, mayAsk } from "@/db/flow-writer";
import { numberNotice } from "@/db/purchase-numbers";
import { openPcsFlow } from "@/db/purchase-pcs-writer";
import { masterChoices } from "@/db/purchase-item-writer";
import { adminMayAskUrgent, lastRequestAnswer, openRequestFlow } from "@/db/purchase-request-writer";
import { openVendorRequest } from "@/db/purchase-vendor-writer";
import { appUsers, departments, files, flowRequests, flowSteps, invCategories, invItems, invSuppliers, invUnits, leads, projects, settings, vendors } from "@/db/schema";
import { purBands, purNumberSeries, purPcs, purQuotes, purRequestFiles, purRequestLines, purRequests, purSettings, purVendorProfiles, purVendorServices } from "@/db/schema-purchase";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { mayViewRequest, requestScopeOf } from "@/lib/purchase/access";
import { DEFAULT_PATTERN, numberProblem, SERIES, SERIES_LABEL } from "@/lib/purchase/numbers";
import { landedCost, lowestIds, otherCommercial } from "@/lib/purchase/pcs";
import { emptyRequestInput, type RequestInput } from "@/lib/purchase/requests";
import { sheetOrg } from "@/lib/quotes-data";
import { emptyVendorInput, type VendorState, type VendorStatus } from "@/lib/purchase/vendors";
import type { PcsListView, PcsPageView, PcsSheet, PurchaseSettingsView, QuoteView, RequestListView, RequestPageView, VendorListView, VendorView } from "@/lib/purchase/views";

export const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const str = (v: string | number | null | undefined) => (v == null ? "" : String(v));

// ---- Vendors ------------------------------------------------------------------------------------------------------------------------------

export async function getVendorList(): Promise<VendorListView> {
  await connection();
  const me = await need("purchase.view");
  const [rows, services] = await Promise.all([
    db.select({ v: vendors, p: purVendorProfiles }).from(vendors).leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id)).orderBy(asc(vendors.name)),
    db.select({ vendorId: purVendorServices.vendorId, label: purVendorServices.label }).from(purVendorServices).orderBy(asc(purVendorServices.label)),
  ]);
  const byVendor = new Map<string, string[]>();
  for (const s of services) byVendor.set(s.vendorId, [...(byVendor.get(s.vendorId) ?? []), s.label]);
  return {
    can: { edit: can(me, "purchase.vendors") },
    rows: rows.map(({ v, p }) => ({
      id: v.id,
      name: v.name,
      state: (p?.status as VendorStatus | undefined) ?? "NONE",
      isActive: v.isActive,
      inactiveReason: p?.inactiveReason ?? null,
      services: byVendor.get(v.id) ?? [],
      phone: v.phone,
      email: v.email,
      postAuditScore: p?.postAuditScore ?? null,
      agreementSignedOn: p?.agreementSignedOn ?? null,
      hasAgreement: !!p?.agreementFileId,
    })),
  };
}

/** One vendor to read or edit; id "new" gives the empty form. Null when there is no such vendor. */
export async function getVendorPage(id: string): Promise<VendorView | null> {
  await connection();
  const me = await need("purchase.view");
  const categories = (await db.select({ id: invCategories.id, name: invCategories.name }).from(invCategories).where(eq(invCategories.isActive, true)).orderBy(asc(invCategories.sortOrder), asc(invCategories.name)));
  const canEdit = can(me, "purchase.vendors");
  if (id === "new") {
    if (!canEdit) return null;
    return { id: "new", state: "NONE", isActive: true, inactiveReason: null, approvedAt: null, approvedByName: null, values: emptyVendorInput(), services: [], agreementFile: null, categories, waiting: null, suppliers: [], can: { edit: true, ask: false } };
  }
  if (!isUuid(id)) return null;
  const [row] = await db.select({ v: vendors, p: purVendorProfiles }).from(vendors).leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id)).where(eq(vendors.id, id));
  if (!row) return null;
  const { v, p } = row;
  const [services, suppliers, open, agreement] = await Promise.all([
    db.select().from(purVendorServices).where(eq(purVendorServices.vendorId, id)).orderBy(asc(purVendorServices.label)),
    db.select({ id: invSuppliers.id, name: invSuppliers.name }).from(invSuppliers).where(eq(invSuppliers.vendorId, id)).orderBy(asc(invSuppliers.name)),
    openVendorRequest(db, id),
    p?.agreementFileId ? db.select({ id: files.id, name: files.fileName }).from(files).where(eq(files.id, p.agreementFileId)) : Promise.resolve([]),
  ]);
  const line = open ? await flowLineFor(db, open.id, me.id) : null;
  const payload = (open?.payload ?? null) as { kind?: string; services?: { label: string }[] } | null;
  const state: VendorState = (p?.status as VendorStatus | undefined) ?? "NONE";
  return {
    id,
    state,
    isActive: v.isActive,
    inactiveReason: p?.inactiveReason ?? null,
    approvedAt: iso(p?.approvedAt),
    approvedByName: p?.approvedByName ?? null,
    values: {
      name: v.name, phone: str(v.phone), email: str(v.email), address: str(v.address), contactPerson: str(p?.contactPerson), designation: str(p?.designation),
      mobile: str(p?.mobile), landline: str(p?.landline), turnover: str(p?.turnover), employees: str(p?.employees), scopeOfSupply: str(p?.scopeOfSupply),
      certification: str(p?.certification), pan: str(p?.pan), cin: str(p?.cin), gstin: str(p?.gstin), customerDetails: str(p?.customerDetails),
      machineryDetails: str(p?.machineryDetails), termsPayment: str(p?.termsPayment), termsDelivery: str(p?.termsDelivery), termsForwarding: str(p?.termsForwarding),
      termsTesting: str(p?.termsTesting), termsOther: str(p?.termsOther), auditObservation: str(p?.auditObservation), qualitySystem: str(p?.qualitySystem),
      orderHandling: str(p?.orderHandling), materialHandling: str(p?.materialHandling), postAuditScore: str(p?.postAuditScore), approvalComments: str(p?.approvalComments),
      auditedBy: str(p?.auditedBy), agreementSignedOn: str(p?.agreementSignedOn), agreementFileId: p?.agreementFileId ?? null,
    },
    services: services.map((s) => ({ label: s.label, categoryId: s.categoryId })),
    agreementFile: agreement[0] ?? null,
    categories,
    waiting: open && line ? { kind: payload?.kind === "SERVICES" ? "SERVICES" : "REGISTER", line: line.waitingFor, requestId: open.id, services: payload?.services?.map((s) => s.label) ?? null } : null,
    suppliers,
    can: { edit: canEdit, ask: canEdit && (await mayAsk(db, "vendor_registration", me.id)) },
  };
}

// ---- Requests -----------------------------------------------------------------------------------------------------------------------------

const REQUEST_LIST_CAP = 500;

export async function getRequestList(): Promise<RequestListView> {
  await connection();
  const me = await need("purchase.view");
  const scope = requestScopeOf(me);
  const where: SQL | undefined = !scope || scope.all ? undefined : scope.depts.length ? or(inArray(purRequests.deptCode, scope.depts), eq(purRequests.requestedBy, scope.userId)) : eq(purRequests.requestedBy, scope.userId);
  const rows = await db
    .select({ r: purRequests, deptName: departments.name })
    .from(purRequests)
    .innerJoin(departments, eq(departments.code, purRequests.deptCode))
    .where(where)
    .orderBy(desc(purRequests.createdAt))
    .limit(REQUEST_LIST_CAP + 1);
  const shown = rows.slice(0, REQUEST_LIST_CAP);
  const ids = shown.map((x) => x.r.id);
  const lines = ids.length ? await db.select({ requestId: purRequestLines.requestId, lineNo: purRequestLines.lineNo, description: purRequestLines.description }).from(purRequestLines).where(inArray(purRequestLines.requestId, ids)).orderBy(asc(purRequestLines.lineNo)) : [];
  const first = new Map<string, string>();
  const count = new Map<string, number>();
  for (const l of lines) {
    if (!first.has(l.requestId)) first.set(l.requestId, l.description);
    count.set(l.requestId, (count.get(l.requestId) ?? 0) + 1);
  }
  return {
    can: { create: can(me, "purchase.request") },
    truncated: rows.length > REQUEST_LIST_CAP,
    rows: shown.map(({ r, deptName }) => ({
      id: r.id,
      requestNo: r.requestNo,
      title: r.title,
      deptCode: r.deptCode,
      deptName,
      urgency: r.urgency,
      status: r.status,
      estimatedPaise: r.estimatedPaise,
      requiredBy: r.requiredBy,
      requestedByName: r.requestedByName,
      createdAt: r.createdAt.toISOString(),
      lineCount: count.get(r.id) ?? 0,
      firstLine: first.get(r.id) ?? "",
    })),
  };
}

/** One request to read or edit; id "new" gives the empty form. Null when there is no such request (or it is not this person's to see). */
export async function getRequestPage(id: string): Promise<RequestPageView | null> {
  await connection();
  const me = await need("purchase.view");
  const ask = me.grants["purchase.request"];
  const mayCreate = !!ask;
  const allDepts = await db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder), asc(departments.name));
  const mine = !ask ? [] : ask === true ? allDepts : allDepts.filter((d) => ask.includes(d.code));
  const [itemRows, bandRows] = await Promise.all([
    db.select({ id: invItems.id, code: invItems.code, name: invItems.name, unit: invUnits.name, qty: invItems.qtyOnHand }).from(invItems).innerJoin(invUnits, eq(invUnits.id, invItems.unitId)).where(eq(invItems.isActive, true)).orderBy(asc(invItems.name)),
    db.select().from(purBands).orderBy(asc(purBands.sortOrder)),
  ]);
  const bands = bandRows.map((b) => ({ id: b.id, amountFromPaise: b.amountFromPaise, amountToPaise: b.amountToPaise, method: b.method, signatories: b.signatories }));
  const items = itemRows.map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit, qty: String(i.qty) }));
  if (id === "new") {
    if (!mayCreate) return null;
    return {
      id: "new", requestNo: null, status: "DRAFT", values: { ...emptyRequestInput(), deptCode: mine.length === 1 ? mine[0].code : "" }, files: [], linked: null,
      requestedByName: null, createdAt: null, decidedAt: null, departments: mine, items, bands, waiting: null, answer: null,
      numberNotice: await numberNotice(db, "REQUEST"), can: { edit: true, ask: false, askNote: null },
    };
  }
  if (!isUuid(id)) return null;
  const [row] = await db.select({ r: purRequests, deptName: departments.name }).from(purRequests).innerJoin(departments, eq(departments.code, purRequests.deptCode)).where(eq(purRequests.id, id));
  if (!row || !mayViewRequest(requestScopeOf(me), row.r)) return null;
  const r = row.r;
  const [lines, fileRows, proj, lead, open, answer] = await Promise.all([
    db.select().from(purRequestLines).where(eq(purRequestLines.requestId, id)).orderBy(asc(purRequestLines.lineNo)),
    db.select({ id: files.id, name: files.fileName }).from(purRequestFiles).innerJoin(files, eq(files.id, purRequestFiles.fileId)).where(eq(purRequestFiles.requestId, id)),
    r.projectId ? db.select({ id: projects.id, ref: projects.ref }).from(projects).where(eq(projects.id, r.projectId)) : Promise.resolve([]),
    r.leadId ? db.select({ id: leads.id, leadNo: leads.leadNo }).from(leads).where(eq(leads.id, r.leadId)) : Promise.resolve([]),
    openRequestFlow(db, id),
    lastRequestAnswer(db, id),
  ]);
  const line = open ? await flowLineFor(db, open.id, me.id) : null;
  const deptOk = can(me, "purchase.request", { dept: r.deptCode });
  const editable = deptOk && (r.status === "DRAFT" || r.status === "REJECTED");
  const askRight = (await mayAsk(db, "purchase_request", me.id)) || (await adminMayAskUrgent(db, me.id, r.urgency));
  const link = proj[0] ? { label: `Project ${proj[0].ref}`, href: `/projects/${proj[0].id}` } : lead[0] ? { label: `Enquiry ${lead[0].leadNo}`, href: `/crm/leads/${lead[0].id}` } : null;
  const values: RequestInput = {
    deptCode: r.deptCode, title: r.title, reason: r.reason, urgency: r.urgency, requiredBy: r.requiredBy ?? "",
    estimated: r.estimatedPaise ? String(r.estimatedPaise / 100) : "", link: proj[0]?.ref ?? lead[0]?.leadNo ?? "",
    lines: lines.map((l) => ({ itemId: l.itemId, description: l.description, quantity: String(l.quantity), unit: l.unit })),
    fileIds: fileRows.map((f) => f.id),
  };
  return {
    id, requestNo: r.requestNo, status: r.status, values, files: fileRows, linked: link, requestedByName: r.requestedByName,
    createdAt: r.createdAt.toISOString(), decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    departments: mine.some((d) => d.code === r.deptCode) ? mine : [...mine, { code: r.deptCode, name: row.deptName }], items, bands,
    waiting: open && line ? { line: line.waitingFor, requestId: open.id } : null,
    answer: answer ? { action: answer.action, reason: answer.reason, by: answer.by, at: answer.at.toISOString() } : null,
    numberNotice: null,
    can: {
      edit: editable,
      ask: editable && r.status === "DRAFT" && askRight,
      askNote: editable && r.status === "DRAFT" && !askRight ? "The approval table lets the head of department send a purchase request. Admin can send an urgent one." : null,
    },
  };
}

// ---- Quotations and the PCS ---------------------------------------------------------------------------------------------------------------

/** Requests Purchase works on: the approved ones (and those an order was made from), with how far their quotations and PCS are. */
export async function getPcsList(): Promise<PcsListView> {
  await connection();
  const me = await need("purchase.view");
  const scope = requestScopeOf(me);
  const visible: SQL | undefined = !scope || scope.all ? undefined : scope.depts.length ? or(inArray(purRequests.deptCode, scope.depts), eq(purRequests.requestedBy, scope.userId)) : eq(purRequests.requestedBy, scope.userId);
  const rows = await db
    .select({ r: purRequests, deptName: departments.name, pcsNo: purPcs.pcsNo, pcsStatus: purPcs.status, quotes: sql<number>`(select count(*)::int from ${purQuotes} where ${purQuotes.requestId} = ${purRequests.id})` })
    .from(purRequests)
    .innerJoin(departments, eq(departments.code, purRequests.deptCode))
    .leftJoin(purPcs, eq(purPcs.requestId, purRequests.id))
    .where(and(inArray(purRequests.status, ["APPROVED", "CONVERTED"]), visible))
    .orderBy(desc(purRequests.decidedAt), desc(purRequests.createdAt))
    .limit(REQUEST_LIST_CAP + 1);
  return {
    truncated: rows.length > REQUEST_LIST_CAP,
    rows: rows.slice(0, REQUEST_LIST_CAP).map(({ r, deptName, pcsNo, pcsStatus, quotes }) => ({
      requestId: r.id, requestNo: r.requestNo, title: r.title, deptName, status: r.status, estimatedPaise: r.estimatedPaise, quoteCount: quotes, pcsNo, pcsStatus,
    })),
  };
}

/** One request's quotations and PCS. Null when there is no such request, it is not this person's to see, or it is not approved yet. */
export async function getPcsPage(requestId: string): Promise<PcsPageView | null> {
  await connection();
  const me = await need("purchase.view");
  if (!isUuid(requestId)) return null;
  const [row] = await db.select({ r: purRequests, deptName: departments.name }).from(purRequests).innerJoin(departments, eq(departments.code, purRequests.deptCode)).where(eq(purRequests.id, requestId));
  if (!row || !mayViewRequest(requestScopeOf(me), row.r)) return null;
  const r = row.r;
  if (r.status !== "APPROVED" && r.status !== "CONVERTED") return null;
  const [lines, quoteRows, pcsRow, vendorRows, proj, lead, settingsRow] = await Promise.all([
    db.select().from(purRequestLines).where(eq(purRequestLines.requestId, requestId)).orderBy(asc(purRequestLines.lineNo)),
    db
      .select({ q: purQuotes, vendorName: vendors.name, vendorActive: vendors.isActive, vendorState: purVendorProfiles.status, fileName: files.fileName })
      .from(purQuotes)
      .innerJoin(vendors, eq(vendors.id, purQuotes.vendorId))
      .leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id))
      .leftJoin(files, eq(files.id, purQuotes.fileId))
      .where(eq(purQuotes.requestId, requestId))
      .orderBy(asc(purQuotes.createdAt)),
    db.select().from(purPcs).where(eq(purPcs.requestId, requestId)),
    db.select({ id: vendors.id, name: vendors.name, state: purVendorProfiles.status }).from(vendors).leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id)).where(eq(vendors.isActive, true)).orderBy(asc(vendors.name)),
    r.projectId ? db.select({ id: projects.id, ref: projects.ref }).from(projects).where(eq(projects.id, r.projectId)) : Promise.resolve([]),
    r.leadId ? db.select({ id: leads.id, leadNo: leads.leadNo }).from(leads).where(eq(leads.id, r.leadId)) : Promise.resolve([]),
    db.select().from(purSettings).where(eq(purSettings.id, 1)),
  ]);
  const pcs = pcsRow[0] ?? null;
  const [open, answer] = pcs ? await Promise.all([openPcsFlow(db, pcs.id), lastPcsAnswer(pcs.id)]) : [null, null];
  const line = open ? await flowLineFor(db, open.id, me.id) : null;
  const canQuote = can(me, "purchase.quotes");
  const editable = canQuote && r.status === "APPROVED" && (!pcs || pcs.status === "DRAFT" || pcs.status === "REJECTED");
  const askRight = canQuote && (await mayAsk(db, "pcs", me.id));
  const money = (p: number | null) => (p == null ? "" : String(p / 100));
  const quotes: QuoteView[] = quoteRows.map(({ q, vendorName, vendorActive, vendorState, fileName }) => ({
    id: q.id, vendorId: q.vendorId, vendorName, vendorState: (vendorState as VendorStatus | null) ?? "NONE", vendorActive, basePaise: q.basePaise, paymentDays: q.paymentDays,
    warrantyMonths: q.warrantyMonths, freightPaise: q.freightPaise, taxPaise: q.taxPaise, packingPaise: q.packingPaise, leadWeeks: q.leadWeeks, remark: q.remark,
    file: q.fileId && fileName ? { id: q.fileId, name: fileName } : null,
  }));
  return {
    request: {
      id: r.id, requestNo: r.requestNo, title: r.title, deptName: row.deptName, status: r.status, urgency: r.urgency, estimatedPaise: r.estimatedPaise, requiredBy: r.requiredBy,
      reason: r.reason, lines: lines.map((l) => ({ description: l.description, quantity: String(l.quantity), unit: l.unit })),
      linked: proj[0] ? { label: `Project ${proj[0].ref}`, href: `/projects/${proj[0].id}` } : lead[0] ? { label: `Enquiry ${lead[0].leadNo}`, href: `/crm/leads/${lead[0].id}` } : null,
    },
    quotes,
    vendors: vendorRows.map((v) => ({ id: v.id, name: v.name, state: (v.state as VendorStatus | null) ?? "NONE" })),
    pcs: pcs
      ? {
          id: pcs.id, pcsNo: pcs.pcsNo, status: pcs.status, createdByName: pcs.createdByName, decidedAt: iso(pcs.decidedAt),
          values: { chosenQuoteId: pcs.chosenQuoteId, fewerReason: pcs.fewerReason ?? "", notLowestReason: pcs.notLowestReason ?? "", customerName: pcs.customerName ?? "", projectCost: money(pcs.projectCostPaise), vendorCost: money(pcs.vendorCostPaise), acdriCost: money(pcs.acdriCostPaise), remark: pcs.remark },
        }
      : null,
    minSuppliers: settingsRow[0]?.minSuppliers ?? 3,
    pcsAbovePaise: settingsRow[0]?.pcsRequiredAbovePaise ?? null,
    waiting: open && line ? { line: line.waitingFor, requestId: open.id } : null,
    answer: answer ? { action: answer.action, reason: answer.reason, by: answer.by, at: answer.at.toISOString() } : null,
    numberNotice: pcs ? null : await numberNotice(db, "PCS"),
    can: {
      quote: canQuote,
      edit: editable,
      ask: editable && !!pcs && pcs.status === "DRAFT" && askRight,
      askNote: editable && !!pcs && pcs.status === "DRAFT" && !askRight ? "The approval table lets Purchase send a PCS for approval." : null,
    },
  };
}

async function lastPcsAnswer(pcsId: string) {
  const [f] = await db.select({ id: flowRequests.id }).from(flowRequests).where(and(eq(flowRequests.subjectKind, "purchase_pcs"), eq(flowRequests.subjectId, pcsId))).orderBy(desc(flowRequests.requestedAt)).limit(1);
  if (!f) return null;
  const [s] = await db
    .select({ action: flowSteps.action, reason: flowSteps.reason, by: appUsers.fullName, at: flowSteps.at })
    .from(flowSteps)
    .innerJoin(appUsers, eq(appUsers.id, flowSteps.userId))
    .where(and(eq(flowSteps.requestId, f.id), inArray(flowSteps.action, ["APPROVE", "REJECT", "CANCEL"])))
    .orderBy(desc(flowSteps.id))
    .limit(1);
  return s ?? null;
}

/** What the printed PCS shows. Null when there is no such statement or it is not this person's to see. */
export async function getPcsSheet(pcsId: string): Promise<PcsSheet | null> {
  await connection();
  const me = await need("purchase.view");
  if (!isUuid(pcsId)) return null;
  const [row] = await db.select({ p: purPcs, r: purRequests }).from(purPcs).innerJoin(purRequests, eq(purRequests.id, purPcs.requestId)).where(eq(purPcs.id, pcsId));
  if (!row || !mayViewRequest(requestScopeOf(me), row.r)) return null;
  const { p, r } = row;
  const [quotes, lines, org, steps] = await Promise.all([
    db.select({ q: purQuotes, vendorName: vendors.name }).from(purQuotes).innerJoin(vendors, eq(vendors.id, purQuotes.vendorId)).where(eq(purQuotes.requestId, r.id)).orderBy(asc(purQuotes.createdAt)),
    db.select({ n: purRequestLines.lineNo }).from(purRequestLines).where(eq(purRequestLines.requestId, r.id)),
    sheetOrg(),
    p.flowRequestId
      ? db
          .select({ stage: flowSteps.stage, action: flowSteps.action, by: appUsers.fullName, at: flowSteps.at })
          .from(flowSteps)
          .innerJoin(appUsers, eq(appUsers.id, flowSteps.userId))
          .where(and(eq(flowSteps.requestId, p.flowRequestId), eq(flowSteps.action, "APPROVE")))
          .orderBy(asc(flowSteps.id))
      : Promise.resolve([]),
  ]);
  const low = new Set(lowestIds(quotes.map(({ q }) => q)));
  const approved = (stage: string) => {
    const s = p.status === "APPROVED" ? steps.find((x) => x.stage === stage) : undefined;
    return s ? { name: s.by, at: s.at.toISOString() } : null;
  };
  const out = p.customerName || p.projectCostPaise != null || p.vendorCostPaise != null || p.acdriCostPaise != null;
  return {
    id: p.id, pcsNo: p.pcsNo, status: p.status, createdAt: p.createdAt.toISOString(), requestNo: r.requestNo, title: r.title, totalParts: lines.length,
    quotes: quotes.map(({ q, vendorName }) => ({ vendorName, basePaise: q.basePaise, paymentDays: q.paymentDays, warrantyMonths: q.warrantyMonths, otherPaise: otherCommercial(q), landedPaise: landedCost(q), leadWeeks: q.leadWeeks, chosen: q.id === p.chosenQuoteId, lowest: low.has(q.id) })),
    remark: p.remark, fewerReason: p.fewerReason, notLowestReason: p.notLowestReason,
    outsourced: out ? { customerName: p.customerName, projectCostPaise: p.projectCostPaise, vendorCostPaise: p.vendorCostPaise, acdriCostPaise: p.acdriCostPaise } : null,
    preparedBy: p.createdByName, headApproval: approved("FIRST"), agmApproval: approved("FINAL"), org,
  };
}

// ---- Settings > Purchase ----------------------------------------------------------------------------------------------------------------

export async function getPurchaseSettingsPage(): Promise<PurchaseSettingsView> {
  await connection();
  const me = await need(["purchase.settings", "purchase.import"]);
  const canSettings = can(me, "purchase.settings");
  const base = { can: { settings: canSettings, import: can(me, "purchase.import") }, choices: await masterChoices(db) };
  if (!canSettings) return { ...base, settings: null };
  const [[s], series, bands, [emergency]] = await Promise.all([
    db.select().from(purSettings).where(eq(purSettings.id, 1)),
    db.select().from(purNumberSeries),
    db.select().from(purBands).orderBy(asc(purBands.sortOrder)),
    db.select({ value: settings.emergencyReceiptLimit }).from(settings).where(eq(settings.id, 1)),
  ]);
  const by = new Map(series.map((x) => [x.series, x]));
  return {
    ...base,
    settings: {
      series: SERIES.map((k) => ({ series: k, label: SERIES_LABEL[k], prefix: by.get(k)?.prefix ?? "", pattern: by.get(k)?.pattern ?? DEFAULT_PATTERN, scope: by.get(k)?.scope ?? "", reset: by.get(k)?.reset ?? "", notice: numberProblem(k, { prefix: by.get(k)?.prefix ?? null, pattern: by.get(k)?.pattern ?? null, scope: by.get(k)?.scope ?? null, reset: by.get(k)?.reset ?? null }) })),
      minSuppliers: s?.minSuppliers ?? 3,
      pcsRequiredAbove: s?.pcsRequiredAbovePaise != null ? String(s.pcsRequiredAbovePaise / 100) : "",
      waitDays: s?.waitDays ?? 7,
      emergencyLimit: emergency?.value ?? 5000,
      bands: bands.map((b) => ({ id: b.id, from: b.amountFromPaise ? String(b.amountFromPaise / 100) : "0", to: b.amountToPaise != null ? String(b.amountToPaise / 100) : "", method: b.method, signatories: b.signatories })),
    },
  };
}
