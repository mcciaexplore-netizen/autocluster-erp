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
import { GRN_REVERSAL_SUBJECT, GRN_SUBJECT } from "@/db/purchase-common";
import { emergencyLimitPaise } from "@/db/purchase-grn-writer";
import { acceptedByLine, openAmendment, openOrderFlow } from "@/db/purchase-order-writer";
import { openPcsFlow } from "@/db/purchase-pcs-writer";
import { masterChoices } from "@/db/purchase-item-writer";
import { adminMayAskUrgent, isUrgentRaiser, lastRequestAnswer, openRequestFlow } from "@/db/purchase-request-writer";
import { openVendorRequest } from "@/db/purchase-vendor-writer";
import { appUsers, departments, files, flowRequests, flowSteps, invCategories, invDocuments, invItems, invSuppliers, invUnits, leads, projects, settings, vendors } from "@/db/schema";
import { purBands, purDeptMargins, purGrnLines, purGrns, purNegotiations, purNumberSeries, purOrderAmendments, purOrderLines, purOrderVersions, purOrders, purOutbox, purPcs, purPcsVersions, purQuotes, purRequestFiles, purRequestLines, purRequestVendors, purRequests, purSettings, purVendorContracts, purVendorProfiles, purVendorServices } from "@/db/schema-purchase";
import { can, type Grants } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { canWriteRequests, mayViewRequest, mayWriteSomeRequest, requestScopeOf, writeRefusal } from "@/lib/purchase/access";
import { DEFAULT_PATTERN, numberProblem, SERIES, SERIES_LABEL } from "@/lib/purchase/numbers";
import { grnEditable, remainingQty, type GrnInput } from "@/lib/purchase/grn";
import { lineAmounts, orderEditable, orderTotals, describeChanges, pcsRule, type OrderSnapshot } from "@/lib/purchase/orders";
import { beforeGst, landedCost, lowestIds, otherCommercial } from "@/lib/purchase/pcs";
import { emptyRequestInput, type RequestInput } from "@/lib/purchase/requests";
import { sheetOrg } from "@/lib/quotes-data";
import { emptyVendorInput, type VendorState, type VendorStatus } from "@/lib/purchase/vendors";
import { addDaysIso } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { mailConnected } from "@/lib/quotes/mail";
import { todayInIndia } from "@/lib/tickets";
import type { GrnLineView, GrnListView, GrnPageView, OrderListView, OrderPageView, OrderSheet, PcsListView, PcsPageView, PcsSheet, PurchaseSettingsView, QuoteView, RequestListView, RequestPageView, VendorListView, VendorView } from "@/lib/purchase/views";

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
    can: { create: mayWriteSomeRequest(me, await isUrgentRaiser(db, me.id)) },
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
  const adminRaiser = await isUrgentRaiser(db, me.id);
  const mayCreate = mayWriteSomeRequest(me, adminRaiser);
  // Admin writes the urgent requests only: the form is fixed to Urgent for them (the head of the department chooses).
  const urgentOnly = !canWriteRequests(me) && adminRaiser;
  const allDepts = await db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder), asc(departments.name));
  const mine = !ask ? [] : ask === true ? allDepts : allDepts.filter((d) => ask.includes(d.code));
  const [vendorChoices, itemRows, bandRows] = await Promise.all([
    db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.isActive, true)).orderBy(asc(vendors.name)),
    db.select({ id: invItems.id, code: invItems.code, name: invItems.name, unit: invUnits.name, qty: invItems.qtyOnHand }).from(invItems).innerJoin(invUnits, eq(invUnits.id, invItems.unitId)).where(eq(invItems.isActive, true)).orderBy(asc(invItems.name)),
    db.select().from(purBands).orderBy(asc(purBands.sortOrder)),
  ]);
  const bands = bandRows.map((b) => ({ id: b.id, amountFromPaise: b.amountFromPaise, amountToPaise: b.amountToPaise, method: b.method, signatories: b.signatories }));
  const items = itemRows.map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit, qty: String(i.qty) }));
  if (id === "new") {
    if (!mayCreate) return null;
    return {
      id: "new", requestNo: null, status: "DRAFT", values: { ...emptyRequestInput(), deptCode: mine.length === 1 ? mine[0].code : "", ...(urgentOnly ? { urgency: "URGENT" } : {}) }, urgentOnly, files: [], vendors: vendorChoices, linked: null,
      requestedByName: null, createdAt: null, decidedAt: null, departments: mine, items, bands, waiting: null, answer: null,
      numberNotice: await numberNotice(db, "REQUEST"), can: { edit: true, ask: false, askNote: null },
    };
  }
  if (!isUuid(id)) return null;
  const [row] = await db.select({ r: purRequests, deptName: departments.name }).from(purRequests).innerJoin(departments, eq(departments.code, purRequests.deptCode)).where(eq(purRequests.id, id));
  if (!row || !mayViewRequest(requestScopeOf(me), row.r)) return null;
  const r = row.r;
  const [lines, fileRows, namedVendors, proj, lead, open, answer] = await Promise.all([
    db.select().from(purRequestLines).where(eq(purRequestLines.requestId, id)).orderBy(asc(purRequestLines.lineNo)),
    db.select({ id: files.id, name: files.fileName }).from(purRequestFiles).innerJoin(files, eq(files.id, purRequestFiles.fileId)).where(eq(purRequestFiles.requestId, id)),
    db.select({ id: vendors.id, name: vendors.name }).from(purRequestVendors).innerJoin(vendors, eq(vendors.id, purRequestVendors.vendorId)).where(eq(purRequestVendors.requestId, id)).orderBy(asc(vendors.name)),
    r.projectId ? db.select({ id: projects.id, ref: projects.ref }).from(projects).where(eq(projects.id, r.projectId)) : Promise.resolve([]),
    r.leadId ? db.select({ id: leads.id, leadNo: leads.leadNo }).from(leads).where(eq(leads.id, r.leadId)) : Promise.resolve([]),
    openRequestFlow(db, id),
    lastRequestAnswer(db, id),
  ]);
  const line = open ? await flowLineFor(db, open.id, me.id) : null;
  const deptOk = can(me, "purchase.request", { dept: r.deptCode });
  // The head of the department writes or changes a request; Admin writes and changes the urgent ones they wrote, and sends any urgent one that is written.
  const editable = writeRefusal(me, r.deptCode, { adminRaiser, urgency: r.urgency, own: r.requestedBy === me.id }) === null && (r.status === "DRAFT" || r.status === "REJECTED");
  const askable = deptOk && (r.status === "DRAFT" || r.status === "REJECTED");
  const askRight = (await mayAsk(db, "purchase_request", me.id)) || (await adminMayAskUrgent(db, me.id, r.urgency));
  const link = linkedTo(me, proj[0], lead[0]);
  const values: RequestInput = {
    deptCode: r.deptCode, title: r.title, reason: r.reason, urgency: r.urgency, requiredBy: r.requiredBy ?? "",
    estimated: r.estimatedPaise ? String(r.estimatedPaise / 100) : "", link: proj[0]?.ref ?? lead[0]?.leadNo ?? "",
    lines: lines.map((l) => ({ itemId: l.itemId, description: l.description, quantity: String(l.quantity), unit: l.unit })),
    fileIds: fileRows.map((f) => f.id),
    vendorIds: namedVendors.map((x) => x.id),
  };
  return {
    id, requestNo: r.requestNo, status: r.status, values, files: fileRows, vendors: [...vendorChoices, ...namedVendors.filter((n) => !vendorChoices.some((c) => c.id === n.id))].sort((a, b) => a.name.localeCompare(b.name)), linked: link, requestedByName: r.requestedByName,
    createdAt: r.createdAt.toISOString(), decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    departments: mine.some((d) => d.code === r.deptCode) ? mine : [...mine, { code: r.deptCode, name: row.deptName }], items, bands,
    waiting: open && line ? { line: line.waitingFor, requestId: open.id } : null,
    answer: answer ? { action: answer.action, reason: answer.reason, by: answer.by, at: answer.at.toISOString() } : null,
    numberNotice: null,
    urgentOnly,
    can: {
      edit: editable,
      ask: askable && r.status === "DRAFT" && askRight,
      askNote: askable && r.status === "DRAFT" && !askRight ? "The approval table lets the head of department send a purchase request. Admin can send an urgent one." : null,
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
  const today = todayInIndia();
  const [lines, quoteRows, pcsRow, vendorRows, proj, lead, settingsRow, marginRow, contractRows] = await Promise.all([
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
    db.select({ pct: purDeptMargins.marginPct }).from(purDeptMargins).where(eq(purDeptMargins.deptCode, r.deptCode)),
    db
      .select({ id: purVendorContracts.id, title: purVendorContracts.title, validTo: purVendorContracts.validTo, rate: purVendorContracts.rate, unit: purVendorContracts.unit, vendorName: vendors.name })
      .from(purVendorContracts)
      .innerJoin(vendors, eq(vendors.id, purVendorContracts.vendorId))
      .where(and(eq(purVendorContracts.status, "ACTIVE"), sql`${purVendorContracts.validFrom} <= ${today}`, sql`${purVendorContracts.validTo} >= ${today}`, or(sql`${purVendorContracts.deptCode} is null`, eq(purVendorContracts.deptCode, r.deptCode))))
      .orderBy(asc(vendors.name)),
  ]);
  const roundRows = quoteRows.length
    ? await db.select().from(purNegotiations).where(inArray(purNegotiations.quoteId, quoteRows.map((x) => x.q.id))).orderBy(asc(purNegotiations.roundNo))
    : [];
  const pcs = pcsRow[0] ?? null;
  const [open, answer] = pcs ? await Promise.all([openPcsFlow(db, pcs.id), lastPcsAnswer(pcs.id)]) : [null, null];
  const line = open ? await flowLineFor(db, open.id, me.id) : null;
  const versionRows = pcs ? await db.select().from(purPcsVersions).where(eq(purPcsVersions.pcsId, pcs.id)).orderBy(desc(purPcsVersions.versionNo)) : [];
  const canQuote = can(me, "purchase.quotes");
  const editable = canQuote && r.status === "APPROVED" && (!pcs || pcs.status === "DRAFT" || pcs.status === "REJECTED");
  const askRight = canQuote && (await mayAsk(db, "pcs", me.id));
  const money = (p: number | null) => (p == null ? "" : String(p / 100));
  const quotes: QuoteView[] = quoteRows.map(({ q, vendorName, vendorActive, vendorState, fileName }) => ({
    id: q.id, vendorId: q.vendorId, vendorName, vendorState: (vendorState as VendorStatus | null) ?? "NONE", vendorActive, basePaise: q.basePaise, paymentDays: q.paymentDays,
    warrantyMonths: q.warrantyMonths, freightPaise: q.freightPaise, taxPaise: q.taxPaise, packingPaise: q.packingPaise, leadWeeks: q.leadWeeks, remark: q.remark,
    file: q.fileId && fileName ? { id: q.fileId, name: fileName } : null,
    rounds: roundRows.filter((x) => x.quoteId === q.id).map((x) => ({ roundNo: x.roundNo, wasPaise: x.wasPaise, offeredPaise: x.offeredPaise, note: x.note, byName: x.byName, at: x.createdAt.toISOString() })),
  }));
  return {
    request: {
      id: r.id, requestNo: r.requestNo, title: r.title, deptName: row.deptName, status: r.status, urgency: r.urgency, estimatedPaise: r.estimatedPaise, requiredBy: r.requiredBy,
      reason: r.reason, lines: lines.map((l) => ({ description: l.description, quantity: String(l.quantity), unit: l.unit })),
      linked: linkedTo(me, proj[0], lead[0]),
    },
    quotes,
    vendors: vendorRows.map((v) => ({ id: v.id, name: v.name, state: (v.state as VendorStatus | null) ?? "NONE" })),
    pcs: pcs
      ? {
          id: pcs.id, pcsNo: pcs.pcsNo, status: pcs.status, createdByName: pcs.createdByName, decidedAt: iso(pcs.decidedAt),
          values: { chosenQuoteId: pcs.chosenQuoteId, fewerReason: pcs.fewerReason ?? "", notLowestReason: pcs.notLowestReason ?? "", customerName: pcs.customerName ?? "", projectCost: money(pcs.projectCostPaise), vendorCost: money(pcs.vendorCostPaise), acdriCost: money(pcs.acdriCostPaise), remark: pcs.remark },
        }
      : null,
    versions: versionRows.map((v, i) => ({ versionNo: v.versionNo, status: v.status, vendorName: v.vendorName, vendorPaise: v.vendorPaise, approvedAt: iso(v.approvedAt), reason: v.reason, byName: v.byName, at: v.createdAt.toISOString(), open: i === 0 && v.status === "REPLACED" && pcs?.status !== "APPROVED" })),
    marginPct: marginRow[0] ? String(Number(marginRow[0].pct)) : null,
    contracts: contractRows.map((c) => ({ id: c.id, vendorName: c.vendorName, title: c.title, validTo: c.validTo, rate: c.rate == null ? null : String(Number(c.rate)), unit: c.unit })),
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
      reopen: canQuote && r.status === "APPROVED" && pcs?.status === "APPROVED",
      order: can(me, "purchase.po"),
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
    quotes: quotes.map(({ q, vendorName }) => ({ vendorName, basePaise: q.basePaise, paymentDays: q.paymentDays, warrantyMonths: q.warrantyMonths, otherPaise: otherCommercial(q), landedPaise: landedCost(q), beforeGstPaise: beforeGst(q), gstPaise: q.taxPaise, leadWeeks: q.leadWeeks, chosen: q.id === p.chosenQuoteId, lowest: low.has(q.id) })),
    remark: p.remark, fewerReason: p.fewerReason, notLowestReason: p.notLowestReason,
    outsourced: out ? { customerName: p.customerName, projectCostPaise: p.projectCostPaise, vendorCostPaise: p.vendorCostPaise, acdriCostPaise: p.acdriCostPaise } : null,
    preparedBy: p.createdByName, headApproval: approved("FIRST"), agmApproval: approved("FINAL"), org,
  };
}

// ---- Purchase orders ---------------------------------------------------------------------------------------------------------------------

const orderVisible = (scope: ReturnType<typeof requestScopeOf>): SQL | undefined =>
  !scope || scope.all ? undefined : scope.depts.length ? or(inArray(purOrders.deptCode, scope.depts), eq(purOrders.createdBy, scope.userId)) : eq(purOrders.createdBy, scope.userId);

export async function getOrderList(): Promise<OrderListView> {
  await connection();
  const me = await need("purchase.view");
  const scope = requestScopeOf(me);
  const canCreate = can(me, "purchase.po");
  const [rows, ready] = await Promise.all([
    db
      .select({ o: purOrders, vendorName: vendors.name, deptName: departments.name, requestNo: purRequests.requestNo })
      .from(purOrders)
      .innerJoin(vendors, eq(vendors.id, purOrders.vendorId))
      .innerJoin(departments, eq(departments.code, purOrders.deptCode))
      .leftJoin(purRequests, eq(purRequests.id, purOrders.requestId))
      .where(orderVisible(scope))
      .orderBy(desc(purOrders.createdAt))
      .limit(REQUEST_LIST_CAP + 1),
    canCreate
      ? db
          .select({ r: purRequests, deptName: departments.name, pcsNo: purPcs.pcsNo, pcsStatus: purPcs.status })
          .from(purRequests)
          .innerJoin(departments, eq(departments.code, purRequests.deptCode))
          .leftJoin(purPcs, eq(purPcs.requestId, purRequests.id))
          .where(and(eq(purRequests.status, "APPROVED"), sql`not exists (select 1 from ${purOrders} where ${purOrders.requestId} = ${purRequests.id} and ${purOrders.status} <> 'CANCELLED')`))
          .orderBy(asc(purRequests.requiredBy), asc(purRequests.createdAt))
          .limit(100)
      : Promise.resolve([]),
  ]);
  return {
    can: { create: canCreate },
    truncated: rows.length > REQUEST_LIST_CAP,
    rows: rows.slice(0, REQUEST_LIST_CAP).map(({ o, vendorName, deptName, requestNo }) => ({ id: o.id, poNo: o.poNo, version: o.version, vendorName, deptName, status: o.status, totalPaise: o.totalPaise, deliveryDate: o.deliveryDate, requestNo })),
    ready: ready.map(({ r, deptName, pcsNo, pcsStatus }) => ({ requestId: r.id, requestNo: r.requestNo, title: r.title, deptName, estimatedPaise: r.estimatedPaise, pcsNo, pcsStatus })),
  };
}

/**
 * One order to read or edit. Id "new" gives the form for an order made from the request in `requestId`. Null when there is no such order
 * (or request), it is not this person's to see, or they may not make orders.
 */
export async function getOrderPage(id: string, requestId?: string | null): Promise<OrderPageView | null> {
  await connection();
  const me = await need("purchase.view");
  const scope = requestScopeOf(me);
  const mayPo = can(me, "purchase.po");
  const [settingsRow, itemRows] = await Promise.all([
    db.select().from(purSettings).where(eq(purSettings.id, 1)),
    db.select({ id: invItems.id, code: invItems.code, name: invItems.name, unit: invUnits.name, qty: invItems.qtyOnHand }).from(invItems).innerJoin(invUnits, eq(invUnits.id, invItems.unitId)).where(eq(invItems.isActive, true)).orderBy(asc(invItems.name)),
  ]);
  const pcsAbovePaise = settingsRow[0]?.pcsRequiredAbovePaise ?? null;
  const items = itemRows.map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit, qty: String(i.qty) }));
  const vendorRows = await db
    .select({ id: vendors.id, name: vendors.name })
    .from(vendors)
    .innerJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id))
    .where(and(eq(vendors.isActive, true), eq(purVendorProfiles.status, "APPROVED")))
    .orderBy(asc(vendors.name));
  const empty = { versions: [], amendments: [], outbox: [], mailConnected: mailConnected(), defaultMail: { toEmail: "", subject: "", body: "" }, waiting: null, answer: null, closedReason: null, closedAt: null, approvedAt: null, createdByName: null, lines: [] };

  if (id === "new") {
    if (!mayPo || !isUuid(requestId)) return null;
    const [row] = await db.select({ r: purRequests, deptName: departments.name }).from(purRequests).innerJoin(departments, eq(departments.code, purRequests.deptCode)).where(eq(purRequests.id, requestId));
    if (!row || !mayViewRequest(scope, row.r) || (row.r.status !== "APPROVED" && row.r.status !== "CONVERTED")) return null;
    const [lines, pcsRows] = await Promise.all([db.select().from(purRequestLines).where(eq(purRequestLines.requestId, requestId)).orderBy(asc(purRequestLines.lineNo)), db.select().from(purPcs).where(eq(purPcs.requestId, requestId))]);
    const pcs = pcsRows[0] ?? null;
    const chosen = pcs?.chosenQuoteId ? (await db.select().from(purQuotes).where(eq(purQuotes.id, pcs.chosenQuoteId)))[0] : undefined;
    const [prof] = chosen ? await db.select().from(purVendorProfiles).where(eq(purVendorProfiles.vendorId, chosen.vendorId)) : [];
    const approvedPcs = pcs?.status === "APPROVED";
    const notices: string[] = [];
    if (pcs && !approvedPcs) notices.push("This request has a PCS that is not approved yet. Finish and approve the PCS first (Quotations and PCS).");
    if (pcsAbovePaise != null && !approvedPcs) notices.push(`An order above ${formatINR(pcsAbovePaise)} needs an approved PCS. The order can be saved as a draft, but it cannot be sent for approval without one.`);
    const poNotice = await numberNotice(db, "PO");
    if (poNotice) notices.push(poNotice);
    return {
      ...empty,
      id: "new", poNo: null, version: 1, status: "DRAFT",
      request: { id: row.r.id, requestNo: row.r.requestNo, title: row.r.title, deptName: row.deptName, estimatedPaise: row.r.estimatedPaise },
      pcs: pcs ? { id: pcs.id, pcsNo: pcs.pcsNo, status: pcs.status } : null,
      vendor: null,
      values: {
        vendorId: approvedPcs && chosen ? chosen.vendorId : "",
        deliveryDate: chosen?.leadWeeks != null ? addDaysIso(todayInIndia(), Math.round(Number(chosen.leadWeeks) * 7)) : "",
        paymentTerms: chosen?.paymentDays != null ? `${chosen.paymentDays} days` : (prof?.termsPayment ?? ""),
        deliveryTerms: prof?.termsDelivery ?? "",
        notes: "",
        lines: lines.map((l) => ({ id: null, itemId: l.itemId, description: l.description, quantity: String(Number(l.quantity)), unit: l.unit, rate: "", taxPct: "", deliveryDate: "" })),
      },
      totals: { netPaise: 0, taxPaise: 0, totalPaise: 0 },
      vendors: vendorRows, items, pcsAbovePaise, notices,
      can: { edit: true, ask: false, cancel: false, close: false, amend: false, amendNote: null, email: false },
    };
  }

  if (!isUuid(id)) return null;
  const [row] = await db
    .select({ o: purOrders, deptName: departments.name, vendorName: vendors.name, address: vendors.address, phone: vendors.phone, email: vendors.email })
    .from(purOrders)
    .innerJoin(departments, eq(departments.code, purOrders.deptCode))
    .innerJoin(vendors, eq(vendors.id, purOrders.vendorId))
    .where(eq(purOrders.id, id));
  if (!row || !mayViewRequest(scope, { deptCode: row.o.deptCode, requestedBy: row.o.createdBy })) return null;
  const o = row.o;
  const [lines, versions, amendments, outbox, open, answer, req, pcs, accepted] = await Promise.all([
    db.select().from(purOrderLines).where(eq(purOrderLines.orderId, id)).orderBy(asc(purOrderLines.lineNo)),
    db.select().from(purOrderVersions).where(eq(purOrderVersions.orderId, id)).orderBy(desc(purOrderVersions.version)),
    db.select().from(purOrderAmendments).where(eq(purOrderAmendments.orderId, id)).orderBy(desc(purOrderAmendments.createdAt)),
    db.select().from(purOutbox).where(eq(purOutbox.orderId, id)).orderBy(desc(purOutbox.createdAt)),
    openOrderFlow(db, id),
    lastOrderAnswer(id),
    o.requestId ? db.select({ r: purRequests, deptName: departments.name }).from(purRequests).innerJoin(departments, eq(departments.code, purRequests.deptCode)).where(eq(purRequests.id, o.requestId)) : Promise.resolve([]),
    o.pcsId ? db.select().from(purPcs).where(eq(purPcs.id, o.pcsId)) : Promise.resolve([]),
    acceptedByLine(db, id),
  ]);
  const waitingLine = open ? await flowLineFor(db, open.id, me.id) : null;
  const am = await openAmendment(db, id);
  const amFlow = am?.flowRequestId ? await flowLineFor(db, am.flowRequestId, me.id) : null;
  const current: OrderSnapshot = {
    vendorId: o.vendorId, deliveryDate: o.deliveryDate, paymentTerms: o.paymentTerms, deliveryTerms: o.deliveryTerms, notes: o.notes, totalPaise: o.totalPaise,
    lines: lines.map((l) => ({ id: l.id, lineNo: l.lineNo, itemId: l.itemId, description: l.description, quantity: String(l.quantity), unit: l.unit, rate: String(l.rate), taxPct: String(l.taxPct), deliveryDate: l.deliveryDate })),
  };
  const editable = mayPo && orderEditable(o.status);
  const vendorOk = vendorRows.some((v) => v.id === o.vendorId);
  const askRight = mayPo && o.status === "DRAFT";
  const canAmendDept = can(me, "purchase.request", { dept: o.deptCode });
  const askAmendRight = canAmendDept && (await mayAsk(db, "po_amendment", me.id));
  const notices: string[] = [];
  if (o.status === "DRAFT" || o.status === "REJECTED") {
    if (!vendorOk) notices.push(`${row.vendorName} is not an approved, active vendor, so this order cannot be sent for approval. Choose another vendor, or get the registration approved first.`);
    const rule = pcsRule(o.totalPaise, pcsAbovePaise, pcs[0]?.status === "APPROVED", formatINR);
    if (rule) notices.push(rule);
  }
  const status = o.status;
  return {
    id, poNo: o.poNo, version: o.version, status,
    request: req[0] ? { id: req[0].r.id, requestNo: req[0].r.requestNo, title: req[0].r.title, deptName: req[0].deptName, estimatedPaise: req[0].r.estimatedPaise } : null,
    pcs: pcs[0] ? { id: pcs[0].id, pcsNo: pcs[0].pcsNo, status: pcs[0].status } : null,
    vendor: { id: o.vendorId, name: row.vendorName, address: row.address, phone: row.phone, email: row.email },
    values: {
      vendorId: o.vendorId, deliveryDate: o.deliveryDate ?? "", paymentTerms: o.paymentTerms, deliveryTerms: o.deliveryTerms, notes: o.notes,
      lines: lines.map((l) => ({ id: l.id, itemId: l.itemId, description: l.description, quantity: String(Number(l.quantity)), unit: l.unit, rate: String(Number(l.rate)), taxPct: String(Number(l.taxPct)), deliveryDate: l.deliveryDate ?? "" })),
    },
    lines: lines.map((l) => ({ id: l.id, lineNo: l.lineNo, itemId: l.itemId, description: l.description, quantity: String(l.quantity), unit: l.unit, rate: String(l.rate), taxPct: String(l.taxPct), deliveryDate: l.deliveryDate, acceptedQty: (accepted.get(l.id) ?? 0).toString() })),
    totals: orderTotals(lines.map((l) => ({ quantity: String(l.quantity), rate: String(l.rate), taxPct: String(l.taxPct) }))),
    vendors: vendorOk ? vendorRows : [...vendorRows, { id: o.vendorId, name: row.vendorName }],
    items,
    versions: versions.map((v) => ({ version: v.version, reason: v.reason, changedByName: v.changedByName, createdAt: v.createdAt.toISOString(), snapshot: v.snapshot as OrderSnapshot })),
    amendments: amendments.map((a) => ({
      id: a.id, status: a.status, reason: a.reason, askedByName: a.askedByName, createdAt: a.createdAt.toISOString(), decidedAt: iso(a.decidedAt),
      changes: a.status === "ASKED" ? describeChanges(current, a.proposal as OrderSnapshot, formatINR) : [], waitingLine: a.status === "ASKED" ? (amFlow?.waitingFor ?? null) : null, requestId: a.status === "ASKED" ? a.flowRequestId : null,
    })),
    outbox: outbox.map((m) => ({ id: m.id, toEmail: m.toEmail, subject: m.subject, body: m.body, status: m.status, createdAt: m.createdAt.toISOString() })),
    mailConnected: mailConnected(),
    defaultMail: {
      toEmail: row.email ?? "",
      subject: `Purchase order ${o.poNo}`,
      body: `Dear ${row.vendorName},\n\nPlease find our purchase order ${o.poNo} attached. Please confirm that you have received it and the delivery date.\n\nThank you.`,
    },
    waiting: open && waitingLine ? { line: waitingLine.waitingFor, requestId: open.id } : null,
    answer: answer ? { action: answer.action, reason: answer.reason, by: answer.by, at: answer.at.toISOString() } : null,
    closedReason: o.closedReason, closedAt: iso(o.closedAt), approvedAt: iso(o.approvedAt), createdByName: o.createdByName || null,
    notices, pcsAbovePaise,
    can: {
      edit: editable,
      ask: askRight && vendorOk,
      cancel: editable,
      close: mayPo && status === "APPROVED" && !am,
      amend: status === "APPROVED" && !am && askAmendRight,
      amendNote: status === "APPROVED" && !am && mayPo && !askAmendRight ? "The approval table lets the head of the department ask for a change to an approved order." : null,
      email: mayPo && (status === "APPROVED" || status === "CLOSED"),
    },
  };
}

async function lastOrderAnswer(orderId: string) {
  const [f] = await db.select({ id: flowRequests.id }).from(flowRequests).where(and(eq(flowRequests.subjectKind, "purchase_order"), eq(flowRequests.subjectId, orderId))).orderBy(desc(flowRequests.requestedAt)).limit(1);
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

/** What the printed purchase order shows. Null when there is no such order or it is not this person's to see. */
export async function getOrderSheet(id: string): Promise<OrderSheet | null> {
  await connection();
  const me = await need("purchase.view");
  if (!isUuid(id)) return null;
  const [row] = await db
    .select({ o: purOrders, deptName: departments.name, vendor: vendors, prof: purVendorProfiles, requestNo: purRequests.requestNo, pcsNo: purPcs.pcsNo })
    .from(purOrders)
    .innerJoin(departments, eq(departments.code, purOrders.deptCode))
    .innerJoin(vendors, eq(vendors.id, purOrders.vendorId))
    .leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id))
    .leftJoin(purRequests, eq(purRequests.id, purOrders.requestId))
    .leftJoin(purPcs, eq(purPcs.id, purOrders.pcsId))
    .where(eq(purOrders.id, id));
  if (!row || !mayViewRequest(requestScopeOf(me), { deptCode: row.o.deptCode, requestedBy: row.o.createdBy })) return null;
  const o = row.o;
  const [lines, org, steps] = await Promise.all([
    db.select().from(purOrderLines).where(eq(purOrderLines.orderId, id)).orderBy(asc(purOrderLines.lineNo)),
    sheetOrg(),
    o.flowRequestId
      ? db
          .select({ stage: flowSteps.stage, by: appUsers.fullName, at: flowSteps.at })
          .from(flowSteps)
          .innerJoin(appUsers, eq(appUsers.id, flowSteps.userId))
          .where(and(eq(flowSteps.requestId, o.flowRequestId), eq(flowSteps.action, "APPROVE")))
          .orderBy(asc(flowSteps.id))
      : Promise.resolve([]),
  ]);
  const approved = (stage: string) => {
    const s = o.approvedAt ? steps.find((x) => x.stage === stage) : undefined;
    return s ? { name: s.by, at: s.at.toISOString() } : null;
  };
  const rows = lines.map((l) => ({ lineNo: l.lineNo, description: l.description, quantity: String(Number(l.quantity)), unit: l.unit, rate: String(Number(l.rate)), taxPct: String(Number(l.taxPct)), deliveryDate: l.deliveryDate, ...lineAmounts({ quantity: String(l.quantity), rate: String(l.rate), taxPct: String(l.taxPct) }) }));
  return {
    id, poNo: o.poNo, version: o.version, status: o.status, createdAt: o.createdAt.toISOString(), deptName: row.deptName, requestNo: row.requestNo, pcsNo: row.pcsNo,
    vendor: { name: row.vendor.name, address: row.vendor.address, phone: row.vendor.phone, email: row.vendor.email, gstin: row.prof?.gstin ?? null, contactPerson: row.prof?.contactPerson ?? null },
    deliveryDate: o.deliveryDate, paymentTerms: o.paymentTerms, deliveryTerms: o.deliveryTerms, notes: o.notes, lines: rows,
    totals: orderTotals(lines.map((l) => ({ quantity: String(l.quantity), rate: String(l.rate), taxPct: String(l.taxPct) }))),
    preparedBy: o.createdByName, firstApproval: approved("FIRST"), finalApproval: approved("FINAL"), org,
  };
}

// ---- Goods receipt ----------------------------------------------------------------------------------------------------------------------

const grnVisible = (scope: ReturnType<typeof requestScopeOf>): SQL | undefined =>
  !scope || scope.all ? undefined : scope.depts.length ? or(inArray(purGrns.deptCode, scope.depts), eq(purGrns.receivedBy, scope.userId)) : eq(purGrns.receivedBy, scope.userId);

/** The vendors an emergency receipt may be made out to: active, with the registration approved (the same standard as an order). */
const receiptVendorChoices = () =>
  db
    .select({ id: vendors.id, name: vendors.name })
    .from(vendors)
    .innerJoin(purVendorProfiles, and(eq(purVendorProfiles.vendorId, vendors.id), eq(purVendorProfiles.status, "APPROVED")))
    .where(eq(vendors.isActive, true))
    .orderBy(asc(vendors.name));

/** The items a receipt line may be, with what is on hand (for the picker). */
async function itemChoices() {
  const rows = await db.select({ id: invItems.id, code: invItems.code, name: invItems.name, unit: invUnits.name, qty: invItems.qtyOnHand, trackBatches: invItems.trackBatches }).from(invItems).innerJoin(invUnits, eq(invUnits.id, invItems.unitId)).where(eq(invItems.isActive, true)).orderBy(asc(invItems.name));
  return rows.map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit, qty: String(i.qty), trackBatches: i.trackBatches }));
}

export async function getGrnList(): Promise<GrnListView> {
  await connection();
  const me = await need("purchase.view");
  const scope = requestScopeOf(me);
  const mayReceive = can(me, "purchase.grn");
  const [rows, orders] = await Promise.all([
    db
      .select({ g: purGrns, vendorName: vendors.name, deptName: departments.name, poNo: purOrders.poNo })
      .from(purGrns)
      .innerJoin(vendors, eq(vendors.id, purGrns.vendorId))
      .innerJoin(departments, eq(departments.code, purGrns.deptCode))
      .leftJoin(purOrders, eq(purOrders.id, purGrns.orderId))
      .where(grnVisible(scope))
      .orderBy(desc(purGrns.createdAt))
      .limit(REQUEST_LIST_CAP + 1),
    mayReceive
      ? db
          .select({ o: purOrders, vendorName: vendors.name, deptName: departments.name })
          .from(purOrders)
          .innerJoin(vendors, eq(vendors.id, purOrders.vendorId))
          .innerJoin(departments, eq(departments.code, purOrders.deptCode))
          .where(eq(purOrders.status, "APPROVED"))
          .orderBy(asc(purOrders.deliveryDate), asc(purOrders.createdAt))
          .limit(100)
      : Promise.resolve([]),
  ]);
  const ids = orders.map((x) => x.o.id);
  const [lines, got] = ids.length
    ? await Promise.all([
        db.select().from(purOrderLines).where(inArray(purOrderLines.orderId, ids)),
        db
          .select({ lineId: purGrnLines.orderLineId, qty: sql<string>`sum(${purGrnLines.acceptedQty})` })
          .from(purGrnLines)
          .innerJoin(purGrns, eq(purGrns.id, purGrnLines.grnId))
          .where(and(inArray(purGrns.orderId, ids), inArray(purGrns.status, ["ACCEPTED", "REVERSAL_ASKED"])))
          .groupBy(purGrnLines.orderLineId),
      ])
    : [[], []];
  const acceptedOf = new Map(got.filter((r) => r.lineId).map((r) => [r.lineId as string, String(r.qty ?? 0)]));
  const open = orders
    .map(({ o, vendorName, deptName }) => {
      const mine = lines.filter((l) => l.orderId === o.id);
      const linesOpen = mine.filter((l) => Number(remainingQty(String(l.quantity), acceptedOf.get(l.id) ?? "0")) > 0).length;
      return { orderId: o.id, poNo: o.poNo, vendorName, deptName, deliveryDate: o.deliveryDate, linesOpen, linesTotal: mine.length };
    })
    .filter((o) => o.linesOpen > 0);
  return {
    can: { receive: mayReceive, emergency: can(me, "purchase.emergency") },
    truncated: rows.length > REQUEST_LIST_CAP,
    rows: rows.slice(0, REQUEST_LIST_CAP).map(({ g, vendorName, deptName, poNo }) => ({ id: g.id, grnNo: g.grnNo, status: g.status, emergency: g.emergency, vendorName, deptName, receivedOn: g.receivedOn, poNo, totalPaise: g.totalPaise, inspectionResult: g.inspectionResult })),
    open,
  };
}

async function lastGrnAnswer(grnId: string) {
  const [f] = await db
    .select({ id: flowRequests.id })
    .from(flowRequests)
    .where(and(inArray(flowRequests.subjectKind, [GRN_SUBJECT, GRN_REVERSAL_SUBJECT]), eq(flowRequests.subjectId, grnId)))
    .orderBy(desc(flowRequests.requestedAt))
    .limit(1);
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

/** The project or enquiry a request is for. It is a link only for a person who may open it: Purchase itself does not see CRM. */
export function linkedTo(me: { grants: Grants }, project?: { id: string; ref: string }, lead?: { id: string; leadNo: string }): { label: string; href: string | null } | null {
  if (project) return { label: `Project ${project.ref}`, href: can(me, "projects.view") ? `/projects/${project.id}` : null };
  if (lead) return { label: `Enquiry ${lead.leadNo}`, href: can(me, "crm.view") ? `/crm/enquiries/${lead.id}` : null };
  return null;
}

/**
 * One receipt to read or edit. Id "new" starts one: with `orderId` against that approved order, or (`emergency`) an emergency receipt
 * without an order. Null when there is no such receipt (or order), it is not this person's to see, or they may not make it.
 */
export async function getGrnPage(id: string, start: { orderId?: string | null; emergency?: boolean } = {}): Promise<GrnPageView | null> {
  await connection();
  const me = await need("purchase.view");
  const scope = requestScopeOf(me);
  const mayReceive = can(me, "purchase.grn");
  const mayEmergency = can(me, "purchase.emergency");
  const today = todayInIndia();
  const limitPaise = await emergencyLimitPaise(db);
  const blank: Omit<GrnPageView, "id" | "grnNo" | "status" | "emergency" | "order" | "vendor" | "deptName" | "values" | "lines" | "can" | "notices"> = {
    vendors: [], departments: [], items: [], challanFile: null, inspectionFile: null, stockRecord: null, reversalRecord: null, reversalReason: null, waiting: null, answer: null, receivedByName: null, acceptedAt: null, totalPaise: 0, limitPaise, today,
  };
  const emptyValues: Omit<GrnInput, "lines"> = { orderId: null, vendorId: "", deptCode: "", receivedOn: today, challanNo: "", challanDate: "", billNo: "", billDate: "", challanFileId: "", inspectionResult: "NOT_DONE", inspectionRemark: "", inspectionFileId: "", note: "" };
  const noCan = { edit: false, accept: false, ask: false, cancel: false, reverse: false, reverseNote: null };

  if (id === "new") {
    if (start.emergency) {
      if (!mayEmergency) return null;
      const [vendorRows, deptRows, items, notice] = await Promise.all([
        receiptVendorChoices(),
        db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.name)),
        itemChoices(),
        numberNotice(db, "GRN"),
      ]);
      return {
        ...blank, id: "new", grnNo: null, status: "DRAFT", emergency: true, order: null, vendor: null, deptName: "", values: emptyValues,
        lines: [{ orderLineId: null, itemId: null, description: "", unit: "", ordered: null, alreadyAccepted: null, remaining: null, receivedQty: "", acceptedQty: "", rejectedQty: "", rate: "", batchNo: "", expiryDate: "", trackBatches: false }],
        vendors: vendorRows, departments: deptRows, items,
        notices: notice ? [notice] : [],
        can: { ...noCan, edit: true },
      };
    }
    if (!mayReceive || !isUuid(start.orderId)) return null;
    const [row] = await db
      .select({ o: purOrders, vendorName: vendors.name, deptName: departments.name })
      .from(purOrders)
      .innerJoin(vendors, eq(vendors.id, purOrders.vendorId))
      .innerJoin(departments, eq(departments.code, purOrders.deptCode))
      .where(eq(purOrders.id, start.orderId));
    if (!row || row.o.status !== "APPROVED") return null;
    const [lines, got, notice] = await Promise.all([db.select().from(purOrderLines).where(eq(purOrderLines.orderId, row.o.id)).orderBy(asc(purOrderLines.lineNo)), acceptedByLine(db, row.o.id), numberNotice(db, "GRN")]);
    const tracked = new Set((await db.select({ id: invItems.id }).from(invItems).where(and(inArray(invItems.id, lines.map((l) => l.itemId).filter((x): x is string => !!x)), eq(invItems.trackBatches, true)))).map((r) => r.id));
    const open = lines
      .map((l) => ({ l, left: remainingQty(String(l.quantity), (got.get(l.id) ?? 0).toString()) }))
      .filter((x) => Number(x.left) > 0);
    if (!open.length) return null;
    return {
      ...blank, id: "new", grnNo: null, status: "DRAFT", emergency: false,
      order: { id: row.o.id, poNo: row.o.poNo, status: row.o.status }, vendor: { id: row.o.vendorId, name: row.vendorName }, deptName: row.deptName,
      values: { ...emptyValues, orderId: row.o.id, vendorId: row.o.vendorId, deptCode: row.o.deptCode },
      lines: open.map(({ l, left }) => ({
        orderLineId: l.id, itemId: l.itemId, description: l.description, unit: l.unit, ordered: String(Number(l.quantity)), alreadyAccepted: String(Number(got.get(l.id) ?? 0)), remaining: String(Number(left)),
        receivedQty: "", acceptedQty: "", rejectedQty: "", rate: String(Number(l.rate)), batchNo: "", expiryDate: "", trackBatches: !!l.itemId && tracked.has(l.itemId),
      })),
      notices: notice ? [notice] : [],
      can: { ...noCan, edit: true },
    };
  }

  if (!isUuid(id)) return null;
  const [row] = await db
    .select({ g: purGrns, vendorName: vendors.name, deptName: departments.name, poNo: purOrders.poNo, poStatus: purOrders.status })
    .from(purGrns)
    .innerJoin(vendors, eq(vendors.id, purGrns.vendorId))
    .innerJoin(departments, eq(departments.code, purGrns.deptCode))
    .leftJoin(purOrders, eq(purOrders.id, purGrns.orderId))
    .where(eq(purGrns.id, id));
  if (!row || !mayViewRequest(scope, { deptCode: row.g.deptCode, requestedBy: row.g.receivedBy })) return null;
  const g = row.g;
  const [lines, ordered, got, open, answer, docs, fileRows, items, vendorRows, deptRows] = await Promise.all([
    db.select().from(purGrnLines).where(eq(purGrnLines.grnId, id)).orderBy(asc(purGrnLines.lineNo)),
    g.orderId ? db.select().from(purOrderLines).where(eq(purOrderLines.orderId, g.orderId)) : Promise.resolve([]),
    g.orderId ? acceptedByLine(db, g.orderId) : Promise.resolve(new Map<string, import("decimal.js").default>()),
    db
      .select({ id: flowRequests.id })
      .from(flowRequests)
      .where(and(inArray(flowRequests.subjectKind, [GRN_SUBJECT, GRN_REVERSAL_SUBJECT]), eq(flowRequests.subjectId, id), eq(flowRequests.status, "WAITING")))
      .orderBy(desc(flowRequests.requestedAt))
      .limit(1),
    lastGrnAnswer(id),
    [g.invDocumentId, g.reversalDocumentId].filter((x): x is string => !!x).length ? db.select({ id: invDocuments.id, no: invDocuments.docNo }).from(invDocuments).where(inArray(invDocuments.id, [g.invDocumentId, g.reversalDocumentId].filter((x): x is string => !!x))) : Promise.resolve([]),
    [g.challanFileId, g.inspectionFileId].filter((x): x is string => !!x).length ? db.select({ id: files.id, name: files.fileName }).from(files).where(inArray(files.id, [g.challanFileId, g.inspectionFileId].filter((x): x is string => !!x))) : Promise.resolve([]),
    g.emergency && grnEditable(g.status) ? itemChoices() : Promise.resolve([]),
    g.emergency && grnEditable(g.status) ? receiptVendorChoices() : Promise.resolve([]),
    g.emergency && grnEditable(g.status) ? db.select({ code: departments.code, name: departments.name }).from(departments).where(or(eq(departments.isActive, true), eq(departments.code, g.deptCode))).orderBy(asc(departments.name)) : Promise.resolve([]),
  ]);
  const waitingLine = open[0] ? await flowLineFor(db, open[0].id, me.id) : null;
  const orderById = new Map(ordered.map((l) => [l.id, l]));
  const itemIds = lines.map((l) => l.itemId).filter((x): x is string => !!x);
  const tracked = new Set(itemIds.length ? (await db.select({ id: invItems.id }).from(invItems).where(and(inArray(invItems.id, itemIds), eq(invItems.trackBatches, true)))).map((r) => r.id) : []);
  const doc = (docId: string | null) => (docId ? (docs.find((d) => d.id === docId)?.no ?? null) : null);
  const file = (fileId: string | null) => {
    const f = fileId ? fileRows.find((x) => x.id === fileId) : undefined;
    return f ? { id: f.id, name: f.name } : null;
  };
  const editable = grnEditable(g.status) && (g.emergency ? mayEmergency : mayReceive);
  const reverseRight = g.status === "ACCEPTED" && !!g.invDocumentId && mayReceive;
  const mayReverse = reverseRight && (await mayAsk(db, "stock_adjustment", me.id));
  const askRight = g.emergency && g.status === "DRAFT" && mayEmergency && (await mayAsk(db, "emergency_goods_receipt", me.id));
  const notices: string[] = [];
  const unstocked = lines.filter((l) => !l.itemId && Number(l.acceptedQty) > 0).length;
  if (unstocked && (g.status === "DRAFT" || g.status === "REJECTED")) notices.push(`${unstocked} line${unstocked === 1 ? " has" : "s have"} no item in the item list, so ${unstocked === 1 ? "it" : "they"} will be recorded but not added to stock.`);
  return {
    ...blank,
    id, grnNo: g.grnNo, status: g.status, emergency: g.emergency,
    order: g.orderId && row.poNo ? { id: g.orderId, poNo: row.poNo, status: row.poStatus ?? "" } : null,
    vendor: { id: g.vendorId, name: row.vendorName }, deptName: row.deptName,
    values: {
      orderId: g.orderId, vendorId: g.vendorId, deptCode: g.deptCode, receivedOn: g.receivedOn, challanNo: g.challanNo ?? "", challanDate: g.challanDate ?? "", billNo: g.billNo ?? "", billDate: g.billDate ?? "",
      challanFileId: g.challanFileId ?? "", inspectionResult: g.inspectionResult, inspectionRemark: g.inspectionRemark, inspectionFileId: g.inspectionFileId ?? "", note: g.note,
    },
    lines: lines.map((l): GrnLineView => {
      const ol = l.orderLineId ? orderById.get(l.orderLineId) : undefined;
      const have = l.orderLineId ? (got.get(l.orderLineId) ?? 0).toString() : null;
      return {
        orderLineId: l.orderLineId, itemId: l.itemId, description: l.description, unit: l.unit,
        ordered: ol ? String(Number(ol.quantity)) : null, alreadyAccepted: have == null ? null : String(Number(have)), remaining: ol && have != null ? String(Number(remainingQty(String(ol.quantity), have))) : null,
        receivedQty: String(Number(l.receivedQty)), acceptedQty: String(Number(l.acceptedQty)), rejectedQty: String(Number(l.rejectedQty)), rate: String(Number(l.rate)), batchNo: l.batchNo ?? "", expiryDate: l.expiryDate ?? "",
        trackBatches: !!l.itemId && tracked.has(l.itemId),
      };
    }),
    vendors: vendorRows, departments: deptRows, items,
    challanFile: file(g.challanFileId), inspectionFile: file(g.inspectionFileId),
    stockRecord: doc(g.invDocumentId), reversalRecord: doc(g.reversalDocumentId), reversalReason: g.reversalReason,
    waiting: open[0] && waitingLine ? { line: waitingLine.waitingFor, requestId: open[0].id } : null,
    answer: answer ? { action: answer.action, reason: answer.reason, by: answer.by, at: answer.at.toISOString() } : null,
    receivedByName: g.receivedByName || null, acceptedAt: iso(g.acceptedAt), totalPaise: g.totalPaise,
    notices,
    can: {
      edit: editable,
      accept: !g.emergency && g.status === "DRAFT" && mayReceive,
      ask: askRight,
      cancel: editable,
      reverse: mayReverse,
      reverseNote: reverseRight && !mayReverse ? "The approval table lets Store ask to reverse a receipt." : null,
    },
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
      contractWarnFirstDays: s?.contractWarnFirstDays ?? 30,
      contractWarnSecondDays: s?.contractWarnSecondDays ?? 7,
      emergencyLimit: emergency?.value ?? 5000,
      bands: bands.map((b) => ({ id: b.id, from: b.amountFromPaise ? String(b.amountFromPaise / 100) : "0", to: b.amountToPaise != null ? String(b.amountToPaise / 100) : "", method: b.method, signatories: b.signatories })),
    },
  };
}
