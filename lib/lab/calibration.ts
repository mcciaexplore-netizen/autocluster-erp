/**
 * Equipment calibration, as the lab forms show it. The calibration due date of each machine is typed in Settings > Projects (facility
 * list); scheduling calibration is a later module. Here only: is the date there, and is it still valid on the day of the test?
 * Dates are plain YYYY-MM-DD texts (India's day), so a plain comparison is right.
 */
export type CalibrationState = "OK" | "MISSING" | "EXPIRED";

/** OK when the due date is on or after the test date; EXPIRED when before; MISSING when there is no date. */
export function calibrationState(dueOn: string | null | undefined, testDate: string): CalibrationState {
  if (!dueOn) return "MISSING";
  return dueOn < testDate ? "EXPIRED" : "OK";
}

export interface EquipmentLike {
  name: string;
  machineCode?: string | null;
  calibrationDueOn: string | null;
}

const label = (e: EquipmentLike) => (e.machineCode ? `${e.name} (${e.machineCode})` : e.name);

/** A clear warning for one machine, or null when its calibration is fine. */
export function calibrationWarning(e: EquipmentLike, testDate: string, formatDate: (d: string) => string = (d) => d): string | null {
  const s = calibrationState(e.calibrationDueOn, testDate);
  if (s === "OK") return null;
  if (s === "MISSING") return `${label(e)} has no calibration due date, so its calibration cannot be shown as valid.`;
  return `${label(e)} was due for calibration on ${formatDate(e.calibrationDueOn!)}, before the test date ${formatDate(testDate)}.`;
}

/** Every warning of a list of machines. */
export function calibrationWarnings(list: readonly EquipmentLike[], testDate: string, formatDate?: (d: string) => string): string[] {
  return list.map((e) => calibrationWarning(e, testDate, formatDate)).filter((w): w is string => !!w);
}
