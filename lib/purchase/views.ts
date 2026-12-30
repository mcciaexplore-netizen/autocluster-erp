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
  /** The vendors that can be named as preferred: the active ones, and any already named (even if deactivated since). */
  vendors: { id: string; name: string }[];
  /** The project or enquiry the request links to, shown as a link. */
  linked: { label: string; href: string | null } | null;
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
  /** Admin writes urgent requests only: the "How urgent" choice is fixed to Urgent. */
  urgentOnly: boolean;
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
  /** The two warnings before a vendor agreement ends, in days. */
  contractWarnFirstDays: number;
  contractWarnSecondDays: number;
  emergencyLimit: number;
  bands: { id: string; from: string; to: string; method: string; signatories: string }[];
}

// ---- Quotations and the PCS ------------------------------------------------------------------------------------------------------------------

export interface PcsListRow {
  requestId: string;
  requestNo: string;
  title: string;
  deptName: string;
  /** The request's own status. */
  status: string;
  estimatedPaise: number;
  quoteCount: number;
  pcsNo: string | null;
  pcsStatus: string | null;
}

export interface PcsListView {
  rows: PcsListRow[];
  truncated: boolean;
}

export interface QuoteView {
  id: string;
  vendorId: string;
  vendorName: string;
  vendorState: import("./vendors").VendorState;
  vendorActive: boolean;
  basePaise: number;
  paymentDays: number | null;
  warrantyMonths: number | null;
  freightPaise: number;
  taxPaise: number;
  packingPaise: number;
  leadWeeks: string | null;
  remark: string;
  file: { id: string; name: string } | null;
  /** The rounds of negotiating this quotation, oldest first. */
  rounds: { roundNo: number; wasPaise: number; offeredPaise: number; note: string; byName: string; at: string }[];
}

export interface PcsPageView {
  request: {
    id: string;
    requestNo: string;
    title: string;
    deptName: string;
    status: string;
    urgency: string;
    estimatedPaise: number;
    requiredBy: string | null;
    reason: string;
    lines: { description: string; quantity: string; unit: string }[];
    linked: { label: string; href: string | null } | null;
  };
  quotes: QuoteView[];
  /** Vendors a quotation can be recorded for (active ones). */
  vendors: { id: string; name: string; state: import("./vendors").VendorState }[];
  pcs: { id: string; pcsNo: string; status: string; values: import("./pcs").PcsInput; createdByName: string; decidedAt: string | null } | null;
  /** The versions approved before, newest first (kept when an approved PCS is opened again). `open`: the one being negotiated again now. */
  versions: { versionNo: number; status: string; vendorName: string; vendorPaise: number; approvedAt: string | null; reason: string; byName: string; at: string; open: boolean }[];
  /** The margin (percent) set for the request's department for outsourced work, as text; null when none is set (Settings > Purchase). */
  marginPct: string | null;
  /** Fixed-rate contracts in force today that cover this request's department: an order to those vendors needs no new quotation or PCS. */
  contracts: { id: string; vendorName: string; title: string; validTo: string; rate: string | null; unit: string }[];
  minSuppliers: number;
  /** Above this estimated amount an order needs an approved PCS. Null when no amount is set. */
  pcsAbovePaise: number | null;
  waiting: { line: string; requestId: string } | null;
  answer: { action: string; reason: string; by: string; at: string } | null;
  /** A plain notice when the PCS cannot be numbered yet (Settings > Purchase), else null. */
  numberNotice: string | null;
  can: { quote: boolean; edit: boolean; ask: boolean; askNote: string | null; /** May open the approved PCS to negotiate again. */ reopen: boolean; /** May make a purchase order from it. */ order: boolean };
}

/** Everything the printed PCS shows. */
export interface PcsSheet {
  id: string;
  pcsNo: string;
  status: string;
  /** ISO time the statement was started. */
  createdAt: string;
  requestNo: string;
  title: string;
  totalParts: number;
  quotes: { vendorName: string; basePaise: number; paymentDays: number | null; warrantyMonths: number | null; otherPaise: number; landedPaise: number; beforeGstPaise: number; /** For reference only: ACDRI claims it back. */ gstPaise: number; leadWeeks: string | null; chosen: boolean; lowest: boolean }[];
  remark: string;
  fewerReason: string | null;
  notLowestReason: string | null;
  outsourced: { customerName: string | null; projectCostPaise: number | null; vendorCostPaise: number | null; acdriCostPaise: number | null } | null;
  preparedBy: string;
  /** Who approved each step, when approved. */
  headApproval: { name: string; at: string } | null;
  agmApproval: { name: string; at: string } | null;
  org: import("@/lib/quotes/sheet").SheetOrg;
}

// ---- Purchase orders ---------------------------------------------------------------------------------------------------------------------

export interface OrderListRow {
  id: string;
  poNo: string;
  version: number;
  vendorName: string;
  deptName: string;
  status: string;
  totalPaise: number;
  deliveryDate: string | null;
  requestNo: string | null;
}

/** An approved request no order has been made from yet. */
export interface ReadyRequestRow {
  requestId: string;
  requestNo: string;
  title: string;
  deptName: string;
  estimatedPaise: number;
  pcsNo: string | null;
  pcsStatus: string | null;
}

export interface OrderListView {
  rows: OrderListRow[];
  ready: ReadyRequestRow[];
  truncated: boolean;
  can: { create: boolean };
}

export interface OrderLineView {
  id: string;
  lineNo: number;
  itemId: string | null;
  description: string;
  quantity: string;
  unit: string;
  rate: string;
  taxPct: string;
  deliveryDate: string | null;
  /** Accepted into stock so far. */
  acceptedQty: string;
}

export interface OrderVersionView {
  version: number;
  reason: string;
  changedByName: string;
  createdAt: string;
  snapshot: import("./orders").OrderSnapshot;
}

export interface AmendmentView {
  id: string;
  status: string;
  reason: string;
  askedByName: string;
  createdAt: string;
  decidedAt: string | null;
  /** What it changes (listed while it waits). */
  changes: string[];
  waitingLine: string | null;
  requestId: string | null;
}

export interface OutboxRow {
  id: string;
  toEmail: string;
  subject: string;
  body: string;
  status: string;
  createdAt: string;
}

export interface OrderPageView {
  /** "new" while the order is being made from a request. */
  id: string;
  poNo: string | null;
  version: number;
  status: string;
  request: { id: string; requestNo: string; title: string; deptName: string; estimatedPaise: number } | null;
  pcs: { id: string; pcsNo: string; status: string } | null;
  vendor: { id: string; name: string; address: string | null; phone: string | null; email: string | null } | null;
  values: import("./orders").OrderInput;
  /** The lines as saved (with what is received), in order. */
  lines: OrderLineView[];
  totals: { netPaise: number; taxPaise: number; totalPaise: number };
  /** Approved, active vendors (and this order's own vendor). */
  vendors: { id: string; name: string }[];
  items: RequestItemChoice[];
  versions: OrderVersionView[];
  amendments: AmendmentView[];
  outbox: OutboxRow[];
  mailConnected: boolean;
  defaultMail: { toEmail: string; subject: string; body: string };
  waiting: { line: string; requestId: string } | null;
  answer: { action: string; reason: string; by: string; at: string } | null;
  closedReason: string | null;
  closedAt: string | null;
  approvedAt: string | null;
  createdByName: string | null;
  /** The PCS rule and the vendor, in plain words, when the order cannot go on yet. */
  notices: string[];
  /** The amount above which a PCS is needed (Settings > Purchase), when one is set. */
  pcsAbovePaise: number | null;
  can: { edit: boolean; ask: boolean; cancel: boolean; close: boolean; amend: boolean; amendNote: string | null; email: boolean };
}

/** Everything the printed purchase order shows. */
export interface OrderSheet {
  id: string;
  poNo: string;
  version: number;
  status: string;
  /** ISO time the order was made. */
  createdAt: string;
  deptName: string;
  requestNo: string | null;
  pcsNo: string | null;
  vendor: { name: string; address: string | null; phone: string | null; email: string | null; gstin: string | null; contactPerson: string | null };
  deliveryDate: string | null;
  paymentTerms: string;
  deliveryTerms: string;
  notes: string;
  lines: { lineNo: number; description: string; quantity: string; unit: string; rate: string; taxPct: string; deliveryDate: string | null; netPaise: number; taxPaise: number; totalPaise: number }[];
  totals: { netPaise: number; taxPaise: number; totalPaise: number };
  preparedBy: string;
  firstApproval: { name: string; at: string } | null;
  finalApproval: { name: string; at: string } | null;
  org: import("@/lib/quotes/sheet").SheetOrg;
}

// ---- Goods receipt -----------------------------------------------------------------------------------------------------------------------

export interface GrnListRow {
  id: string;
  grnNo: string;
  status: string;
  emergency: boolean;
  vendorName: string;
  deptName: string;
  receivedOn: string;
  poNo: string | null;
  totalPaise: number;
  inspectionResult: string;
}

/** An approved order that still has goods to come, to receive against. */
export interface OpenOrderRow {
  orderId: string;
  poNo: string;
  vendorName: string;
  deptName: string;
  deliveryDate: string | null;
  /** How many of the order's lines still have something to come. */
  linesOpen: number;
  linesTotal: number;
}

export interface GrnListView {
  rows: GrnListRow[];
  open: OpenOrderRow[];
  truncated: boolean;
  can: { receive: boolean; emergency: boolean };
}

export interface GrnLineView {
  orderLineId: string | null;
  itemId: string | null;
  description: string;
  unit: string;
  /** On an order: what was ordered and what is already accepted. */
  ordered: string | null;
  alreadyAccepted: string | null;
  remaining: string | null;
  receivedQty: string;
  acceptedQty: string;
  rejectedQty: string;
  rate: string;
  batchNo: string;
  expiryDate: string;
  /** The item is kept by batch, so a batch number and an expiry date are needed to accept. */
  trackBatches: boolean;
}

export interface GrnPageView {
  /** "new" while the receipt is being started. */
  id: string;
  grnNo: string | null;
  status: string;
  emergency: boolean;
  order: { id: string; poNo: string; status: string } | null;
  vendor: { id: string; name: string } | null;
  deptName: string;
  values: Omit<import("./grn").GrnInput, "lines">;
  lines: GrnLineView[];
  /** Active vendors and the departments (an emergency receipt chooses its own). */
  vendors: { id: string; name: string }[];
  departments: { code: string; name: string }[];
  items: (RequestItemChoice & { trackBatches: boolean })[];
  challanFile: { id: string; name: string } | null;
  inspectionFile: { id: string; name: string } | null;
  /** The Inventory record made when the receipt was accepted, and the adjustment made when it was reversed. */
  stockRecord: string | null;
  reversalRecord: string | null;
  reversalReason: string | null;
  waiting: { line: string; requestId: string } | null;
  answer: { action: string; reason: string; by: string; at: string } | null;
  receivedByName: string | null;
  acceptedAt: string | null;
  totalPaise: number;
  /** The emergency limit in whole paise (Settings > Purchase). */
  limitPaise: number;
  notices: string[];
  today: string;
  can: { edit: boolean; accept: boolean; ask: boolean; cancel: boolean; reverse: boolean; reverseNote: string | null };
}

