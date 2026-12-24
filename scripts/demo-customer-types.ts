/**
 * Demo customers each carry exactly ONE price type, MSME or OEM, in the CRM's customer types, so a demo quotation can pick its list rate
 * (Issue #113). Demo scripts only: it is never run against a shared database. A customer that already has the wanted type, and no other
 * price type, is left as it is; the "MCCIA member" type and every other type are never touched.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "../db/client";
import * as s from "../db/schema";
import { rateKindOf } from "../lib/quotes/rate-kind";

export type DemoRateType = "MSME" | "OEM";

const kindOfName = (name: string) => rateKindOf([name], "").kind;

/** True when the company carries the wanted price type and no other price type (or the type is not on the CRM's list, which a script cannot add). */
export async function hasDemoRateType(db: DB, companyId: string, want: DemoRateType): Promise<boolean> {
  const list = await db.select({ id: s.crmCustomerTypes.id, name: s.crmCustomerTypes.name }).from(s.crmCustomerTypes);
  if (!list.some((t) => t.name === want)) return true;
  const own = await db.select({ name: s.crmCustomerTypes.name }).from(s.crmCompanyTypes).innerJoin(s.crmCustomerTypes, eq(s.crmCustomerTypes.id, s.crmCompanyTypes.typeId)).where(eq(s.crmCompanyTypes.companyId, companyId));
  const kinds = own.map((t) => kindOfName(t.name)).filter((k) => k !== null);
  return kinds.length === 1 && kinds[0] === want;
}

/** Gives the company the wanted price type, and takes away a price type of the other kind that an earlier version of the demo gave it. */
export async function ensureDemoRateType(db: DB, companyId: string, want: DemoRateType): Promise<void> {
  const list = await db.select({ id: s.crmCustomerTypes.id, name: s.crmCustomerTypes.name }).from(s.crmCustomerTypes);
  const wanted = list.find((t) => t.name === want);
  if (!wanted) return;
  const other = list.filter((t) => t.id !== wanted.id && kindOfName(t.name) !== null).map((t) => t.id);
  if (other.length) await db.delete(s.crmCompanyTypes).where(and(eq(s.crmCompanyTypes.companyId, companyId), inArray(s.crmCompanyTypes.typeId, other)));
  await db.insert(s.crmCompanyTypes).values({ companyId, typeId: wanted.id }).onConflictDoNothing();
}
