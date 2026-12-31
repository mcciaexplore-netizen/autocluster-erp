/**
 * Settings > Admin > Rent bills (stage A3): the department the bills are made under, the state of the rented property (the place of supply), the HSN / SAC
 * code and the GST rate of the rent line and of the electricity line, and the days to pay. Accounts set the tax parts. Nothing has a value until it is typed.
 * Kept free of Next.js imports.
 */
import { eq } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { stateByCode } from "../lib/india";
import type { DB } from "./client";
import { ADMIN_AREA, getAdmSettings } from "./admin-common";
import { UserFacingError } from "./quote-writer";
import { departments } from "./schema";
import { admSettings } from "./schema-admin";

export interface BillSettingsInput {
  deptCode: string | null;
  placeOfSupplyCode: string | null;
  rentHsnSac: string;
  rentGstPct: number | null;
  electricityHsnSac: string;
  electricityGstPct: number | null;
  creditDays: number | null;
}

const code = (v: string, what: string): string => {
  const t = v.replace(/\s+/g, "");
  if (t && !/^[0-9]{4,8}$/.test(t)) throw new UserFacingError(`The ${what} code has 4 to 8 digits, for example 9972. Leave it empty until Accounts has it.`);
  return t;
};
const pct = (v: number | null, what: string): string | null => {
  if (v == null) return null;
  if (!Number.isFinite(v) || v < 0 || v > 100 || Math.round(v * 100) !== v * 100) throw new UserFacingError(`The GST rate of ${what} is a number from 0 to 100 with at most two decimals. Write 0 if there is no GST on it.`);
  return v.toFixed(2);
};

export async function saveBillSettings(db: DB, input: BillSettingsInput): Promise<void> {
  const dept = input.deptCode || null;
  if (dept) {
    const [d] = await db.select({ code: departments.code, active: departments.isActive }).from(departments).where(eq(departments.code, dept));
    if (!d || !d.active) throw new UserFacingError("Please choose the department from the list.");
  }
  const place = input.placeOfSupplyCode || null;
  if (place && !stateByCode(place)) throw new UserFacingError("Please choose the state of the rented property from the list.");
  if (input.creditDays != null && (!Number.isInteger(input.creditDays) || input.creditDays < 0 || input.creditDays > 365)) throw new UserFacingError("The days to pay are a whole number from 0 to 365. Leave it empty to use the usual days of Settings > Invoicing.");
  const next = {
    billDeptCode: dept,
    billPlaceOfSupply: place,
    rentHsnSac: code(input.rentHsnSac, "rent"),
    rentGstPct: pct(input.rentGstPct, "the rent"),
    electricityHsnSac: code(input.electricityHsnSac, "electricity"),
    electricityGstPct: pct(input.electricityGstPct, "the electricity"),
    billCreditDays: input.creditDays,
  };
  await db.transaction(async (tx) => {
    const cur = await getAdmSettings(tx);
    const same =
      (cur.billDeptCode ?? null) === next.billDeptCode &&
      (cur.billPlaceOfSupply ?? null) === next.billPlaceOfSupply &&
      cur.rentHsnSac === next.rentHsnSac &&
      (cur.rentGstPct == null ? null : Number(cur.rentGstPct)) === (next.rentGstPct == null ? null : Number(next.rentGstPct)) &&
      cur.electricityHsnSac === next.electricityHsnSac &&
      (cur.electricityGstPct == null ? null : Number(cur.electricityGstPct)) === (next.electricityGstPct == null ? null : Number(next.electricityGstPct)) &&
      (cur.billCreditDays ?? null) === next.billCreditDays;
    if (same) return;
    await tx.update(admSettings).set({ ...next, updatedAt: new Date() }).where(eq(admSettings.id, 1));
    await reportActivity(tx, { area: ADMIN_AREA, action: "changed", summary: "The rent bill settings (department, place of supply, tax codes and rates, days to pay) were changed.", entityType: "adm_settings", entityId: "1" });
  });
}
