/**
 * Goods receipt (Module 8, part F): what Store types when goods arrive, the checks before a receipt is accepted into stock, the value of
 * what was accepted (for the emergency limit), and when an order counts as fully received. Plain data and functions, safe in the browser,
 * the server and the tests.
 */
import Decimal from "decimal.js";
import { parseQty, parseRate } from "@/lib/inventory/numbers";
import { cleanLine, cleanText, LIMIT } from "./limits";

export const GRN_STATUSES = ["DRAFT", "ASKED", "ACCEPTED", "REJECTED", "REVERSAL_ASKED", "REVERSED", "CANCELLED"] as const;
export type GrnStatus = (typeof GRN_STATUSES)[number];
export const GRN_STATUS_LABEL: Record<GrnStatus, string> = {
  DRAFT: "Draft",
  ASKED: "Waiting for approval",
  ACCEPTED: "Accepted",
  REJECTED: "Not approved",
  REVERSAL_ASKED: "Reversal waiting for approval",
  REVERSED: "Reversed",
  CANCELLED: "Cancelled",
};
export const isGrnStatus = (v: string): v is GrnStatus => (GRN_STATUSES as readonly string[]).includes(v);

/** A receipt in these states can still be changed by Store (an accepted one only through a reversal). */
export const grnEditable = (status: string): boolean => status === "DRAFT" || status === "REJECTED";

export const INSPECTION_RESULTS = ["NOT_DONE", "PASSED", "PARTLY", "FAILED"] as const;
export type InspectionResult = (typeof INSPECTION_RESULTS)[number];
export const INSPECTION_LABEL: Record<InspectionResult, string> = { NOT_DONE: "Not done yet", PASSED: "Passed", PARTLY: "Passed in part", FAILED: "Failed" };
export const isInspectionResult = (v: string): v is InspectionResult => (INSPECTION_RESULTS as readonly string[]).includes(v);

/** The words an order is closed with when everything ordered has been accepted (a person's own reason never equals it by accident). */
export const FULLY_RECEIVED = "Fully received.";

export interface GrnLineInput {
  /** The order line this is against (empty for an emergency receipt). */
  orderLineId: string | null;
  itemId: string | null;
  description: string;
  unit: string;
  receivedQty: string;
  acceptedQty: string;
  rejectedQty: string;
  /** Rupees per unit before tax: from the order line, or typed for an emergency receipt. */
  rate: string;
  batchNo: string;
  expiryDate: string;
}

export interface GrnInput {
  /** Empty for an emergency receipt. */
  orderId: string | null;
  vendorId: string;
  deptCode: string;
  receivedOn: string;
  challanNo: string;
  challanDate: string;
  billNo: string;
  billDate: string;
  challanFileId: string;
  inspectionResult: string;
  inspectionRemark: string;
  inspectionFileId: string;
  note: string;
  lines: GrnLineInput[];
}

export const emptyGrnLine = (): GrnLineInput => ({ orderLineId: null, itemId: null, description: "", unit: "", receivedQty: "", acceptedQty: "", rejectedQty: "", rate: "", batchNo: "", expiryDate: "" });
export const emptyGrnInput = (today = ""): GrnInput => ({
  orderId: null, vendorId: "", deptCode: "", receivedOn: today, challanNo: "", challanDate: "", billNo: "", billDate: "", challanFileId: "", inspectionResult: "NOT_DONE", inspectionRemark: "", inspectionFileId: "", note: "", lines: [emptyGrnLine()],
});

export interface GrnLineValues {
  orderLineId: string | null;
  itemId: string | null;
  description: string;
  unit: string;
  receivedQty: string;
  acceptedQty: string;
  rejectedQty: string;
  rate: string;
  batchNo: string | null;
  expiryDate: string | null;
}

export interface GrnValues {
  orderId: string | null;
  vendorId: string;
  deptCode: string;
  receivedOn: string;
  challanNo: string | null;
  challanDate: string | null;
  billNo: string | null;
  billDate: string | null;
  challanFileId: string | null;
  inspectionResult: InspectionResult;
  inspectionRemark: string;
  inspectionFileId: string | null;
  note: string;
  lines: GrnLineValues[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function day(v: unknown, what: string, today: string, past = true): string | null {
  const t = cleanLine(v, 10, what);
  if (!t) return null;
  if (!DAY.test(t)) throw new Error(`Please choose ${what} from the calendar.`);
  if (past && t > today) throw new Error(`${what.charAt(0).toUpperCase()}${what.slice(1)} cannot be in the future.`);
  return t;
}

const qtyOf = (v: unknown, n: number, what: string): string | null => {
  const t = String(v ?? "").trim();
  if (t === "") return null;
  const q = parseQty(t);
  if (q == null) throw new Error(`Please write the ${what} on line ${n} as a number, like 5 or 2.5.`);
  if (Number(q) > 999_999_999) throw new Error(`The ${what} on line ${n} is too large.`);
  return q;
};

/** Cleans and checks what is typed. Throws a plain message for the first problem. `today` is the Indian date (the day cannot be in the future). */
export function cleanGrnInput(raw: Partial<GrnInput>, today: string): GrnValues {
  const vendorId = cleanLine(raw.vendorId, 60, "the vendor");
  if (!vendorId) throw new Error("Please choose the vendor.");
  const deptCode = cleanLine(raw.deptCode, 20, "the department");
  if (!deptCode) throw new Error("Please choose the department.");
  const receivedOn = day(raw.receivedOn, "the day the goods were received", today);
  if (!receivedOn) throw new Error("Please choose the day the goods were received.");
  const inspection = cleanLine(raw.inspectionResult, 20, "the inspection result") || "NOT_DONE";
  if (!isInspectionResult(inspection)) throw new Error("Please choose the inspection result from the list.");
  const lines = raw.lines ?? [];
  if (lines.length > LIMIT.lines) throw new Error(`A receipt can have up to ${LIMIT.lines} lines.`);
  const used = lines.filter((l) => l && (String(l.receivedQty ?? "").trim() || String(l.acceptedQty ?? "").trim() || String(l.rejectedQty ?? "").trim()));
  const out = used.map((l, i): GrnLineValues => {
    const n = i + 1;
    const received = qtyOf(l.receivedQty, n, "quantity received");
    if (received == null || Number(received) <= 0) throw new Error(`Please write the quantity received on line ${n} as a number more than 0.`);
    const rejected = qtyOf(l.rejectedQty, n, "quantity rejected") ?? "0";
    const accepted = qtyOf(l.acceptedQty, n, "quantity accepted") ?? new Decimal(received).minus(rejected).toFixed();
    if (new Decimal(accepted).lt(0)) throw new Error(`On line ${n}, the rejected quantity is more than the quantity received.`);
    if (new Decimal(accepted).plus(rejected).gt(received)) throw new Error(`On line ${n}, accepted and rejected together (${new Decimal(accepted).plus(rejected).toFixed()}) are more than the quantity received (${new Decimal(received).toFixed()}).`);
    const r = String(l.rate ?? "").trim() === "" ? "0" : parseRate(String(l.rate));
    if (r == null || Number(r) > 99_999_999) throw new Error(`Please write the rate on line ${n} in rupees, like 450 or 12.5 (up to 4 decimals).`);
    return {
      orderLineId: l.orderLineId?.trim() || null,
      itemId: l.itemId?.trim() || null,
      description: cleanLine(l.description, 300, `the description on line ${n}`),
      unit: cleanLine(l.unit, 30, `the unit on line ${n}`),
      receivedQty: received,
      acceptedQty: accepted,
      rejectedQty: rejected,
      rate: r,
      batchNo: cleanLine(l.batchNo, 60, `the batch number on line ${n}`) || null,
      expiryDate: day(l.expiryDate, `the expiry date on line ${n}`, today, false),
    };
  });
  return {
    orderId: raw.orderId?.trim() || null,
    vendorId,
    deptCode,
    receivedOn,
    challanNo: cleanLine(raw.challanNo, 60, "the challan number") || null,
    challanDate: day(raw.challanDate, "the challan date", today),
    billNo: cleanLine(raw.billNo, 60, "the invoice number") || null,
    billDate: day(raw.billDate, "the invoice date", today),
    challanFileId: cleanLine(raw.challanFileId, 60, "the challan file") || null,
    inspectionResult: inspection,
    inspectionRemark: cleanText(raw.inspectionRemark, LIMIT.text, "the inspection remark"),
    inspectionFileId: cleanLine(raw.inspectionFileId, 60, "the inspection file") || null,
    note: cleanText(raw.note, LIMIT.text, "the note"),
    lines: out,
  };
}

/** The value of what was accepted, before tax, in whole paise (each line rounded). */
export function lineValuePaise(l: { acceptedQty: string; rate: string }): number {
  return new Decimal(l.acceptedQty || 0).times(l.rate || 0).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}
export const grnValuePaise = (lines: readonly { acceptedQty: string; rate: string }[]): number => lines.reduce((a, l) => a + lineValuePaise(l), 0);

/**
 * What is still missing before a receipt is accepted into stock, in plain words; null when it is ready. A receipt of goods that are not
 * all accepted needs a remark, and one that failed inspection cannot have accepted goods.
 */
export function readyToAccept(v: Pick<GrnValues, "lines" | "challanNo" | "challanDate" | "billNo" | "billDate" | "inspectionResult" | "inspectionRemark">): string | null {
  if (!v.lines.length) return "Please add at least one line with the quantity received.";
  const hasChallan = !!v.challanNo && !!v.challanDate;
  const hasBill = !!v.billNo && !!v.billDate;
  if (!hasChallan && !hasBill) return "Please write the vendor's challan number and date, or the invoice number and date.";
  if (v.inspectionResult === "NOT_DONE") return "Please record the inspection result (Passed, Passed in part or Failed) before accepting the goods.";
  const open = v.lines.findIndex((l) => new Decimal(l.acceptedQty).plus(l.rejectedQty).lt(l.receivedQty));
  if (open >= 0) return `Line ${open + 1}: write what happened to all of the goods, as accepted or rejected.`;
  const anyRejected = v.lines.some((l) => Number(l.rejectedQty) > 0);
  if (v.inspectionResult === "FAILED" && v.lines.some((l) => Number(l.acceptedQty) > 0)) return "The goods failed inspection, so none can be accepted. Write them all as rejected.";
  if ((anyRejected || v.inspectionResult !== "PASSED") && !v.inspectionRemark.trim()) return "Please write a remark about the inspection (what was wrong, or what was checked).";
  return null;
}

/** The refusal for an emergency receipt above the limit (Settings > Purchase), in plain words; null when it is within the limit. */
export function emergencyRule(valuePaise: number, limitPaise: number, money: (paise: number) => string): string | null {
  if (valuePaise <= limitPaise) return null;
  return `An emergency receipt can be up to ${money(limitPaise)} (the limit in Settings), and this one is ${money(valuePaise)}. Please raise a purchase request and an order instead.`;
}

/** An order is fully received when every line has at least the quantity ordered accepted. */
export function fullyReceived(lines: readonly { ordered: string; accepted: string }[]): boolean {
  return lines.length > 0 && lines.every((l) => new Decimal(l.accepted || 0).gte(l.ordered));
}

/** What is still to come on one order line (never below zero). */
export const remainingQty = (ordered: string, accepted: string): string => Decimal.max(0, new Decimal(ordered).minus(accepted || 0)).toFixed();
