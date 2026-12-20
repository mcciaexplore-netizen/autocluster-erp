/** What the Maintenance screens are given (plain data: safe to send to the browser). Dates are yyyy-mm-dd, times are ISO strings. */
import type { BlobEnv } from "@/lib/files";
import type { CalStatus } from "./calibration";
import type { EquipmentStatus } from "./states";

export interface DeptOption {
  code: string;
  name: string;
}
export interface FacilityOption {
  id: string;
  name: string;
  deptCode: string;
  /** The machine in service that already provides it, if any (a facility is provided by one machine). */
  takenBy: string | null;
}
export interface FileRef {
  id: string;
  name: string;
}

export interface EquipmentRow {
  id: string;
  equipmentId: string;
  name: string;
  deptCode: string;
  deptName: string;
  makeModel: string;
  location: string;
  status: EquipmentStatus;
  needsCalibration: boolean;
  lastCalibratedOn: string | null;
  nextDueOn: string | null;
  cal: CalStatus;
  openRequests: number;
}

export interface EquipmentListView {
  rows: EquipmentRow[];
  depts: DeptOption[];
  today: string;
  can: { add: boolean; import: boolean };
}

export interface CalibrationRow {
  id: string;
  calibratedOn: string;
  nextDueOn: string;
  intervalMonths: number;
  dueManual: boolean;
  dueReason: string | null;
  agencyName: string;
  certificateNo: string;
  nablRef: string;
  certificate: FileRef | null;
  notes: string;
  voided: { at: string; reason: string; by: string } | null;
  by: string;
  at: string;
}

export interface HistoryRow {
  id: number;
  action: string;
  detail: string;
  reason: string | null;
  by: string;
  at: string;
}

export interface EquipmentDetailView {
  machine: {
    id: string;
    equipmentId: string;
    name: string;
    deptCode: string;
    deptName: string;
    makeModel: string;
    serialNo: string;
    location: string;
    status: EquipmentStatus;
    purchaseDate: string | null;
    facilityId: string | null;
    facilityName: string | null;
    notes: string;
    photo: FileRef | null;
    needsCalibration: boolean;
    intervalMonths: number | null;
    lastCalibratedOn: string | null;
    nextDueOn: string | null;
    dueManual: boolean;
    dueReason: string | null;
    retired: { at: string; reason: string; by: string } | null;
  };
  cal: CalStatus;
  /** The interval in force: the machine's own, else the Settings default. */
  effectiveInterval: number;
  defaultInterval: number;
  calibrations: CalibrationRow[];
  history: HistoryRow[];
  openRequests: number;
  idPattern: string;
  depts: DeptOption[];
  facilities: FacilityOption[];
  vendors: VendorOption[];
  uploadEnv: BlobEnv;
  today: string;
  can: { edit: boolean; calibrate: boolean; raise: boolean; manage: boolean };
}

export interface NewEquipmentView {
  idPattern: string;
  nextId: string | null;
  depts: DeptOption[];
  facilities: FacilityOption[];
  defaultInterval: number;
  uploadEnv: BlobEnv;
}

export interface VendorOption {
  id: string;
  name: string;
}

/** One line of Calibration due: a machine that needs calibration and where it stands. */
export interface DueRow {
  id: string;
  equipmentId: string;
  name: string;
  deptCode: string;
  deptName: string;
  status: EquipmentStatus;
  lastCalibratedOn: string | null;
  nextDueOn: string | null;
  dueManual: boolean;
  cal: CalStatus;
  /** This person may record a calibration for it. */
  canCalibrate: boolean;
}

export interface DueView {
  rows: DueRow[];
  depts: DeptOption[];
  today: string;
  leadDays: number;
  counts: { overdue: number; dueSoon: number; noDate: number; ok: number };
}

export interface MaintenanceSettingsView {
  equipmentIdPattern: string;
  requestPrefix: string;
  defaultIntervalMonths: number;
  calibrationLeadDays: number;
  amcLeadDays: number;
  pmLeadDays: number;
  hardBlockPolicy: string;
  machines: number;
  nextId: string | null;
  history: HistoryRow[];
}

export interface ImportPreviewRow {
  rowNo: number;
  raw: Record<string, string | undefined>;
  ok: boolean;
  problems: string[];
  name: string;
  equipmentId: string;
  dept: string;
  calibration: string;
}
