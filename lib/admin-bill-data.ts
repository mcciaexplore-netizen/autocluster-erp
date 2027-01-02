/**
 * What the rent bill screens read (stage A3): the month's bills, a tenant's billing panel (the company, every bill, and what is owed or paid in advance),
 * and the rent bill settings. Reads only. A server file.
 */
import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { agreementsWithoutBill } from "@/db/admin-bill-notices";
import { getAdmSettings, getFyStartMonth } from "@/db/admin-common";
import { companiesWithName } from "@/db/admin-party-company";
import { billRowsWhere, tenantBillTotals } from "@/db/admin-rent-bill-read";
import { billSettingsOf } from "@/db/admin-rent-bill-writer";
import { crmCompanies, departments } from "@/db/schema";
import { admAgreements, admRentBills, admTenants } from "@/db/schema-admin";
import { partyIs } from "@/db/admin-party";
import { needAdmin } from "@/lib/admin-module-data";
import { canAdmin } from "@/lib/admin/access";
import type { BillSettingsView, BillsPageData, FinancialYearView, TenantBillingView } from "@/lib/admin/bill-views";
import { isMonthStart, monthLabel, monthOf, settingsProblem } from "@/lib/admin/rent-bill";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { INDIAN_STATES } from "@/lib/india";
import { moduleOn } from "@/lib/module-switches";
import { todayInIndia } from "@/lib/tickets";
import { forbidden, notFound } from "next/navigation";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function lastMonths(today: string): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  let m = monthOf(today);
  for (let i = 0; i < 18; i++) {
    out.push({ value: m, label: monthLabel(m) });
    const y = Number(m.slice(0, 4));
    const mm = Number(m.slice(5, 7));
    m = mm === 1 ? `${y - 1}-12-01` : `${y}-${String(mm - 1).padStart(2, "0")}-01`;
  }
  return out;
}

/** /admin/bills: one month's rent bills, with the button that makes the month's drafts. */
export async function getBillsPage(monthParam?: string): Promise<BillsPageData> {
  const me = await needAdmin("admin.view");
  const today = todayInIndia();
  const current = monthOf(today);
  const month = isMonthStart(monthParam) && monthParam <= current ? monthParam : current;
  const [rows, waiting, settings] = await Promise.all([billRowsWhere(db, and(eq(admRentBills.month, month), partyIs("TENANT"))!), agreementsWithoutBill(db, month), getAdmSettings(db)]);
  return {
    can: { manage: canAdmin(me, "admin.manage"), seeInvoice: can(me, "invoicing.view") },
    today,
    month,
    months: lastMonths(today),
    settingsProblem: settingsProblem(billSettingsOf(settings)),
    waiting: waiting.length,
    rows,
  };
}

const gstKey = (s: string) => s.replace(/\s+/g, "").toUpperCase();

/** The tenant has a GST number and the company's is another (or none): said in plain words, so nobody is surprised by what a bill carries. */
export function gstWarningOf(tenantGstin: string, companyGstin: string, made: boolean): string | null {
  const t = gstKey(tenantGstin);
  const c = gstKey(companyGstin);
  if (!t || t === c) return null;
  const same = `The GST number on this tenant (${t}) is not the one on the company the bills are made out to (${c || "none"}). Bills carry the company's.`;
  return made ? `${same} Save the tenant again to bring the company in line.` : `${same} This is an existing company, so it is never changed from here: correct it in the CRM company if the tenant's number is the right one.`;
}

/** The billing part of a tenant's page: the company, every rent bill, and what is owed or paid in advance. */
export async function getTenantBilling(tenantId: string): Promise<TenantBillingView> {
  const me = await needAdmin("admin.view");
  if (!UUID_RE.test(tenantId)) notFound();
  const [t] = await db.select().from(admTenants).where(eq(admTenants.id, tenantId));
  if (!t) notFound();
  const manage = canAdmin(me, "admin.manage");
  const [company] = t.companyId ? await db.select({ id: crmCompanies.id, name: crmCompanies.name, gstin: crmCompanies.gstin }).from(crmCompanies).where(and(eq(crmCompanies.id, t.companyId), isNull(crmCompanies.deletedAt))) : [];
  const agreementIds = (await db.select({ id: admAgreements.id }).from(admAgreements).where(eq(admAgreements.tenantId, tenantId))).map((a) => a.id);
  const bills = agreementIds.length ? await billRowsWhere(db, inArray(admRentBills.agreementId, agreementIds)) : [];
  return {
    can: { manage, seeInvoice: can(me, "invoicing.view") },
    company: company ? { id: company.id, name: company.name, made: t.companyMade } : null,
    gstWarning: company ? gstWarningOf(t.gstin, company.gstin ?? "", t.companyMade) : null,
    candidates: manage && !company ? await companiesWithName(db, t.name) : [],
    bills,
    totals: tenantBillTotals(bills),
  };
}

/** Who may open Settings > Admin: Admin (the reminders) or Accounts (the tax parts of the rent bills), and only while the Admin module is on. */
async function needAdminSettings() {
  const me = await need(["admin.settings", "invoicing.settings"]);
  if (!(await moduleOn("admin"))) forbidden();
  return me;
}

/** What the person may change on Settings > Admin: the reminders are Admin's own; the rent bill settings are Admin's and Accounts'. */
export async function getAdminSettingsAccess(): Promise<{ canReminders: boolean }> {
  const me = await needAdminSettings();
  return { canReminders: can(me, "admin.settings") };
}

/** The month the financial year starts in, for the form on Settings > Admin (Admin and Accounts both see and set it). */
export async function getFinancialYearView(): Promise<FinancialYearView> {
  await needAdminSettings();
  return { month: await getFyStartMonth(db) };
}

/** The rent bill settings for the form on Settings > Admin. */
export async function getBillSettingsView(): Promise<BillSettingsView> {
  await needAdminSettings();
  const s = await getAdmSettings(db);
  const depts = await db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(departments.sortOrder);
  return {
    deptCode: s.billDeptCode ?? "",
    placeOfSupplyCode: s.billPlaceOfSupply ?? "",
    rentHsnSac: s.rentHsnSac,
    rentGstPct: s.rentGstPct == null ? "" : String(Number(s.rentGstPct)),
    electricityHsnSac: s.electricityHsnSac,
    electricityGstPct: s.electricityGstPct == null ? "" : String(Number(s.electricityGstPct)),
    creditDays: s.billCreditDays == null ? "" : String(s.billCreditDays),
    departments: depts,
    states: INDIAN_STATES,
  };
}
