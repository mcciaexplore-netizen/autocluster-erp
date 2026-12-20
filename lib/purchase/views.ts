/** What the Purchase screens are given (plain data, safe in the browser). Built by lib/purchase-data.ts. */
import type { VendorInput, VendorService, VendorState } from "./vendors";

export interface VendorRow {
  id: string;
  name: string;
  state: VendorState;
  isActive: boolean;
  inactiveReason: string | null;
  services: string[];
  phone: string | null;
  email: string | null;
  postAuditScore: string | null;
  agreementSignedOn: string | null;
  hasAgreement: boolean;
}

export interface VendorListView {
  rows: VendorRow[];
  can: { edit: boolean };
}

export interface VendorView {
  id: string;
  /** Null until the registration has been saved once. */
  state: VendorState;
  isActive: boolean;
  inactiveReason: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  values: VendorInput;
  services: VendorService[];
  agreementFile: { id: string; name: string } | null;
  /** The Inventory item groups a service can be picked from. */
  categories: { id: string; name: string }[];
  /** A request waiting for approval: what it is and who it waits for. */
  waiting: { kind: "REGISTER" | "SERVICES"; line: string; requestId: string; services: string[] | null } | null;
  /** Inventory suppliers of the same company. */
  suppliers: { id: string; name: string }[];
  can: { edit: boolean; ask: boolean };
}

/** Settings > Purchase: what the person may do there, and the lists the item import offers. */
export interface PurchaseSettingsView {
  can: { settings: boolean; import: boolean };
  /** Null for a person who may only import items. */
  settings: PurchaseSettingsValues | null;
  choices: { categories: { id: string; name: string }[]; units: { id: string; name: string }[]; departments: { code: string; name: string }[] };
}

// ---- Requests ------------------------------------------------------------------------------------------------------------------------------

export interface RequestRow {
  id: string;
  requestNo: string;
  title: string;
  deptCode: string;
  deptName: string;
  urgency: string;
  status: string;
  estimatedPaise: number;
  requiredBy: string | null;
  requestedByName: string;
  /** ISO time. */
  createdAt: string;
  lineCount: number;
  /** The first line's text, so a list row says what is wanted. */
  firstLine: string;
}

export interface RequestListView {
  rows: RequestRow[];
  /** More requests exist than the list shows (only the newest are listed). */
  truncated: boolean;
  can: { create: boolean };
}

export interface RequestBand {
  id: string;
  amountFromPaise: number;
  amountToPaise: number | null;
  method: string;
  signatories: string;
}

export interface RequestItemChoice {
  id: string;
  code: string;
  name: string;
  unit: string;
  qty: string;
}

export interface RequestPageView {
  id: string;
  requestNo: string | null;
  status: string;
  values: import("./requests").RequestInput;
  files: { id: string; name: string }[];
  /** The project or enquiry the request links to, shown as a link. */
  linked: { label: string; href: string } | null;
  requestedByName: string | null;
  createdAt: string | null;
  decidedAt: string | null;
  /** Departments this person may ask for. */
  departments: { code: string; name: string }[];
  items: RequestItemChoice[];
  bands: RequestBand[];
  /** Waiting for approval: who it waits for. */
  waiting: { line: string; requestId: string } | null;
  /** The last answer from the approval table (rejected, approved or withdrawn). */
  answer: { action: string; reason: string; by: string; at: string } | null;
  /** A plain notice when requests cannot be numbered yet (Settings > Purchase), else null. */
  numberNotice: string | null;
  can: { edit: boolean; ask: boolean; askNote: string | null };
}

export interface SeriesView {
  series: string;
  label: string;
  prefix: string;
  pattern: string;
  scope: string;
  reset: string;
  /** Why numbers cannot be given yet (plain words), or null when this kind is ready. */
  notice: string | null;
}

export interface PurchaseSettingsValues {
  series: SeriesView[];
  minSuppliers: number;
  /** Rupees as text, empty when no amount is set. */
  pcsRequiredAbove: string;
  waitDays: number;
  emergencyLimit: number;
  bands: { id: string; from: string; to: string; method: string; signatories: string }[];
}
