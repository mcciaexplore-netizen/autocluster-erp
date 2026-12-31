/** What the Incubation screens read (Module 10). The signed-in person is checked first. */
import "server-only";
import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import { forbidden, notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { agreementsWithoutBill } from "@/db/admin-bill-notices";
import { getAdmSettings } from "@/db/admin-common";
import { partyIs } from "@/db/admin-party";
import { billRowsWhere, tenantBillTotals } from "@/db/admin-rent-bill-read";
import { flowLineFor } from "@/db/flow-writer";
import { billingEntity, getIncSettings, incBillSettings } from "@/db/incubation-common";
import { appUsers, departments, files } from "@/db/schema";
import { admAgreementPeriods, admAgreements, admRentBills, admSpaces, admTenants } from "@/db/schema-admin";
import { incCategories, incDeposits, incExtensions, incHistory, incProfiles, incRequests } from "@/db/schema-incubation";
import { lastMonths } from "@/lib/admin-bill-data";
import { rentNowOf } from "@/lib/admin-module-data";
import { canAdmin } from "@/lib/admin/access";
import type { BillsPageData } from "@/lib/admin/bill-views";
import { effectiveEnd, isMonthStart, monthLabel, monthOf, settingsProblem } from "@/lib/admin/rent-bill";
import { agreementState } from "@/lib/admin/rules";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { blobEnv } from "@/lib/blob";
import { canIncubation, canWorkRequest } from "@/lib/incubation/access";
import { depositStatus, type ExtensionStatus, type ProfileStatus, type RequestStatus } from "@/lib/incubation/rules";
import { discountRows, homeFigures, incubateeMore } from "@/lib/incubation-more-data";
import { moduleOn } from "@/lib/module-switches";
import { todayInIndia } from "@/lib/tickets";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

async function who() {
  await connection();
  const me = await need("incubation.view");
  if (!canIncubation(me, "incubation.view")) forbidden();
  return { me, manage: canIncubation(me, "incubation.manage"), money: can(me, "incubation.money") };
}
const historyOf = async (id: string) =>
  (await db.select().from(incHistory).where(eq(incHistory.entityId, id)).orderBy(desc(incHistory.id)).limit(200)).map((h) => ({ id: h.id, detail: h.detail, by: h.byName, at: h.at.toISOString() }));

async function agreementsWhere(where: SQL) {
  const today = todayInIndia();
  const first = (await getAdmSettings(db)).expiryReminderFirstDays;
  const rows = await db
    .select({ a: admAgreements, space: admSpaces.name, file: files.fileName, d: incDeposits })
    .from(admAgreements)
    .innerJoin(incProfiles, eq(incProfiles.tenantId, admAgreements.tenantId))
    .innerJoin(admSpaces, eq(admSpaces.id, admAgreements.spaceId))
    .leftJoin(files, eq(files.id, admAgreements.fileId))
    .leftJoin(incDeposits, eq(incDeposits.agreementId, admAgreements.id))
    .where(where)
    .orderBy(desc(admAgreements.startsOn));
  const ids = rows.map((r) => r.a.id);
  const periods = ids.length ? await db.select().from(admAgreementPeriods).where(inArray(admAgreementPeriods.agreementId, ids)) : [];
  return rows.map(({ a, space, file, d }) => ({
    id: a.id, tenantId: a.tenantId, space, agreementNo: a.agreementNo, startsOn: a.startsOn, endsOn: a.endsOn, endedOn: a.endedOn, endReason: a.endReason, status: a.status, lastDay: effectiveEnd(a),
    state: agreementState(a, today, first), rentNowPaise: rentNowOf(periods.filter((p) => p.agreementId === a.id), today), file: a.fileId ? { id: a.fileId, name: file ?? "File" } : null, notes: a.notes,
    deposit: d ? { status: depositStatus(d), amountPaise: d.amountPaise, receivedOn: d.receivedOn, receivedMode: d.receivedMode, receivedRef: d.receivedRef, refundedOn: d.refundedOn, refundPaise: d.refundPaise ?? 0, deductPaise: d.deductPaise ?? 0, deductReason: d.deductReason, refundMode: d.refundMode, refundRef: d.refundRef } : null,
  }));
}

/** /incubation. A head of another department has only the requests sent to them. */
export async function getIncubatees() {
  await connection();
  const seen = await need("incubation.view");
  if (!canIncubation(seen, "incubation.view")) redirect("/incubation/requests");
  const { manage } = await who();
  const [figures, bills, rows, agreements, open] = await Promise.all([
    homeFigures(),
    billRowsWhere(db, partyIs("INCUBATEE")),
    db.select({ p: incProfiles, name: admTenants.name }).from(incProfiles).innerJoin(admTenants, eq(admTenants.id, incProfiles.tenantId)).orderBy(asc(admTenants.name)),
    agreementsWhere(eq(admAgreements.status, "ACTIVE")),
    db.select({ tenantId: incRequests.tenantId }).from(incRequests).where(inArray(incRequests.status, ["OPEN", "IN_PROGRESS"])),
  ]);
  return {
    manage, today: todayInIndia(), stages: (await getIncSettings(db)).stages, figures: { ...figures, owedPaise: tenantBillTotals(bills).owedPaise, alumni: rows.filter((r) => r.p.status === "GRADUATED").length },
    rows: rows.map(({ p, name }) => ({
      id: p.tenantId, name, sector: p.sector, stage: p.stage, joinedOn: p.joinedOn, status: p.status as ProfileStatus,
      seats: p.seats, openRequests: open.filter((o) => o.tenantId === p.tenantId).length, openNeeds: figures.needsBy.filter((t) => t === p.tenantId).length, owedPaise: tenantBillTotals(bills.filter((b) => b.tenantId === p.tenantId)).owedPaise,
      agreements: agreements.filter((a) => a.tenantId === p.tenantId).map((a) => ({ id: a.id, space: a.space, state: a.state, rentNowPaise: a.rentNowPaise, deposit: a.deposit?.status ?? null })),
    })),
  };
}
export type IncubateesView = Awaited<ReturnType<typeof getIncubatees>>;

const requestSelect = () =>
  db.select({ r: incRequests, category: incCategories.name, tenant: admTenants.name, dept: departments.name, by: appUsers.fullName }).from(incRequests).innerJoin(incCategories, eq(incCategories.id, incRequests.categoryId)).innerJoin(admTenants, eq(admTenants.id, incRequests.tenantId)).innerJoin(departments, eq(departments.code, incRequests.deptCode)).leftJoin(appUsers, eq(appUsers.id, incRequests.createdBy)).orderBy(desc(incRequests.createdAt)).$dynamic();
type RequestRow = Awaited<ReturnType<typeof requestSelect>>[number];
const requestView = ({ r, category, tenant, dept, by }: RequestRow, work: boolean) => ({ id: r.id, number: r.number, tenantId: r.tenantId, tenant, categoryId: r.categoryId, category, dept, details: r.details, status: r.status as RequestStatus, outcome: r.outcome, at: r.createdAt.toISOString(), closedAt: r.closedAt?.toISOString() ?? null, by: by ?? "Someone", work });
export type RequestView = ReturnType<typeof requestView>;

const activeCategories = () => db.select({ id: incCategories.id, name: incCategories.name, dept: departments.name }).from(incCategories).innerJoin(departments, eq(departments.code, incCategories.deptCode)).where(eq(incCategories.isActive, true)).orderBy(asc(incCategories.name));

export async function getIncubatee(id: string) {
  const { me, manage, money } = await who();
  if (!isUuid(id)) notFound();
  const [row] = await db.select({ p: incProfiles, t: admTenants }).from(incProfiles).innerJoin(admTenants, eq(admTenants.id, incProfiles.tenantId)).where(eq(incProfiles.tenantId, id));
  if (!row) notFound();
  const { p, t } = row;
  const agreements = await agreementsWhere(eq(admAgreements.tenantId, id));
  const ids = agreements.map((a) => a.id);
  const [ext, bills, requests, categories, spaces, settings, history, adminOn, entityName] = await Promise.all([
    ids.length ? db.select({ x: incExtensions, by: appUsers.fullName }).from(incExtensions).leftJoin(appUsers, eq(appUsers.id, incExtensions.requestedBy)).where(inArray(incExtensions.agreementId, ids)).orderBy(desc(incExtensions.requestedAt)) : [],
    ids.length ? billRowsWhere(db, inArray(admRentBills.agreementId, ids)) : [],
    requestSelect().where(eq(incRequests.tenantId, id)),
    activeCategories(),
    manage ? db.select({ id: admSpaces.id, name: admSpaces.name }).from(admSpaces).where(eq(admSpaces.isActive, true)).orderBy(asc(admSpaces.name)) : [],
    getIncSettings(db),
    historyOf(id),
    moduleOn("admin"),
    billingEntity(db),
  ]);
  const extensions = [];
  for (const { x, by } of ext) {
    const line = x.status === "WAITING" && x.flowRequestId ? await flowLineFor(db, x.flowRequestId, me.id) : null;
    extensions.push({ id: x.id, agreementId: x.agreementId, months: x.months, oldEndsOn: x.oldEndsOn, newEndsOn: x.newEndsOn, reason: x.reason, status: x.status as ExtensionStatus, by: by ?? "Someone", at: x.requestedAt.toISOString(), waitingFor: line?.waitingFor ?? "" });
  }
  const more = await incubateeMore(me, id);
  const today = todayInIndia();
  // An ended agreement whose last month has no bill: said before the incubatee is closed, as a closed one is not billed any more.
  const unbilled = settings.billedHere ? agreements.filter((a) => a.lastDay <= today && !bills.some((b) => b.agreementId === a.id && b.month === monthOf(a.lastDay) && b.status !== "CANCELLED")).map((a) => `${a.space}, ${monthLabel(monthOf(a.lastDay))}`) : [];
  return {
    manage, money, today, stages: settings.stages, billedHere: settings.billedHere, entityName, uploadEnv: blobEnv(),
    adminLink: adminOn && canAdmin(me, "admin.view") ? `/admin/tenants/${id}` : null, seeInvoice: can(me, "invoicing.view"),
    profile: { id, name: t.name, contactName: t.contactName, phone: t.phone, email: t.email, pan: t.pan, gstin: t.gstin, address: t.address, founders: p.founders, sector: p.sector, stage: p.stage, startupNo: p.startupNo, about: p.about, seats: p.seats ? String(p.seats) : "", joinedOn: p.joinedOn },
    status: p.status as ProfileStatus, leftOn: p.leftOn, leftReason: p.leftReason, agreements, extensions, bills, totals: tenantBillTotals(bills), unbilled,
    requests: requests.map((r) => requestView(r, canWorkRequest(me, r.r.deptCode))), categories, spaces, history, more,
  };
}
export type IncubateeView = Awaited<ReturnType<typeof getIncubatee>>;
export type IncAgreement = IncubateeView["agreements"][number];

/** /incubation/requests: Incubation sees every request, another department's head and assistant managers the ones sent to them. */
export async function getServiceRequests() {
  await connection();
  const me = await need("incubation.view");
  const all = canIncubation(me, "incubation.view");
  const mine = all ? [] : (await db.select({ code: departments.code }).from(departments)).map((d) => d.code).filter((code) => can(me, "incubation.view", { dept: [code] }));
  const rows = await requestSelect().where(all ? undefined : inArray(incRequests.deptCode, mine)).limit(1000);
  const manage = canIncubation(me, "incubation.manage");
  const incubatees = manage ? await db.select({ id: admTenants.id, name: admTenants.name }).from(incProfiles).innerJoin(admTenants, eq(admTenants.id, incProfiles.tenantId)).where(eq(incProfiles.status, "ACTIVE")).orderBy(asc(admTenants.name)) : [];
  return { all, manage, incubatees, categories: manage ? await activeCategories() : [], rows: rows.map((r) => requestView(r, canWorkRequest(me, r.r.deptCode))) };
}
export type ServiceRequestsView = Awaited<ReturnType<typeof getServiceRequests>>;

export async function getIncubationBills(monthParam?: string): Promise<{ data: BillsPageData; entityName: string; billedHere: boolean }> {
  const { me, manage } = await who();
  const today = todayInIndia();
  const month = isMonthStart(monthParam) && monthParam <= monthOf(today) ? monthParam : monthOf(today);
  const b = await incBillSettings(db);
  const [rows, waiting] = await Promise.all([billRowsWhere(db, and(eq(admRentBills.month, month), partyIs("INCUBATEE"))!), agreementsWithoutBill(db, month, "INCUBATEE")]);
  const stop = b.billedHere ? ((await moduleOn("invoicing")) ? settingsProblem(b.settings) : "Invoicing is switched off, so no draft bill can be made.") : `${b.entityName} bills the incubatees, so no draft is made here (Settings > Incubation).`;
  return { entityName: b.entityName, billedHere: b.billedHere, data: { can: { manage, seeInvoice: can(me, "invoicing.view") }, today, month, months: lastMonths(today), settingsProblem: stop, waiting: waiting.length, rows } };
}

export async function getIncubationSettings() {
  await connection();
  await need("incubation.settings");
  const [s, categories, depts, history] = await Promise.all([getIncSettings(db), db.select().from(incCategories).orderBy(asc(incCategories.name)), db.select({ code: departments.code, name: departments.name }).from(departments).orderBy(asc(departments.sortOrder)), historyOf("settings")]);
  return { entityName: s.entityName, billedHere: s.billedHere, billDeptCode: s.billDeptCode, stages: s.stages.join("\n"), seatsTotal: s.seatsTotal == null ? "" : String(s.seatsTotal), stayMonths: String(s.stayMonths), fee: s.feePaise ? String(s.feePaise / 100) : "", feeGstPct: s.feeGstPct == null ? "" : String(Number(s.feeGstPct)), feeHsnSac: s.feeHsnSac, juryCriteria: s.juryCriteria.join("\n"), feedbackQuestions: s.feedbackQuestions.join("\n"), discounts: await discountRows(), categories: categories.map((c) => ({ id: c.id, name: c.name, deptCode: c.deptCode, isActive: c.isActive })), depts, history };
}
export type IncubationSettingsView = Awaited<ReturnType<typeof getIncubationSettings>>;
