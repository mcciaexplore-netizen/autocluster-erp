/**
 * Read-only queries used by pages. Every function calls connection() so
 * Next.js always reads fresh data at request time (this is a live ERP,
 * nothing here should be prerendered or cached).
 */
import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { moneyView, need } from "@/lib/auth/guard";
import { blankKeys, type Blanked } from "@/lib/auth/redact";
import { connection } from "next/server";
import { db } from "@/db";
import {
  customerDepartments,
  customers,
  customerServices,
  departments,
  quotationItems,
  quotations,
  quoteCounters,
  services,
  settings,
  tickets,
} from "@/db/schema";
import { financialYear, formatQuoteNo } from "@/lib/pricing";
import { todayInIndia } from "@/lib/tickets";

export async function getSettings() {
  await connection();
  await need();
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  if (!row) throw new Error("Settings are missing. Run: npm run db:seed");
  return row;
}

/** The organisation using ERPOne (Settings > Organisation profile), shown under the product name. */
export async function getOrgName() {
  await connection();
  await need();
  const [row] = await db.select({ orgName: settings.orgName, showOrgName: settings.showOrgName }).from(settings).where(eq(settings.id, 1));
  return { name: row?.orgName ?? "", show: row?.showOrgName ?? true };
}

/** The organisation's address, phone and email (Settings > Organisation profile), for HR Studio's payslips. */
export async function getOrgProfile() {
  await connection();
  await need();
  const [row] = await db.select({ address: settings.orgAddress, phone: settings.orgPhone, email: settings.orgEmail }).from(settings).where(eq(settings.id, 1));
  return { address: (row?.address ?? "").trim(), phone: (row?.phone ?? "").trim(), email: (row?.email ?? "").trim() };
}

export async function getDepartments() {
  await connection();
  await need();
  // Lab screens (customers, orders, rate card, quotations): only lab departments, never office ones (Settings > Lists).
  return db.select().from(departments).where(eq(departments.isLab, true)).orderBy(asc(departments.sortOrder));
}

export async function getServices(opts: { activeOnly?: boolean } = {}) {
  await connection();
  const me = await need();
  const rows = await db
    .select()
    .from(services)
    .where(opts.activeOnly ? eq(services.isActive, true) : undefined)
    .orderBy(asc(services.sortOrder));
  // Rates are sale prices: removed on the server for people who may not see them.
  const sale = moneyView(me).sale;
  return rows.map((r) => ({ ...r, rateMsme: sale ? r.rateMsme : null, rateOem: sale ? r.rateOem : null }));
}

/** The rate card with its rates, for building quotations: needs "money.sale_prices". */
export async function getServicesWithRates(opts: { activeOnly?: boolean } = {}) {
  await connection();
  await need(["money.sale_prices"]);
  return db
    .select()
    .from(services)
    .where(opts.activeOnly ? eq(services.isActive, true) : undefined)
    .orderBy(asc(services.sortOrder));
}

export type CustomerFilters = {
  q?: string;
  dept?: string;
  category?: string;
  member?: string;
};

export async function listCustomers(f: CustomerFilters = {}) {
  await connection();
  await need(["customers.view"]);
  const where: (SQL | undefined)[] = [isNull(customers.deletedAt), eq(customers.status, "ACTIVE")];
  if (f.q?.trim()) {
    const term = `%${f.q.trim()}%`;
    const digits = f.q.replace(/\D/g, "");
    where.push(
      or(
        ilike(customers.companyName, term),
        ilike(customers.pocName, term),
        ilike(customers.gstin, term),
        digits.length >= 3 ? ilike(customers.pocPhone, `%${digits}%`) : undefined,
      ),
    );
  }
  if (f.category && ["OEM", "TIER1", "TIER2", "MSME"].includes(f.category)) {
    where.push(eq(customers.category, f.category as "OEM"));
  }
  if (f.member === "yes") where.push(eq(customers.isMcciaMember, true));
  if (f.member === "no") where.push(eq(customers.isMcciaMember, false));
  if (f.dept) {
    where.push(
      inArray(
        customers.id,
        db.select({ id: customerDepartments.customerId }).from(customerDepartments).where(eq(customerDepartments.deptCode, f.dept)),
      ),
    );
  }

  const rows = await db.select().from(customers).where(and(...where)).orderBy(asc(customers.companyName));
  const deptSort = await deptSorter();
  const depts = rows.length
    ? await db.select().from(customerDepartments).where(inArray(customerDepartments.customerId, rows.map((r) => r.id)))
    : [];
  return rows.map((r) => ({
    ...r,
    deptCodes: depts.filter((d) => d.customerId === r.id).map((d) => d.deptCode).sort(deptSort),
  }));
}

/** Departments in the order of the departments table (any number of them). */
async function deptSorter() {
  const order = new Map((await db.select({ code: departments.code, n: departments.sortOrder }).from(departments)).map((d) => [d.code, d.n]));
  return (a: string, b: string) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || a.localeCompare(b);
}

export async function getCustomer(id: string, opts: { includeDrafts?: boolean } = {}) {
  await connection();
  await need(["customers.view", "quotes.view", "crm.edit"]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.id, id), isNull(customers.deletedAt), opts.includeDrafts ? undefined : eq(customers.status, "ACTIVE")));
  if (!row) return null;
  const [depts, svcs, deptSort] = await Promise.all([
    db.select().from(customerDepartments).where(eq(customerDepartments.customerId, id)),
    db.select({ serviceId: customerServices.serviceId }).from(customerServices).where(eq(customerServices.customerId, id)),
    deptSorter(),
  ]);
  return {
    ...row,
    deptCodes: depts.map((d) => d.deptCode).sort(deptSort),
    serviceIds: svcs.map((s) => s.serviceId),
  };
}
export type CustomerWithLinks = NonNullable<Awaited<ReturnType<typeof getCustomer>>>;

/** All active customers with their departments and services, for the quotation builder picker. */
export async function getCustomersForPicker() {
  await connection();
  await need(["customers.view", "quotes.edit", "crm.edit"]);
  const rows = await db
    .select()
    .from(customers)
    .where(and(isNull(customers.deletedAt), eq(customers.status, "ACTIVE")))
    .orderBy(asc(customers.companyName));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [depts, svcs, deptSort] = await Promise.all([
    db.select().from(customerDepartments).where(inArray(customerDepartments.customerId, ids)),
    db.select().from(customerServices).where(inArray(customerServices.customerId, ids)),
    deptSorter(),
  ]);
  return rows.map((r) => ({
    ...r,
    deptCodes: depts.filter((d) => d.customerId === r.id).map((d) => d.deptCode).sort(deptSort),
    serviceIds: svcs.filter((s) => s.customerId === r.id).map((s) => s.serviceId),
  }));
}

export type QuotationFilters = {
  q?: string;
  status?: string;
  from?: string;
  to?: string;
  customerId?: string;
};

export async function listQuotations(f: QuotationFilters = {}) {
  await connection();
  const me = await need(["quotes.view", "customers.view"]);
  const sale = moneyView(me).sale;
  const where: (SQL | undefined)[] = [isNull(quotations.deletedAt)];
  if (f.q?.trim()) {
    const term = `%${f.q.trim()}%`;
    where.push(or(ilike(quotations.quoteNo, term), sql`${quotations.customerSnapshot}->>'companyName' ilike ${term}`));
  }
  if (f.status && ["DRAFT", "SENT", "ACCEPTED", "REJECTED"].includes(f.status)) {
    where.push(eq(quotations.status, f.status as "DRAFT"));
  }
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) where.push(gte(quotations.quoteDate, f.from));
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) where.push(lte(quotations.quoteDate, f.to));
  if (f.customerId) where.push(eq(quotations.customerId, f.customerId));
  return db
    .select({
      id: quotations.id,
      quoteNo: quotations.quoteNo,
      companyName: sql<string>`${quotations.customerSnapshot}->>'companyName'`,
      customerId: quotations.customerId,
      quoteDate: quotations.quoteDate,
      validUntil: quotations.validUntil,
      grandTotal: quotations.grandTotal,
      status: quotations.status,
      // Module 4: ACDRI's own sheet shows its version, approval state, cancellation and the customer's red flag.
      layout: quotations.layout,
      revLabel: quotations.revLabel,
      approvalState: quotations.approvalState,
      cancelled: sql<boolean>`${quotations.cancelledAt} is not null`,
      companyId: quotations.companyId,
      redFlag: sql<boolean>`coalesce((select c.red_flag from crm_companies c where c.id = ${quotations.companyId}), false)`,
    })
    .from(quotations)
    .where(and(...where))
    .orderBy(desc(quotations.quoteDate), desc(quotations.seq), desc(quotations.createdAt))
    .then((rows) => rows.map((r) => ({ ...r, grandTotal: sale ? r.grandTotal : null })));
}
export type QuotationListRow = Awaited<ReturnType<typeof listQuotations>>[number];

/** A quotation with all its prices (internal: callers check who may see what). */
async function loadQuotation(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [q] = await db.select().from(quotations).where(and(eq(quotations.id, id), isNull(quotations.deletedAt)));
  if (!q) return null;
  const [items, ticketRows] = await Promise.all([
    db.select().from(quotationItems).where(eq(quotationItems.quotationId, id)).orderBy(asc(quotationItems.sortOrder)),
    db
      .select({
        id: tickets.id,
        ticketNo: tickets.ticketNo,
        stage: tickets.stage,
        description: sql<string>`${tickets.snapshot}->>'description'`,
        totalAmount: tickets.totalAmount,
        cancelReason: tickets.cancelReason,
      })
      .from(tickets)
      .where(eq(tickets.quotationId, id))
      .orderBy(asc(tickets.seq)),
  ]);
  return { ...q, items, tickets: ticketRows, locked: ticketRows.length > 0 };
}

/** A quotation to show. For people who may not see sale prices, every price is removed (null). */
export async function getQuotation(id: string) {
  await connection();
  const me = await need(["quotes.view"]);
  const q = await loadQuotation(id);
  if (!q) return null;
  if (moneyView(me).sale) return { ...q, pricesHidden: false } as ShownQuotation;
  return {
    ...blankKeys(q, ["subtotal", "discountTotal", "taxableValue", "cgst", "sgst", "igst", "roundOff", "grandTotal"] as const),
    items: q.items.map((it) => blankKeys(it, ["listRate", "finalRate", "amount", "discountPct"] as const)),
    tickets: q.tickets.map((t) => blankKeys(t, ["totalAmount"] as const)),
    pricesHidden: true,
  } as ShownQuotation;
}
type FullQuotation = NonNullable<Awaited<ReturnType<typeof loadQuotation>>>;
type ShownQuotation = Blanked<Omit<FullQuotation, "items" | "tickets">, "subtotal" | "discountTotal" | "taxableValue" | "cgst" | "sgst" | "igst" | "roundOff" | "grandTotal"> & {
  items: Blanked<FullQuotation["items"][number], "listRate" | "finalRate" | "amount" | "discountPct">[];
  tickets: Blanked<FullQuotation["tickets"][number], "totalAmount">[];
  pricesHidden: boolean;
};

/** A quotation with all its prices (editing and the PDF): needs "money.sale_prices". */
export async function getQuotationWithPrices(id: string) {
  await connection();
  await need(["quotes.view"]);
  await need(["money.sale_prices"]);
  return loadQuotation(id);
}

export type QuotationWithItems = NonNullable<Awaited<ReturnType<typeof getQuotation>>>;

export async function getDashboardStats() {
  await connection();
  const me = await need();
  const monthStart = `${todayInIndia().slice(0, 7)}-01`; // this month in India, not in UTC
  const [[c], [m], [p]] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(customers)
      .where(and(isNull(customers.deletedAt), eq(customers.status, "ACTIVE"))),
    db
      .select({ n: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${quotations.grandTotal}), 0)` })
      .from(quotations)
      .where(and(isNull(quotations.deletedAt), gte(quotations.quoteDate, monthStart))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(quotations)
      .where(and(isNull(quotations.deletedAt), inArray(quotations.status, ["DRAFT", "SENT"]))),
  ]);
  return { customers: c.n, quotesThisMonth: m.n, totalThisMonth: moneyView(me).sale ? m.total : null, pending: p.n };
}

/** The number the next quotation will most likely get. The real number is only taken on save. */
export async function getNextQuoteNoPreview() {
  await connection();
  await need(["quotes.edit"]);
  const fy = financialYear(new Date(`${todayInIndia()}T00:00:00`));
  const [s] = await db.select({ prefix: settings.quotePrefix }).from(settings).where(eq(settings.id, 1));
  const [c] = await db.select().from(quoteCounters).where(eq(quoteCounters.fy, fy));
  return formatQuoteNo(s?.prefix ?? "ACDRI/QT", fy, (c?.lastSeq ?? 0) + 1);
}
