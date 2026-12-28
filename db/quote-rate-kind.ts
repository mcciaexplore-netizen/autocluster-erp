/**
 * The customer type of a quotation's enquiry (else its company) and the company's customer tags, read from the CRM, and the list rate they point to (Issue #113).
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { eq } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { crmCompanyTags, crmCompanyTypes, crmCustomerTags, crmCustomerTypes, leadCustomerTypes } from "./schema";
import { rateKindOf, type RateKindResult } from "@/lib/quotes/rate-kind";

/** The names of the customer types: the enquiry's own when it has any, else the company's. */
export async function customerTypeNames(tx: DB | Tx, companyId: string, leadId: string | null | undefined): Promise<string[]> {
  if (leadId) {
    const own = await tx
      .select({ name: crmCustomerTypes.name })
      .from(leadCustomerTypes)
      .innerJoin(crmCustomerTypes, eq(crmCustomerTypes.id, leadCustomerTypes.typeId))
      .where(eq(leadCustomerTypes.leadId, leadId));
    if (own.length) return own.map((t) => t.name);
  }
  const rows = await tx
    .select({ name: crmCustomerTypes.name })
    .from(crmCompanyTypes)
    .innerJoin(crmCustomerTypes, eq(crmCustomerTypes.id, crmCompanyTypes.typeId))
    .where(eq(crmCompanyTypes.companyId, companyId));
  return rows.map((t) => t.name);
}

/** The names of the company's customer tags (Settings > CRM > Customer tags: OEM, Tier 1, Tier 2 ... are tags there, not types). */
export async function customerTagNames(tx: DB | Tx, companyId: string): Promise<string[]> {
  const rows = await tx
    .select({ name: crmCustomerTags.name })
    .from(crmCompanyTags)
    .innerJoin(crmCustomerTags, eq(crmCustomerTags.id, crmCompanyTags.tagId))
    .where(eq(crmCompanyTags.companyId, companyId));
  return rows.map((t) => t.name);
}

export async function rateKindForQuotation(tx: DB | Tx, companyId: string, leadId: string | null | undefined, companyName: string): Promise<RateKindResult> {
  return rateKindOf(await customerTypeNames(tx, companyId, leadId), companyName, await customerTagNames(tx, companyId));
}
