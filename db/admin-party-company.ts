/**
 * The company a bill is made out to (Module 10, stage A3). A party of Admin (a tenant today; an incubatee later is the same shape) is not a customer of the
 * CRM, but an invoice, a payment and a dues list all belong to a company in the shared company list. So the first rent bill makes that company from the
 * party's own details, once, tagged with the party's kind ("Tenant"; the tag is a parameter). A company made this way is marked (adm_tenants.company_made),
 * and the CRM leaves it out of its "new companies" count and out of the enquiry form's company search, so it never counts as an enquiry or a sale.
 * The tag is only a label: the rate lists read the customer TYPE and the tags named OEM, Tier 1 and Tier 2, and nothing else.
 * Kept free of Next.js imports.
 */
import { and, eq, ilike, isNull, sql, type SQL } from "drizzle-orm";
import { companyKey } from "@/lib/crm/company-key";
import { GSTIN_REGEX } from "@/lib/india";
import { gstinProblem } from "@/lib/validation/customer";
import type { DB, Tx } from "./client";
import { createCompany, setCompanyGst } from "./crm-company-writer";
import { UserFacingError } from "./quote-writer";
import { crmCompanies, crmCustomerTags, type CrmCompany } from "./schema";
import { admLog } from "./admin-common";
import { admTenants } from "./schema-admin";

/** The label a company made from a tenant carries. */
export const TENANT_TAG = "Tenant";

/** For the CRM's own queries: true for every company except those made from a tenant. `col` is the company id column of the query. */
export const notMadeForTenant = (col: unknown): SQL => sql`not exists (select 1 from adm_tenants _t where _t.company_id = ${col} and _t.company_made)`;

/** The id of the tag with this name (any capitals), made when the list has none. */
export async function tagIdOf(tx: DB | Tx, name: string): Promise<string> {
  const [found] = await tx.select({ id: crmCustomerTags.id }).from(crmCustomerTags).where(ilike(crmCustomerTags.name, name.replace(/[%_\\]/g, "\\$&")));
  if (found) return found.id;
  const [last] = await tx.select({ n: sql<number>`coalesce(max(${crmCustomerTags.sortOrder}), 0)::int` }).from(crmCustomerTags);
  const [made] = await tx.insert(crmCustomerTags).values({ name, sortOrder: (last?.n ?? 0) + 1 }).returning({ id: crmCustomerTags.id });
  return made.id;
}

export interface PartyDetails {
  name: string;
  address: string;
  gstin: string;
  pan: string;
}

/** Makes the CRM company of a party, tagged `tagName`. Throws a plain sentence when the details cannot be a company (a GST number that is not one, a name already in the list). */
export async function makeCompanyForParty(tx: Tx, p: PartyDetails, tagName: string): Promise<CrmCompany> {
  const gstin = p.gstin.replace(/\s+/g, "").toUpperCase();
  if (gstin) {
    const bad = gstinProblem(gstin);
    if (bad) throw new UserFacingError(`The GST number of ${p.name} cannot be used for the bill: ${bad} Please correct it on the tenant, then make the drafts again.`);
  }
  const tag = await tagIdOf(tx, tagName);
  try {
    return await createCompany(tx, {
      name: p.name,
      addressLine1: p.address.trim().slice(0, 200) || null,
      stateCode: gstin && GSTIN_REGEX.test(gstin) ? gstin.slice(0, 2) : null,
      gstRegistered: gstin ? true : false,
      gstin: gstin || null,
      pan: p.pan.trim() || null,
      typeIds: [],
      tagIds: [tag],
    });
  } catch (e) {
    if (e instanceof UserFacingError && /already in the list of companies/.test(e.message)) {
      throw new UserFacingError(`A company named ${p.name} is already in the CRM company list. Open the tenant and choose "Use the existing company", then make the drafts again.`);
    }
    throw e;
  }
}

/** The company of a tenant: the one already linked, else made now from the tenant's details (tagged `tagName`) and linked. Runs inside the caller's transaction. */
export async function ensureTenantCompany(tx: Tx, tenantId: string, tagName: string = TENANT_TAG, userId: string | null = null): Promise<CrmCompany> {
  const [t] = await tx.select().from(admTenants).where(eq(admTenants.id, tenantId)).for("update");
  if (!t) throw new UserFacingError("This tenant could not be found.");
  if (t.companyId) {
    const [c] = await tx.select().from(crmCompanies).where(and(eq(crmCompanies.id, t.companyId), isNull(crmCompanies.deletedAt)));
    if (c) return c;
  }
  const c = await makeCompanyForParty(tx, { name: t.name, address: t.address, gstin: t.gstin, pan: t.pan }, tagName);
  await tx.update(admTenants).set({ companyId: c.id, companyMade: true, updatedAt: new Date() }).where(eq(admTenants.id, tenantId));
  await admLog(tx, { kind: "tenant", id: tenantId }, "company made", `A company was made in the CRM company list from this tenant (tagged ${tagName}), so bills and payments can be made out to it.`, userId);
  return c;
}

/**
 * A company MADE from a tenant follows the tenant's GST number: when the tenant is saved with a different number (or none), the company's GST number, its
 * "registered" flag and its state are brought in line, so the next bill is made to the right buyer. An existing company a person LINKED is never written to
 * (it belongs to the CRM; the tenant page warns when the numbers differ). Returns true when the company was changed. Runs inside the caller's transaction.
 */
export async function followTenantGst(tx: Tx, t: { id: string; name: string; companyId: string | null; companyMade: boolean }, gstin: string, userId: string | null): Promise<boolean> {
  if (!t.companyId || !t.companyMade) return false;
  const [c] = await tx.select().from(crmCompanies).where(and(eq(crmCompanies.id, t.companyId), isNull(crmCompanies.deletedAt)));
  if (!c) return false;
  const want = gstin.replace(/\s+/g, "").toUpperCase();
  if ((c.gstin ?? "") === want && (c.gstRegistered === true) === !!want) return false;
  if (want) {
    const bad = gstinProblem(want);
    if (bad) throw new UserFacingError(`The GST number of ${t.name} cannot be used for the bills: ${bad}`);
  }
  await setCompanyGst(tx, c.id, want ? { registered: true, gstin: want, stateCode: want.slice(0, 2) } : { registered: false });
  await admLog(tx, { kind: "tenant", id: t.id }, "company updated", `The GST number of the company made from this tenant was brought in line with the tenant's${want ? "" : " (none: the company is now marked not registered)"}.`, userId);
  return true;
}

/** The companies already in the CRM list under the tenant's name (the same name, whatever the capitals and punctuation): what "Use the existing company" offers. */
export async function companiesWithName(db: DB | Tx, name: string): Promise<{ id: string; name: string }[]> {
  const all = await db.select({ id: crmCompanies.id, name: crmCompanies.name }).from(crmCompanies).where(isNull(crmCompanies.deletedAt));
  const key = companyKey(name);
  return all.filter((c) => companyKey(c.name) === key);
}

/** A person links the tenant to a company that is already in the list. Nothing is tagged or marked: it stays an ordinary company of the CRM. */
export async function linkTenantCompany(db: DB, tenantId: string, companyId: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [t] = await tx.select().from(admTenants).where(eq(admTenants.id, tenantId)).for("update");
    if (!t) throw new UserFacingError("This tenant could not be found.");
    const [c] = await tx.select({ id: crmCompanies.id, name: crmCompanies.name }).from(crmCompanies).where(and(eq(crmCompanies.id, companyId), isNull(crmCompanies.deletedAt)));
    if (!c) throw new UserFacingError("This company could not be found. It may have been removed.");
    if (t.companyId === companyId) return;
    if (t.companyId) throw new UserFacingError("This tenant is already linked to a company. Bills made so far stay with it.");
    await tx.update(admTenants).set({ companyId, companyMade: false, updatedAt: new Date() }).where(eq(admTenants.id, tenantId));
    await admLog(tx, { kind: "tenant", id: tenantId }, "company linked", `This tenant was linked to the company ${c.name} that was already in the CRM company list.`, userId);
  });
}
