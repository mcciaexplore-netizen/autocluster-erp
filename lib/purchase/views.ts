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
  choices: { categories: { id: string; name: string }[]; units: { id: string; name: string }[]; departments: { code: string; name: string }[] };
}
