/**
 * Settings > Maintenance (Module 9): the equipment ID pattern, the request number prefix, the default calibration interval, the reminder
 * lead days and the hard-block policy. Every change is kept in History. Kept free of Next.js imports.
 */
import { eq } from "drizzle-orm";
import { patternProblem } from "../lib/maintenance/equipment-id";
import { isPolicy, POLICY_LABEL } from "../lib/maintenance/states";
import type { DB } from "./client";
import { getMntSettings, mntLog } from "./maintenance-common";
import { UserFacingError } from "./quote-writer";
import { mntSettings } from "./schema";

/** History needs an id for what it is about; the settings are one row, so they share this one. */
export const MNT_SETTINGS_ENTITY = "00000000-0000-4000-8000-000000000009";

export interface MntSettingsInput {
  equipmentIdPattern: string;
  requestPrefix: string;
  defaultIntervalMonths: number;
  calibrationLeadDays: number;
  amcLeadDays: number;
  pmLeadDays: number;
  hardBlockPolicy: string;
}

const whole = (v: unknown, min: number, max: number, what: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new UserFacingError(`${what} must be a whole number from ${min} to ${max}.`);
  return v;
};

export async function saveMntSettings(db: DB, userId: string, input: MntSettingsInput): Promise<void> {
  const pattern = String(input.equipmentIdPattern ?? "").trim();
  const bad = patternProblem(pattern);
  if (bad) throw new UserFacingError(bad);
  const prefix = String(input.requestPrefix ?? "").trim();
  if (!/^[A-Za-z0-9]{1,10}$/.test(prefix)) throw new UserFacingError("The request number prefix is 1 to 10 letters or digits, for example MR.");
  const v = {
    equipmentIdPattern: pattern,
    requestPrefix: prefix,
    defaultIntervalMonths: whole(input.defaultIntervalMonths, 1, 120, "The default calibration interval (months)"),
    calibrationLeadDays: whole(input.calibrationLeadDays, 0, 365, "The calibration reminder days"),
    amcLeadDays: whole(input.amcLeadDays, 0, 365, "The AMC reminder days"),
    pmLeadDays: whole(input.pmLeadDays, 0, 365, "The preventive maintenance reminder days"),
    hardBlockPolicy: String(input.hardBlockPolicy ?? ""),
  };
  const policy = v.hardBlockPolicy;
  if (!isPolicy(policy)) throw new UserFacingError("Please choose what happens when a machine is out of calibration.");
  await db.transaction(async (tx) => {
    const cur = await getMntSettings(tx);
    const bits: string[] = [];
    const diff = (label: string, a: string | number, b: string | number) => {
      if (a !== b) bits.push(`${label}: ${a === "" ? "empty" : a} to ${b === "" ? "empty" : b}`);
    };
    diff("equipment ID pattern", cur.equipmentIdPattern, v.equipmentIdPattern);
    diff("request number prefix", cur.requestPrefix, v.requestPrefix);
    diff("default calibration interval (months)", cur.defaultIntervalMonths, v.defaultIntervalMonths);
    diff("calibration reminder days", cur.calibrationLeadDays, v.calibrationLeadDays);
    diff("AMC reminder days", cur.amcLeadDays, v.amcLeadDays);
    diff("preventive maintenance reminder days", cur.pmLeadDays, v.pmLeadDays);
    diff("when a machine is out of calibration", POLICY_LABEL[cur.hardBlockPolicy as keyof typeof POLICY_LABEL] ?? cur.hardBlockPolicy, POLICY_LABEL[policy]);
    await tx.update(mntSettings).set({ ...v, updatedAt: new Date() }).where(eq(mntSettings.id, 1));
    await mntLog(tx, { kind: "settings", id: MNT_SETTINGS_ENTITY }, "changed", bits.length ? `Maintenance settings changed. ${bits.join("; ")}.` : "Maintenance settings saved with no changes.", userId);
  });
}
