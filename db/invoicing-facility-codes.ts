/**
 * The SAC code of each facility on the rate card (the facilities of Settings > Quotations). Accounts assigns the codes in Settings >
 * Invoicing; a sales order made from a quotation takes the code of the facility each line used. A facility with no code does not take the
 * quotation's: its code is typed on the line (Issue #164). A code must be one that is in the HSN / SAC list. Kept free of Next.js imports.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { invLog, SETTING_ENTITY } from "./invoicing-common";
import { UserFacingError } from "./quote-writer";
import { invoiceFacilityCodes, invoiceTaxCodes, quoteFacilities } from "./schema";

export const FACILITY_CODE_MAX = 20;

/** How a facility name is compared: trimmed, one space between words, no difference between capitals and small letters. */
export const facilityKey = (name: string | null | undefined) => (name ?? "").replace(/\s+/g, " ").trim().toLowerCase();

export interface FacilityCodeRow {
  id: string;
  deptCode: string;
  name: string;
  isActive: boolean;
  code: string;
  /** The GST rate of that code in the list, when it has exactly one; "" otherwise. */
  gstRate: string;
}

export async function listFacilityCodes(db: DB | Tx): Promise<FacilityCodeRow[]> {
  const rows = await db
    .select({ id: quoteFacilities.id, deptCode: quoteFacilities.deptCode, name: quoteFacilities.name, isActive: quoteFacilities.isActive, code: invoiceFacilityCodes.code })
    .from(quoteFacilities)
    .leftJoin(invoiceFacilityCodes, eq(invoiceFacilityCodes.facilityId, quoteFacilities.id))
    .orderBy(asc(quoteFacilities.deptCode), asc(quoteFacilities.sortOrder), asc(quoteFacilities.name));
  const rates = await db
    .select({ code: invoiceTaxCodes.code, rate: sql<string[]>`array_agg(distinct ${invoiceTaxCodes.gstRate}::text) filter (where ${invoiceTaxCodes.gstRate} is not null)` })
    .from(invoiceTaxCodes)
    .where(eq(invoiceTaxCodes.isActive, true))
    .groupBy(invoiceTaxCodes.code);
  const rateOf = new Map(rates.map((r) => [r.code, r.rate?.length === 1 ? r.rate[0] : ""]));
  return rows.map((r) => ({ ...r, code: r.code ?? "", gstRate: r.code ? (rateOf.get(r.code) ?? "") : "" }));
}

/** An empty code takes the assignment away. A code must be in the HSN / SAC list (an item that is switched on). */
export async function saveFacilityCode(db: DB, facilityId: string, rawCode: string): Promise<void> {
  const code = rawCode.replace(/\s+/g, "").trim();
  if (code.length > FACILITY_CODE_MAX) throw new UserFacingError(`Please keep the code under ${FACILITY_CODE_MAX} characters.`);
  await db.transaction(async (tx) => {
    const [f] = await tx.select({ name: quoteFacilities.name, deptCode: quoteFacilities.deptCode }).from(quoteFacilities).where(eq(quoteFacilities.id, facilityId));
    if (!f) throw new UserFacingError("This facility could not be found. It may have been removed.");
    if (!code) {
      const gone = await tx.delete(invoiceFacilityCodes).where(eq(invoiceFacilityCodes.facilityId, facilityId)).returning({ id: invoiceFacilityCodes.facilityId });
      if (gone.length) await invLog(tx, { type: SETTING_ENTITY, id: "invoicing" }, "changed", `Took away the SAC code of the facility ${f.name} (${f.deptCode}).`);
      return;
    }
    const [inList] = await tx.select({ id: invoiceTaxCodes.id }).from(invoiceTaxCodes).where(and(eq(invoiceTaxCodes.code, code), eq(invoiceTaxCodes.isActive, true))).limit(1);
    if (!inList) throw new UserFacingError("This code is not in the HSN / SAC list. Please add it there first, or type a code from the list.");
    const [before] = await tx.select({ code: invoiceFacilityCodes.code }).from(invoiceFacilityCodes).where(eq(invoiceFacilityCodes.facilityId, facilityId));
    if (before?.code === code) return;
    await tx
      .insert(invoiceFacilityCodes)
      .values({ facilityId, code })
      .onConflictDoUpdate({ target: invoiceFacilityCodes.facilityId, set: { code, updatedAt: new Date() } });
    await invLog(tx, { type: SETTING_ENTITY, id: "invoicing" }, "changed", `Set the SAC code of the facility ${f.name} (${f.deptCode}) to ${code}.`);
  });
}

/** The facilities on a department's list, by name. */
export async function facilityNamesOf(db: DB | Tx, deptCode: string): Promise<Set<string>> {
  return new Set((await db.select({ name: quoteFacilities.name }).from(quoteFacilities).where(and(eq(quoteFacilities.deptCode, deptCode), eq(quoteFacilities.isActive, true)))).map((r) => facilityKey(r.name)));
}

/** The code of each facility of a department, by facility name: what a line that used the facility takes. */
export async function facilityCodesOf(db: DB | Tx, deptCode: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ name: quoteFacilities.name, code: invoiceFacilityCodes.code })
    .from(invoiceFacilityCodes)
    .innerJoin(quoteFacilities, eq(quoteFacilities.id, invoiceFacilityCodes.facilityId))
    .where(eq(quoteFacilities.deptCode, deptCode));
  const out = new Map<string, string>();
  const clash = new Set<string>();
  for (const r of rows) {
    const k = facilityKey(r.name);
    if (out.has(k) && out.get(k) !== r.code) clash.add(k);
    out.set(k, r.code);
  }
  // Two facilities of one name with different codes: nobody can tell which one a quotation line meant, so none is used.
  for (const k of clash) out.delete(k);
  return out;
}
