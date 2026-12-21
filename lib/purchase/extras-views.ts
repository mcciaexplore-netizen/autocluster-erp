/** What the Purchase answers screens read (Module 8, Pratik's answers): payment links, vendor history, rate contracts, margins. Plain data, safe anywhere. */
import type { PaymentState } from "./payments";
import type { VendorFlag } from "./vendor-history";

export interface PaymentLinkRow {
  /** The link to take away; null for an advice that only quotes the same number (not linked yet). */
  linkId: string | null;
  serialNo: string;
  orgName: string;
  requestType: string;
  state: PaymentState;
  payee: string;
  amountPaise: number;
  paidPaise: number;
  billNo: string;
  /** "linked" by a person, or "matched": it quotes this order's PO number or this receipt's bill or challan number. */
  via: "linked" | "matched";
  linkedByName: string;
  linkedAt: string | null;
  /** Where to open it in Payment Desk, for a person who may. */
  href: string | null;
}

export interface PaymentLinksView {
  kind: "order" | "grn";
  id: string;
  /** May link, or take a link away. */
  canLink: boolean;
  /** Linking is open only once the order is approved, or the receipt accepted. */
  linkOpen: boolean;
  rows: PaymentLinkRow[];
}

export interface VendorHistoryView {
  orders: number;
  receipts: number;
  openOrders: number;
  /** Money is shown only to people who may see order totals (purchase.po). Null otherwise. */
  orderedPaise: number | null;
  flags: VendorFlag[];
  recent: { kind: "order" | "receipt"; no: string; href: string; status: string; on: string; note: string | null }[];
}

export interface OrderContractView {
  title: string;
  vendorName: string;
  validTo: string;
  rate: string | null;
  unit: string;
  scope: string;
}

export interface ContractRow {
  id: string;
  vendorId: string;
  vendorName: string;
  deptCode: string | null;
  deptName: string | null;
  title: string;
  scope: string;
  rate: string | null;
  unit: string;
  validFrom: string;
  validTo: string;
  status: string;
  /** Active and today is inside the period. */
  inForce: boolean;
  endedReason: string | null;
  file: { id: string; name: string } | null;
  createdByName: string;
  waitingFor: string | null;
}

export interface ContractsPageView {
  rows: ContractRow[];
  vendors: { id: string; name: string }[];
  departments: { code: string; name: string }[];
  can: { add: boolean; end: boolean; askNote: string | null };
}

export interface MarginRow {
  deptCode: string;
  deptName: string;
  /** Percent as typed, or empty when none is set. */
  margin: string;
}
