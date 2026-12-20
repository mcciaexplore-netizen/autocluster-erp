/** The words and colours of Maintenance's statuses. Plain data: safe in the browser, the server and the tests. */

export const EQUIPMENT_STATUSES = ["IN_SERVICE", "UNDER_MAINTENANCE", "OUT_OF_CALIBRATION", "RETIRED"] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];
export const EQUIPMENT_STATUS_LABEL: Record<EquipmentStatus, string> = {
  IN_SERVICE: "In service",
  UNDER_MAINTENANCE: "Under maintenance",
  OUT_OF_CALIBRATION: "Out of calibration",
  RETIRED: "Retired",
};
export const EQUIPMENT_STATUS_TONE: Record<EquipmentStatus, "ok" | "soon" | "late" | "cancelled"> = { IN_SERVICE: "ok", UNDER_MAINTENANCE: "soon", OUT_OF_CALIBRATION: "late", RETIRED: "cancelled" };
export const isEquipmentStatus = (v: unknown): v is EquipmentStatus => (EQUIPMENT_STATUSES as readonly unknown[]).includes(v);

export const REQUEST_KINDS = ["BREAKDOWN", "MAINTENANCE", "PREVENTIVE"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const REQUEST_KIND_LABEL: Record<RequestKind, string> = { BREAKDOWN: "Breakdown", MAINTENANCE: "Maintenance", PREVENTIVE: "Preventive" };

export const URGENCIES = ["LOW", "NORMAL", "URGENT"] as const;
export type Urgency = (typeof URGENCIES)[number];
export const URGENCY_LABEL: Record<Urgency, string> = { LOW: "Low", NORMAL: "Normal", URGENT: "Urgent" };

export const REQUEST_STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = { OPEN: "Open", IN_PROGRESS: "In progress", DONE: "Done", CANCELLED: "Cancelled" };
export const REQUEST_STATUS_TONE: Record<RequestStatus, "late" | "soon" | "ok" | "cancelled"> = { OPEN: "late", IN_PROGRESS: "soon", DONE: "ok", CANCELLED: "cancelled" };
export const isOpenRequest = (s: string) => s === "OPEN" || s === "IN_PROGRESS";

export const AMC_FREQUENCIES = ["MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY", "ON_CALL"] as const;
export type AmcFrequency = (typeof AMC_FREQUENCIES)[number];
export const AMC_FREQUENCY_LABEL: Record<AmcFrequency, string> = { MONTHLY: "Every month", QUARTERLY: "Every 3 months", HALF_YEARLY: "Every 6 months", YEARLY: "Once a year", ON_CALL: "On call" };

export const POLICIES = ["OFF", "WARN", "BLOCK"] as const;
export type Policy = (typeof POLICIES)[number];
export const POLICY_LABEL: Record<Policy, string> = { OFF: "Off: only Lab work's own warning", WARN: "Warn: show a warning and ask for a reason", BLOCK: "Block: refuse an out-of-calibration machine" };
export const isPolicy = (v: unknown): v is Policy => (POLICIES as readonly unknown[]).includes(v);

export const PM_UNITS = ["DAYS", "MONTHS"] as const;
export type PmUnit = (typeof PM_UNITS)[number];
