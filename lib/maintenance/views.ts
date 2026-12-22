/** What the Maintenance screens are given (plain data: safe to send to the browser). Dates are yyyy-mm-dd, times are ISO strings. */
import type { BlobEnv } from "@/lib/files";
import type { AmcStatus } from "./amc";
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
  requests: RequestRow[];
  amcs: MachineAmcRow[];
  downtime: DowntimeRow[];
  pm: PmRow[];
  nowLocal: string;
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

// ---- Requests, downtime and preventive tasks -------------------------------------------------------------------------------------------------

export interface PersonOption {
  id: string;
  name: string;
}

/** One line of the request list. */
export interface RequestRow {
  id: string;
  requestNo: string;
  machineId: string;
  equipmentId: string;
  machineName: string;
  deptCode: string;
  deptName: string;
  kind: string;
  urgency: string;
  status: string;
  problem: string;
  noticedAt: string;
  machineDown: boolean;
  raisedByName: string;
  assignedToName: string | null;
  fixedAt: string | null;
}

export interface RequestListView {
  rows: RequestRow[];
  depts: DeptOption[];
  /** A machine the list was opened for (?machine=), if any. */
  machine: { id: string; equipmentId: string; name: string } | null;
  counts: { open: number; inProgress: number; done: number; cancelled: number };
  /** The older closed requests are not all listed: how many were left out. */
  leftOut: number;
  can: { raise: boolean };
}

export interface DowntimeRow {
  id: string;
  startsAt: string;
  endsAt: string | null;
  reason: string;
  requestId: string | null;
  requestNo: string | null;
  by: string;
  endedBy: string | null;
  /** Going on now (started and not ended). */
  active: boolean;
  /** Planned: starts later. */
  planned: boolean;
}

export interface PmRow {
  id: string;
  title: string;
  everyN: number;
  unit: string;
  nextDueOn: string;
  lastDoneOn: string | null;
  isActive: boolean;
  /** The open request this task made, if one is still open. */
  openRequestId: string | null;
}

export interface RequestDetailView {
  request: {
    id: string;
    requestNo: string;
    kind: string;
    urgency: string;
    status: string;
    problem: string;
    noticedAt: string;
    machineDown: boolean;
    raisedByName: string;
    assignedToId: string | null;
    assignedToName: string | null;
    assignedAt: string | null;
    actionTaken: string;
    partsUsed: string;
    vendorId: string | null;
    vendorName: string;
    fixedAt: string | null;
    closedByName: string | null;
    cancelReason: string | null;
    createdAt: string;
    pmTitle: string | null;
  };
  machine: { id: string; equipmentId: string; name: string; deptCode: string; deptName: string; status: string };
  downtime: DowntimeRow[];
  history: HistoryRow[];
  people: PersonOption[];
  vendors: VendorOption[];
  /** The date and time now, as the India date-and-time boxes read it. */
  nowLocal: string;
  can: { manage: boolean; cancel: boolean };
}

export interface NewRequestView {
  /** The machines this person may raise a request for (their departments), not the retired ones. */
  machines: { id: string; equipmentId: string; name: string; deptCode: string; deptName: string; status: string }[];
  preselect: string | null;
  nowLocal: string;
}

// ---- AMC contracts ----------------------------------------------------------------------------------------------------------------------------

export interface AmcMachine {
  id: string;
  equipmentId: string;
  name: string;
  deptCode: string;
  deptName: string;
  status: string;
}

export interface AmcRow {
  id: string;
  contractNo: string;
  vendorId: string;
  vendorName: string;
  startsOn: string;
  endsOn: string;
  frequency: string;
  location: string;
  st: AmcStatus;
  machines: number;
  deptCodes: string[];
  deptNames: string[];
  /** The contract's place and the places of the machines it covers (for the Place filter). */
  places: string[];
  machineIds: string[];
  lastVisitOn: string | null;
  /** The amount in rupees: only for those who may open the contract itself (maintenance.amc). */
  amount: string | null;
}

export interface AmcListView {
  rows: AmcRow[];
  depts: DeptOption[];
  /** What the Vendor, Place and Machine filters offer: only those that have a contract. */
  vendors: { id: string; name: string }[];
  places: string[];
  machines: { id: string; label: string }[];
  leadDays: number;
  today: string;
  counts: { endingSoon: number; active: number; ended: number; cancelled: number };
  can: { manage: boolean };
}

export interface AmcVisitRow {
  id: string;
  visitedOn: string;
  done: string;
  report: FileRef | null;
  by: string;
  at: string;
}

export interface AmcDetailView {
  amc: {
    id: string;
    contractNo: string;
    vendorId: string;
    vendorName: string;
    vendorPhone: string | null;
    vendorEmail: string | null;
    startsOn: string;
    endsOn: string;
    frequency: string;
    location: string;
    amount: string | null;
    notes: string | null;
    status: string;
    cancelReason: string | null;
    contract: FileRef | null;
  };
  st: AmcStatus;
  machines: AmcMachine[];
  /** The vendor's other contracts, newest first: the rate history with this vendor (the amount only for those who may open contracts). */
  vendorContracts: { id: string; contractNo: string; startsOn: string; endsOn: string; frequency: string; location: string; machines: number; st: AmcStatus; amount: string | null }[];
  visits: AmcVisitRow[];
  history: HistoryRow[];
  leadDays: number;
  today: string;
  uploadEnv: BlobEnv;
  /** Opens the amount, the notes and the files, and may change the contract and add visits (maintenance.amc). */
  can: { manage: boolean };
}

export interface AmcFormView {
  vendors: VendorOption[];
  machines: AmcMachine[];
  amc: {
    id: string;
    contractNo: string;
    vendorId: string;
    startsOn: string;
    endsOn: string;
    frequency: string;
    location: string;
    amount: string;
    notes: string;
    contract: FileRef | null;
    machineIds: string[];
  } | null;
  uploadEnv: BlobEnv;
  today: string;
}

/** An AMC that covers a machine, as shown on the machine's page. */
export interface MachineAmcRow {
  id: string;
  vendorName: string;
  startsOn: string;
  endsOn: string;
  st: AmcStatus;
}

// ---- The Maintenance home page ----------------------------------------------------------------------------------------------------------------

export interface HomeView {
  cards: { overdue: number; dueSoon: number; openRequests: number; urgentRequests: number; amcsEndingSoon: number };
  /** The machines that need calibration first: overdue ones, then those due soon (at most 6). */
  calibration: { id: string; equipmentId: string; name: string; deptName: string; cal: CalStatus }[];
  /** The open requests, urgent first (at most 6). */
  requests: RequestRow[];
  amcs: { id: string; vendorName: string; endsOn: string; st: AmcStatus; machines: number }[];
  /** Preventive tasks coming up within the reminder days (at most 6). */
  tasks: { id: string; machineId: string; equipmentId: string; title: string; nextDueOn: string }[];
  /** The register by status. */
  machines: { total: number; inService: number; underMaintenance: number; outOfCalibration: number; retired: number };
  leadDays: { calibration: number; amc: number; pm: number };
  can: { add: boolean; raise: boolean };
}
