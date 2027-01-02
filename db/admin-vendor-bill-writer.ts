/**
 * Admin's register of housekeeping and security bills (Module 10, part 1, stage A5): the list of services, adding a bill, revising one with a reason, and the
 * reading for the register. Vendors come from Purchase's vendor list; a Payment Desk request is only READ (its status), never written. Nothing is ever
 * deleted: a service no longer used is made inactive, a wrong bill is revised with a reason and the old values stay in History. A vendor entered twice for
 * the same service and month, or a bill number used twice for a vendor, is a warning, not a block. Kept free of Next.js imports.
 */
import { and, asc, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { rupees } from "../lib/admin/format";
import { isMonthStart, monthOf } from "../lib/admin/rent-bill";
import { ADM_LIMIT, cleanLine, cleanText, dayTooOld, DATE_YEARS_BACK, HISTORY_QUOTE_MAX, isIsoDay, monthTooOld } from "../lib/admin/rules";
import { adviceStateText, describeBillChange, MAX_BILL_PAISE, vendorListsService, type BillFacts, type BillLine } from "../lib/admin/vendor-bills";
import type { ExpensePeriod } from "../lib/admin/expenses";
import { DEFAULT_FY_START_MONTH, fyMonths, fyRange } from "../lib/admin/financial-year";
import { parseRupees } from "../lib/money-input";
import { todayInIndia } from "../lib/tickets";
import { admLog, checkAdmFiles, needReason, told, uuidLike } from "./admin-common";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { vendors } from "./schema";
import { paRequests } from "./schema-payadv";
import { purVendorProfiles, purVendorServices } from "./schema-purchase";
import { admBillServices, admHistory, admVendorBills } from "./schema-admin";

const lineOf = (v: unknown, max: number, what: string) => told(() => cleanLine(v, max, what));
const textOf = (v: unknown, max: number, what: string) => told(() => cleanText(v, max, what));

export const SERVICE_NAME_MAX = 60;
export const BILL_NO_MAX = 60;

// ---- The list of services ------------------------------------------------------------------------------------------------------

export interface BillServiceInput {
  id?: string;
  name: string;
  isActive: boolean;
}

export async function saveBillService(db: DB, userId: string, input: BillServiceInput): Promise<{ id: string }> {
  const name = lineOf(input.name, SERVICE_NAME_MAX, "the name of the service");
  if (!name) throw new UserFacingError("Please give the service a name, for example Housekeeping or Security.");
  return db.transaction(async (tx) => {
    const [same] = await tx.select({ id: admBillServices.id }).from(admBillServices).where(sql`lower(${admBillServices.name}) = lower(${name})`);
    if (same && same.id !== input.id) throw new UserFacingError("There is already a service with this name. Please choose another name.");
    if (!input.id) {
      const [made] = await tx.insert(admBillServices).values({ name, isActive: true, createdBy: userId }).returning({ id: admBillServices.id });
      await admLog(tx, { kind: "bill_service", id: made.id }, "added", `Added the service "${name}" to the housekeeping and security register.`, userId);
      return made;
    }
    if (!uuidLike(input.id)) throw new UserFacingError("That service could not be found.");
    const [cur] = await tx.select().from(admBillServices).where(eq(admBillServices.id, input.id)).for("update");
    if (!cur) throw new UserFacingError("That service could not be found.");
    const parts: string[] = [];
    if (cur.name !== name) parts.push(`name "${cur.name}" to "${name}"`);
    if (cur.isActive !== !!input.isActive) parts.push(input.isActive ? "made active again" : "made inactive (no new bill can use it; the old ones keep it)");
    if (!parts.length) return { id: cur.id };
    await tx.update(admBillServices).set({ name, isActive: !!input.isActive, updatedAt: new Date() }).where(eq(admBillServices.id, cur.id));
    await admLog(tx, { kind: "bill_service", id: cur.id }, "changed", `Changed the service: ${parts.join("; ")}.`, userId);
    return { id: cur.id };
  });
}

// ---- Adding and revising a bill ------------------------------------------------------------------------------------------------

export interface VendorBillInput {
  vendorId: string;
  serviceId: string;
  /** yyyy-mm-01: the month the bill covers. */
  month: string;
  billNo: string;
  billDate: string;
  /** As typed ("12,500"). */
  amount: string;
  narration: string;
  fileId: string | null;
  /** The number of the Payment Desk request the bill was sent with, or "" for none. */
  adviceNo: string;
}

interface Checked {
  vendorId: string;
  serviceId: string;
  month: string;
  billNo: string;
  billDate: string;
  amountPaise: number;
  narration: string;
  fileId: string | null;
  paymentRequestId: string | null;
  vendorName: string;
  serviceName: string;
  adviceNo: string;
}

async function adviceByNumber(tx: DB | Tx, number: string): Promise<{ id: string; serialNo: string }> {
  const rows = await tx.select({ id: paRequests.id, serialNo: paRequests.serialNo }).from(paRequests).where(sql`lower(${paRequests.serialNo}) = lower(${number})`);
  if (!rows.length) throw new UserFacingError(`No Payment Desk request has the number ${number}. Please check the number, or leave it empty.`);
  if (rows.length > 1) throw new UserFacingError(`More than one Payment Desk request has the number ${number}. Please ask Payment Desk which one it is, or leave it empty.`);
  return rows[0];
}

async function check(tx: DB | Tx, input: VendorBillInput, today: string, own: { vendorId: string; serviceId: string } | null): Promise<Checked> {
  if (!uuidLike(input.vendorId)) throw new UserFacingError("Please choose the vendor.");
  if (!uuidLike(input.serviceId)) throw new UserFacingError("Please choose the service.");
  if (!isMonthStart(input.month)) throw new UserFacingError("Please choose the month the bill covers.");
  if (input.month > monthOf(today)) throw new UserFacingError("The month a bill covers cannot be a month that has not started.");
  if (monthTooOld(input.month, today)) throw new UserFacingError(`The month a bill covers is more than ${DATE_YEARS_BACK} years ago. Please check the year.`);
  const billNo = lineOf(input.billNo, BILL_NO_MAX, "the bill number");
  if (!billNo) throw new UserFacingError("Please enter the bill number.");
  if (!isIsoDay(input.billDate)) throw new UserFacingError("Please choose the date of the bill.");
  if (input.billDate > today) throw new UserFacingError("The date of a bill cannot be in the future. Please choose today or an earlier day.");
  if (dayTooOld(input.billDate, today)) throw new UserFacingError(`The date of a bill is more than ${DATE_YEARS_BACK} years ago. Please check the year.`);
  const paise = parseRupees(String(input.amount ?? ""));
  if (paise == null || paise <= 0) throw new UserFacingError("Please enter the amount as a number above zero, for example 12500 or 12500.50.");
  if (paise > MAX_BILL_PAISE) throw new UserFacingError("The amount looks too large. Please check it (the most that can be saved is 10,00,00,000 rupees for one bill).");
  const narration = textOf(input.narration, ADM_LIMIT.text, "the narration");
  const fileId = input.fileId || null;
  await checkAdmFiles(tx, [fileId], "That bill could not be found. Please upload it again.");
  const [vendor] = await tx.select().from(vendors).where(eq(vendors.id, input.vendorId));
  if (!vendor) throw new UserFacingError("That vendor could not be found in Purchase's vendor list. Please choose it again.");
  if (!vendor.isActive && vendor.id !== own?.vendorId) throw new UserFacingError("This vendor is no longer active in Purchase. Please choose another vendor.");
  const [service] = await tx.select().from(admBillServices).where(eq(admBillServices.id, input.serviceId));
  if (!service) throw new UserFacingError("That service could not be found. Please choose it again.");
  if (!service.isActive && service.id !== own?.serviceId) throw new UserFacingError("This service is no longer in use. Please choose another service.");
  const adviceNo = lineOf(input.adviceNo, 60, "the Payment Desk number");
  const advice = adviceNo ? await adviceByNumber(tx, adviceNo) : null;
  return { vendorId: vendor.id, serviceId: service.id, month: input.month, billNo, billDate: input.billDate, amountPaise: paise, narration, fileId, paymentRequestId: advice?.id ?? null, vendorName: vendor.name, serviceName: service.name, adviceNo: advice?.serialNo ?? "" };
}

/** Things worth a second look that do not stop the bill from being saved. */
async function warningsFor(tx: DB | Tx, v: Checked, selfId: string | null): Promise<string[]> {
  const out: string[] = [];
  const others = (cond: ReturnType<typeof and>) => tx.select({ id: admVendorBills.id, billNo: admVendorBills.billNo }).from(admVendorBills).where(selfId ? and(cond, ne(admVendorBills.id, selfId)) : cond);
  const sameMonth = await others(and(eq(admVendorBills.vendorId, v.vendorId), eq(admVendorBills.serviceId, v.serviceId), eq(admVendorBills.month, v.month)));
  if (sameMonth.length) out.push(`This vendor already has ${sameMonth.length === 1 ? "a bill" : `${sameMonth.length} bills`} for ${v.serviceName} in ${v.month.slice(0, 7)} (bill number ${sameMonth.map((b) => b.billNo).join(", ")}). It was saved: please check that it is not entered twice.`);
  const sameNo = await others(and(eq(admVendorBills.vendorId, v.vendorId), sql`lower(${admVendorBills.billNo}) = lower(${v.billNo})`));
  if (sameNo.length) out.push(`Bill number ${v.billNo} was already entered for this vendor. It was saved: please check that it is not entered twice.`);
  const [profile] = await tx.select({ status: purVendorProfiles.status }).from(purVendorProfiles).where(eq(purVendorProfiles.vendorId, v.vendorId));
  if (profile?.status !== "APPROVED") out.push("This vendor is not an approved vendor in Purchase yet.");
  const labels = (await tx.select({ label: purVendorServices.label }).from(purVendorServices).where(eq(purVendorServices.vendorId, v.vendorId))).map((r) => r.label);
  if (!vendorListsService(labels, v.serviceName)) out.push(`This vendor is not listed for ${v.serviceName} in Purchase.`);
  return out;
}

export async function addVendorBill(db: DB, userId: string, input: VendorBillInput, today: string = todayInIndia()): Promise<{ id: string; warnings: string[] }> {
  return db.transaction(async (tx) => {
    const v = await check(tx, input, today, null);
    const warnings = await warningsFor(tx, v, null);
    const [made] = await tx
      .insert(admVendorBills)
      .values({ vendorId: v.vendorId, serviceId: v.serviceId, month: v.month, billNo: v.billNo, billDate: v.billDate, amountPaise: v.amountPaise, narration: v.narration, fileId: v.fileId, paymentRequestId: v.paymentRequestId, createdBy: userId })
      .returning({ id: admVendorBills.id });
    await admLog(tx, { kind: "vendor_bill", id: made.id }, "added", `Bill ${v.billNo} of ${v.vendorName} for ${v.serviceName}, covering ${v.month.slice(0, 7)}, ${rupees(v.amountPaise)}.`, userId);
    return { id: made.id, warnings };
  });
}

const factsOf = (v: { vendorName: string; serviceName: string; month: string; billNo: string; billDate: string; amountPaise: number; narration: string; fileId: string | null; adviceNo: string }): BillFacts => ({
  vendorName: v.vendorName,
  serviceName: v.serviceName,
  month: v.month,
  billNo: v.billNo,
  billDate: v.billDate,
  amountPaise: v.amountPaise,
  narration: v.narration,
  fileId: v.fileId,
  adviceNo: v.adviceNo,
});

/** Revises a bill (the same bill, changed): a reason is needed; what changed, the old values and who did it stay in History. Nothing changed = nothing saved. */
export async function reviseVendorBill(db: DB, userId: string, id: string, input: VendorBillInput, reason: string, today: string = todayInIndia()): Promise<{ changed: boolean; warnings: string[] }> {
  if (!uuidLike(id)) throw new UserFacingError("That bill could not be found.");
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(admVendorBills).where(eq(admVendorBills.id, id)).for("update");
    if (!cur) throw new UserFacingError("That bill could not be found.");
    const v = await check(tx, input, today, { vendorId: cur.vendorId, serviceId: cur.serviceId });
    const [curVendor] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, cur.vendorId));
    const [curService] = await tx.select({ name: admBillServices.name }).from(admBillServices).where(eq(admBillServices.id, cur.serviceId));
    const curAdvice = cur.paymentRequestId ? ((await tx.select({ n: paRequests.serialNo }).from(paRequests).where(eq(paRequests.id, cur.paymentRequestId)))[0]?.n ?? "") : "";
    const parts = describeBillChange(
      factsOf({ vendorName: curVendor?.name ?? "A vendor", serviceName: curService?.name ?? "A service", month: cur.month, billNo: cur.billNo, billDate: cur.billDate, amountPaise: cur.amountPaise, narration: cur.narration, fileId: cur.fileId, adviceNo: curAdvice }),
      factsOf(v),
    );
    if (!parts.length) return { changed: false, warnings: [] };
    const warnings = await warningsFor(tx, v, id);
    await tx
      .update(admVendorBills)
      .set({ vendorId: v.vendorId, serviceId: v.serviceId, month: v.month, billNo: v.billNo, billDate: v.billDate, amountPaise: v.amountPaise, narration: v.narration, fileId: v.fileId, paymentRequestId: v.paymentRequestId, updatedAt: new Date() })
      .where(eq(admVendorBills.id, id));
    // The old bill file stays with this entry when it was replaced or removed, and opens with the same right as the bill's own file.
    const oldFile = cur.fileId && cur.fileId !== v.fileId ? cur.fileId : null;
    await admLog(tx, { kind: "vendor_bill", id }, "revised", `Revised the bill: ${parts.join("; ")}.`, userId, why, { fileId: oldFile, detailMax: HISTORY_QUOTE_MAX });
    return { changed: true, warnings };
  });
}

// ---- Reading -------------------------------------------------------------------------------------------------------------------

export interface VendorBillRow {
  id: string;
  vendorId: string;
  vendorName: string;
  serviceId: string;
  serviceName: string;
  month: string;
  billNo: string;
  billDate: string;
  amountPaise: number;
  narration: string;
  fileId: string | null;
  adviceNo: string;
  /** The linked Payment Desk request's state in plain words, read only; null when there is no link. */
  adviceState: string | null;
  createdByName: string;
  history: { id: number; detail: string; reason: string | null; by: string; at: string; fileId: string | null }[];
}

/** The bills that cover a month inside the period, newest month first, each with the state of its Payment Desk request and what was done to it. */
export async function vendorBillRowsIn(db: DB | Tx, period: Pick<ExpensePeriod, "start" | "end">): Promise<VendorBillRow[]> {
  const rows = await db
    .select({
      id: admVendorBills.id,
      vendorId: admVendorBills.vendorId,
      vendorName: vendors.name,
      serviceId: admVendorBills.serviceId,
      serviceName: admBillServices.name,
      month: admVendorBills.month,
      billNo: admVendorBills.billNo,
      billDate: admVendorBills.billDate,
      amountPaise: admVendorBills.amountPaise,
      narration: admVendorBills.narration,
      fileId: admVendorBills.fileId,
      requestId: admVendorBills.paymentRequestId,
    })
    .from(admVendorBills)
    .innerJoin(vendors, eq(vendors.id, admVendorBills.vendorId))
    .innerJoin(admBillServices, eq(admBillServices.id, admVendorBills.serviceId))
    .where(and(gte(admVendorBills.month, period.start), lt(admVendorBills.month, period.end)))
    .orderBy(desc(admVendorBills.month), desc(admVendorBills.billDate), desc(admVendorBills.createdAt));
  const ids = rows.map((r) => r.id);
  const history = ids.length ? await db.select().from(admHistory).where(and(eq(admHistory.entityKind, "vendor_bill"), inArray(admHistory.entityId, ids))).orderBy(asc(admHistory.id)) : [];
  const reqIds = [...new Set(rows.map((r) => r.requestId).filter((x): x is string => !!x))];
  const reqs = reqIds.length ? await db.select({ id: paRequests.id, serialNo: paRequests.serialNo, status: paRequests.status, paymentDoneAt: paRequests.paymentDoneAt }).from(paRequests).where(inArray(paRequests.id, reqIds)) : [];
  const reqOf = new Map(reqs.map((r) => [r.id, r]));
  return rows.map((r) => {
    const mine = history.filter((h) => h.entityId === r.id);
    const req = r.requestId ? reqOf.get(r.requestId) : undefined;
    return {
      id: r.id,
      vendorId: r.vendorId,
      vendorName: r.vendorName,
      serviceId: r.serviceId,
      serviceName: r.serviceName,
      month: r.month,
      billNo: r.billNo,
      billDate: r.billDate,
      amountPaise: r.amountPaise,
      narration: r.narration,
      fileId: r.fileId,
      adviceNo: req?.serialNo ?? "",
      adviceState: req ? adviceStateText({ status: req.status, paymentDoneAt: req.paymentDoneAt ? req.paymentDoneAt.toISOString() : null }) : null,
      createdByName: mine.find((h) => h.action === "added")?.byName ?? "",
      history: mine.map((h) => ({ id: h.id, detail: h.detail, reason: h.reason, by: h.byName, at: h.at.toISOString(), fileId: h.fileId })),
    };
  });
}

export async function vendorBillLinesIn(db: DB | Tx, period: Pick<ExpensePeriod, "start" | "end">): Promise<BillLine[]> {
  return db
    .select({ serviceId: admVendorBills.serviceId, serviceName: admBillServices.name, vendorId: admVendorBills.vendorId, vendorName: vendors.name, amountPaise: admVendorBills.amountPaise })
    .from(admVendorBills)
    .innerJoin(vendors, eq(vendors.id, admVendorBills.vendorId))
    .innerJoin(admBillServices, eq(admBillServices.id, admVendorBills.serviceId))
    .where(and(gte(admVendorBills.month, period.start), lt(admVendorBills.month, period.end)));
}

/**
 * What the bills of each month of a FINANCIAL year came to, for the year view (by the month a bill COVERS): `startYear` is the calendar year the financial year
 * starts in, and all twelve of its months are listed in order.
 */
export async function billMonthTotalsOfYear(db: DB | Tx, startYear: number, fyStartMonth: number = DEFAULT_FY_START_MONTH): Promise<{ month: string; totalPaise: number }[]> {
  const { start, end } = fyRange(startYear, fyStartMonth);
  const rows = await db
    .select({ month: sql<string>`to_char(${admVendorBills.month}, 'YYYY-MM-01')`, total: sql<string>`sum(${admVendorBills.amountPaise})` })
    .from(admVendorBills)
    .where(and(gte(admVendorBills.month, start), lt(admVendorBills.month, end)))
    .groupBy(sql`1`);
  const by = new Map(rows.map((r) => [r.month, Number(r.total)]));
  return fyMonths(startYear, fyStartMonth).map((month) => ({ month, totalPaise: by.get(month) ?? 0 }));
}

/** The oldest month a bill covers (yyyy-mm-01), or null when there is none (the list of financial years starts in the year that holds it). */
export async function firstBillMonth(db: DB | Tx): Promise<string | null> {
  const [r] = await db.select({ d: sql<string | null>`min(${admVendorBills.month})` }).from(admVendorBills);
  return r?.d ?? null;
}

/** The vendors that can be chosen (the active ones in Purchase's list), with the services Purchase lists for each and whether it is approved there. */
export async function vendorChoices(db: DB | Tx): Promise<{ id: string; name: string; approved: boolean; services: string[] }[]> {
  const list = await db.select({ id: vendors.id, name: vendors.name, status: purVendorProfiles.status }).from(vendors).leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id)).where(eq(vendors.isActive, true)).orderBy(vendors.name);
  const svc = list.length ? await db.select({ vendorId: purVendorServices.vendorId, label: purVendorServices.label }).from(purVendorServices).where(inArray(purVendorServices.vendorId, list.map((v) => v.id))) : [];
  return list.map((v) => ({ id: v.id, name: v.name, approved: v.status === "APPROVED", services: svc.filter((s) => s.vendorId === v.id).map((s) => s.label) }));
}
