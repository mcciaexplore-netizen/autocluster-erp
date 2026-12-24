/**
 * The customer type of a quotation's enquiry (else its company), read from the CRM, and the list rate it points to (Issue #113).
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { eq } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { crmCompanyTypes, crmCustomerTypes, leadCustomerTypes } from "./schema";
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

export async function rateKindForQuotation(tx: DB | Tx, companyId: string, leadId: string | null | undefined, companyName: string): Promise<RateKindResult> {
  return rateKindOf(await customerTypeNames(tx, companyId, leadId), companyName);
}
