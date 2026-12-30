/**
 * The one customer record of a CRM company (Issue #128). Saving a quotation makes a draft customer for the company; "Convert to customer"
 * must finish that one, never add a second. Kept free of Next.js imports.
 */
import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import { isMsmeName } from "@/lib/quotes/rate-kind";
import type { DB, Tx } from "./client";
import { crmCompanies, crmCompanyTypes, crmCustomerTypes, customerDepartments, customers, customerServices, leadCustomerTypes, leads } from "./schema";

/** The company's customer that is not deleted: the one it is linked to, else a finished one before a draft, else the oldest. */
export async function customerOfCompany(db: DB | Tx, companyId: string) {
  const [company] = await db.select({ customerId: crmCompanies.customerId }).from(crmCompanies).where(eq(crmCompanies.id, companyId));
  if (!company) return null;
  const mine = company.customerId ? or(eq(customers.id, company.customerId), eq(customers.crmCompanyId, companyId)) : eq(customers.crmCompanyId, companyId);
  const linkedFirst = company.customerId ? [desc(sql`${customers.id} = ${company.customerId}`)] : [];
  const [row] = await db
    .select()
    .from(customers)
    .where(and(isNull(customers.deletedAt), mine))
    .orderBy(...linkedFirst, desc(sql`${customers.status} = 'ACTIVE'`), asc(customers.createdAt), asc(customers.id))
    .limit(1);
  return row ?? null;
}

/** What the customer form can start from for an enquiry: its company, the company's customer (draft or finished), and the customer types. */
export async function leadCustomerStart(db: DB | Tx, leadId: string) {
  const [lead] = await db.select({ companyId: leads.companyId }).from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt)));
  if (!lead?.companyId) return { company: null, customer: null, deptCodes: [], serviceIds: [], typeNames: [] };
  const [company] = await db.select().from(crmCompanies).where(eq(crmCompanies.id, lead.companyId));
  const customer = await customerOfCompany(db, lead.companyId);
  const [own, ofCompany, depts, servs] = await Promise.all([
    db.select({ name: crmCustomerTypes.name }).from(leadCustomerTypes).innerJoin(crmCustomerTypes, eq(crmCustomerTypes.id, leadCustomerTypes.typeId)).where(eq(leadCustomerTypes.leadId, leadId)),
    db.select({ name: crmCustomerTypes.name }).from(crmCompanyTypes).innerJoin(crmCustomerTypes, eq(crmCustomerTypes.id, crmCompanyTypes.typeId)).where(eq(crmCompanyTypes.companyId, lead.companyId)),
    customer ? db.select({ code: customerDepartments.deptCode }).from(customerDepartments).where(eq(customerDepartments.customerId, customer.id)) : [],
    customer ? db.select({ id: customerServices.serviceId }).from(customerServices).where(eq(customerServices.customerId, customer.id)) : [],
  ]);
  return { company: company ?? null, customer, deptCodes: depts.map((d) => d.code), serviceIds: servs.map((s) => s.id), typeNames: (own.length ? own : ofCompany).map((t) => t.name) };
}

/** The customer form's category from the CRM's customer types; undefined when they do not say one clearly (both MSME and OEM / Tier). */
export function categoryFromTypes(names: readonly string[]): "OEM" | "TIER1" | "TIER2" | "MSME" | undefined {
  const has = (n: string) => names.some((x) => x.trim().toLowerCase() === n);
  const bigger = has("oem") ? "OEM" : has("tier 1") ? "TIER1" : has("tier 2") ? "TIER2" : undefined;
  if (names.some(isMsmeName)) return bigger ? undefined : "MSME";
  return bigger;
}
