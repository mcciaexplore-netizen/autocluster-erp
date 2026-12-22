/**
 * Purchase orders (Module 8, part E): what is typed on an order, the totals, what is missing before it can be sent for approval, the
 * words for each status, and a plain list of what an amendment changes. Plain data and functions, safe in the browser, the server, the PDF
 * and the tests.
 */
import Decimal from "decimal.js";
import { parseQty, parseRate } from "@/lib/inventory/numbers";
import { cleanLine, cleanText, LIMIT } from "./limits";

export const ORDER_STATUSES = ["DRAFT", "ASKED", "APPROVED", "REJECTED", "CLOSED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  DRAFT: "Draft",
  ASKED: "Waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};
export const isOrderStatus = (v: string): v is OrderStatus => (ORDER_STATUSES as readonly string[]).includes(v);

/** An order in these states can be changed by Purchase directly (an approved one only through an amendment). */
export const orderEditable = (status: string): boolean => status === "DRAFT" || status === "REJECTED";

export interface OrderLineInput {
  /** The existing line when an order or an amendment is changed. */
  id: string | null;
  itemId: string | null;
  description: string;
  quantity: string;
  unit: string;
  /** Rupees per unit before tax. */
  rate: string;
  taxPct: string;
  deliveryDate: string;
}

export interface OrderInput {
  vendorId: string;
  deliveryDate: string;
  paymentTerms: string;
  deliveryTerms: string;
  notes: string;
  lines: OrderLineInput[];
}

export const emptyOrderLine = (): OrderLineInput => ({ id: null, itemId: null, description: "", quantity: "", unit: "", rate: "", taxPct: "", deliveryDate: "" });
export const emptyOrderInput = (): OrderInput => ({ vendorId: "", deliveryDate: "", paymentTerms: "", deliveryTerms: "", notes: "", lines: [emptyOrderLine()] });

export interface OrderLineValues {
  id: string | null;
  itemId: string | null;
  description: string;
  quantity: string;
  unit: string;
  rate: string;
  taxPct: string;
  deliveryDate: string | null;
}

export interface OrderValues {
  vendorId: string;
  deliveryDate: string | null;
  paymentTerms: string;
  deliveryTerms: string;
  notes: string;
  lines: OrderLineValues[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown, what: string): string | null => {
  const t = cleanLine(v, 10, what);
  if (!t) return null;
  if (!DAY.test(t)) throw new Error(`Please choose ${what} from the calendar.`);
  return t;
};

/** Tax in percent with up to two decimals, 0 to 100. */
export function parseTaxPct(text: unknown): string | null {
  const s = String(text ?? "").replace(/[%\s]/g, "");
  if (s === "") return "0";
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s) || Number(s) > 100) return null;
  return new Decimal(s).toFixed();
}

/** Cleans and checks what is typed. Throws a plain message for the first problem. */
export function cleanOrderInput(raw: Partial<OrderInput>): OrderValues {
  const vendorId = cleanLine(raw.vendorId, 60, "the vendor");
  if (!vendorId) throw new Error("Please choose the vendor.");
  const lines = raw.lines ?? [];
  if (lines.length > LIMIT.lines) throw new Error(`An order can have up to ${LIMIT.lines} lines.`);
  const header = day(raw.deliveryDate, "the delivery date");
  const out = lines
    .filter((l) => l && (l.itemId || String(l.description ?? "").trim() || String(l.quantity ?? "").trim() || String(l.rate ?? "").trim()))
    .map((l, i) => {
      const n = i + 1;
      const description = cleanLine(l.description, 300, `the description on line ${n}`);
      if (!description && !l.itemId?.trim()) throw new Error(`Please write the item on line ${n}, or choose it from the item list.`);
      const q = parseQty(String(l.quantity ?? "").trim());
      if (q == null || Number(q) <= 0) throw new Error(`Please write the quantity on line ${n} as a number more than 0, like 5 or 2.5.`);
      if (Number(q) > 999_999_999) throw new Error(`The quantity on line ${n} is too large.`);
      const r = String(l.rate ?? "").trim() === "" ? "0" : parseRate(String(l.rate));
      if (r == null || Number(r) > 99_999_999) throw new Error(`Please write the rate on line ${n} in rupees, like 450 or 12.5 (up to 4 decimals).`);
      const t = parseTaxPct(l.taxPct);
      if (t == null) throw new Error(`Please write the tax on line ${n} as a percent from 0 to 100, like 18.`);
      return {
        id: l.id?.trim() || null,
        itemId: l.itemId?.trim() || null,
        description,
        quantity: q,
        unit: cleanLine(l.unit, 30, `the unit on line ${n}`),
        rate: r,
        taxPct: t,
        // A line without its own date follows the order's.
        deliveryDate: day(l.deliveryDate, `the delivery date on line ${n}`) ?? header,
      };
    });
  return {
    vendorId,
    deliveryDate: header,
    paymentTerms: cleanText(raw.paymentTerms, LIMIT.line, "the payment terms"),
    deliveryTerms: cleanText(raw.deliveryTerms, LIMIT.line, "the delivery terms"),
    notes: cleanText(raw.notes, LIMIT.text, "the notes"),
    lines: out,
  };
}

// ---- Totals (whole paise, no floating point) --------------------------------------------------------------------------------------------

export interface Amounts {
  netPaise: number;
  taxPaise: number;
  totalPaise: number;
}

/** One line's amounts: quantity times rate, rounded to whole paise, plus the tax on that, rounded again. */
export function lineAmounts(l: { quantity: string; rate: string; taxPct: string }): Amounts {
  const net = new Decimal(l.quantity || 0).times(l.rate || 0).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  const tax = net.times(l.taxPct || 0).dividedBy(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  return { netPaise: net.toNumber(), taxPaise: tax.toNumber(), totalPaise: net.plus(tax).toNumber() };
}

export function orderTotals(lines: readonly { quantity: string; rate: string; taxPct: string }[]): Amounts {
  return lines.reduce<Amounts>(
    (a, l) => {
      const x = lineAmounts(l);
      return { netPaise: a.netPaise + x.netPaise, taxPaise: a.taxPaise + x.taxPaise, totalPaise: a.totalPaise + x.totalPaise };
    },
    { netPaise: 0, taxPaise: 0, totalPaise: 0 },
  );
}

/** What is still missing before an order can be sent for approval, in plain words; null when it is ready. */
export function readyToAsk(v: Pick<OrderValues, "lines">): string | null {
  if (!v.lines.length) return "Please add at least one line.";
  const noRate = v.lines.findIndex((l) => !(Number(l.rate) > 0));
  if (noRate >= 0) return `Please write the rate on line ${noRate + 1}.`;
  const noDate = v.lines.findIndex((l) => !l.deliveryDate);
  if (noDate >= 0) return `Please choose the delivery date (on line ${noDate + 1}, or for the whole order).`;
  return null;
}

/**
 * The rule for the amount above which an order needs an approved PCS (Settings > Purchase; empty means no amount is set). Null when the
 * order may go on, otherwise the plain refusal.
 */
export function pcsRule(totalPaise: number, abovePaise: number | null, hasApprovedPcs: boolean, money: (paise: number) => string): string | null {
  if (abovePaise == null || hasApprovedPcs || totalPaise <= abovePaise) return null;
  return `An order above ${money(abovePaise)} needs an approved PCS, and this one is ${money(totalPaise)}. Make the PCS first (Quotations and PCS).`;
}

// ---- Amendments -------------------------------------------------------------------------------------------------------------------------

/** The order as it is kept in a version and compared in an amendment (plain, JSON-safe). */
export interface OrderSnapshot {
  vendorId: string;
  deliveryDate: string | null;
  paymentTerms: string;
  deliveryTerms: string;
  notes: string;
  totalPaise: number;
  lines: { id: string | null; lineNo: number; itemId: string | null; description: string; quantity: string; unit: string; rate: string; taxPct: string; deliveryDate: string | null }[];
}

const n = (v: string) => String(Number(v));

/** A plain list of what an amendment changes, for the approvers and for History. */
export function describeChanges(before: OrderSnapshot, after: OrderSnapshot, money: (paise: number) => string): string[] {
  const out: string[] = [];
  const same = (a: string | null, b: string | null) => (a ?? "") === (b ?? "");
  if (!same(before.deliveryDate, after.deliveryDate)) out.push(`Delivery date ${before.deliveryDate ?? "none"} to ${after.deliveryDate ?? "none"}`);
  if (before.paymentTerms !== after.paymentTerms) out.push("Payment terms changed");
  if (before.deliveryTerms !== after.deliveryTerms) out.push("Delivery terms changed");
  if (before.notes !== after.notes) out.push("Notes changed");
  const byId = new Map(before.lines.map((l) => [l.id, l]));
  const kept = new Set<string>();
  after.lines.forEach((l, i) => {
    const old = l.id ? byId.get(l.id) : undefined;
    if (!old) {
      out.push(`New line ${i + 1}: ${l.description}, ${n(l.quantity)} ${l.unit}`.trim());
      return;
    }
    kept.add(old.id!);
    const what: string[] = [];
    if (n(old.quantity) !== n(l.quantity)) what.push(`quantity ${n(old.quantity)} to ${n(l.quantity)}`);
    if (n(old.rate) !== n(l.rate)) what.push(`rate ${n(old.rate)} to ${n(l.rate)}`);
    if (n(old.taxPct) !== n(l.taxPct)) what.push(`tax ${n(old.taxPct)}% to ${n(l.taxPct)}%`);
    if (!same(old.deliveryDate, l.deliveryDate)) what.push(`delivery ${old.deliveryDate ?? "none"} to ${l.deliveryDate ?? "none"}`);
    if (old.description !== l.description) what.push("description changed");
    if (what.length) out.push(`${old.description}: ${what.join(", ")}`);
  });
  for (const l of before.lines) if (l.id && !kept.has(l.id)) out.push(`Line removed: ${l.description}`);
  if (before.totalPaise !== after.totalPaise) out.push(`Total ${money(before.totalPaise)} to ${money(after.totalPaise)}`);
  return out;
}
