/**
 * Purchase requests (Module 8, part C): a HOD (or Admin for urgent procurement) asks for something to be bought. What is typed, how it is
 * checked, the words for each status, and the band guidance. Plain data and functions, safe in the browser, the server and the tests.
 */
import { parseQty } from "@/lib/inventory/numbers";
import { rupeesToPaise } from "@/lib/quotes/lines";
import { capList, cleanLine, cleanText, LIMIT } from "./limits";

export const REQUEST_STATUSES = ["DRAFT", "ASKED", "APPROVED", "REJECTED", "CONVERTED"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  DRAFT: "Draft",
  ASKED: "Waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CONVERTED: "Order made",
};
export const isRequestStatus = (v: string): v is RequestStatus => (REQUEST_STATUSES as readonly string[]).includes(v);

export const URGENCIES = ["NORMAL", "URGENT"] as const;
export type Urgency = (typeof URGENCIES)[number];
export const URGENCY_LABEL: Record<Urgency, string> = { NORMAL: "Normal", URGENT: "Urgent" };
export const isUrgency = (v: unknown): v is Urgency => (URGENCIES as readonly unknown[]).includes(v);

export interface RequestLineInput {
  /** An Inventory item, or empty when the line is typed text. */
  itemId: string | null;
  description: string;
  quantity: string;
  unit: string;
}

/** What is typed on the request form (text, nothing here is trusted). */
export interface RequestInput {
  deptCode: string;
  title: string;
  reason: string;
  urgency: string;
  requiredBy: string;
  /** Rupees, as typed. */
  estimated: string;
  /** A project reference or an enquiry number, for outsourced work. */
  link: string;
  lines: RequestLineInput[];
  fileIds: string[];
  /** The vendors the person would prefer (optional): a hint for Purchase. */
  vendorIds: string[];
}

export const emptyRequestInput = (): RequestInput => ({ deptCode: "", title: "", reason: "", urgency: "NORMAL", requiredBy: "", estimated: "", link: "", lines: [{ itemId: null, description: "", quantity: "", unit: "" }], fileIds: [], vendorIds: [] });

export interface RequestValues {
  deptCode: string;
  title: string;
  reason: string;
  urgency: Urgency;
  requiredBy: string | null;
  estimatedPaise: number;
  link: string | null;
  lines: { itemId: string | null; description: string; quantity: string; unit: string }[];
  fileIds: string[];
  vendorIds: string[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The largest amount a request may state (rupees): a typing slip, not a business rule. */
export const MAX_ESTIMATE_RUPEES = 100_00_00_000;

/** Cleans and checks what was typed. Throws a plain message for the first problem. */
export function cleanRequestInput(raw: Partial<RequestInput>): RequestValues {
  const deptCode = cleanLine(raw.deptCode, 20, "the department");
  if (!deptCode) throw new Error("Please choose the department.");
  const title = cleanLine(raw.title, LIMIT.short, "the title");
  if (title.length < 3) throw new Error("Please write what is needed, in a few words.");
  const reason = cleanText(raw.reason, 1000, "the reason");
  const urgency = String(raw.urgency ?? "NORMAL");
  if (!isUrgency(urgency)) throw new Error("Please choose Normal or Urgent.");
  const requiredBy = cleanLine(raw.requiredBy, 10, "the required-by date");
  if (requiredBy && !DAY.test(requiredBy)) throw new Error("Please choose the date the items are needed by.");
  const est = cleanLine(raw.estimated, 20, "the estimated amount");
  let estimatedPaise = 0;
  if (est) {
    const p = rupeesToPaise(est);
    if (p == null || p > MAX_ESTIMATE_RUPEES * 100) throw new Error("Please write the estimated amount in rupees, like 25000 or 25,000.50.");
    estimatedPaise = p;
  }
  const lines = capList(raw.lines ?? [], LIMIT.lines + 1);
  if (lines.length > LIMIT.lines) throw new Error(`A request can have up to ${LIMIT.lines} lines.`);
  const out = lines
    .filter((l) => l && (l.itemId || String(l.description ?? "").trim() || String(l.quantity ?? "").trim()))
    .map((l, i) => {
      const n = i + 1;
      const description = cleanLine(l.description, 300, `the description on line ${n}`);
      // A line from the item list may leave the description empty: the item's name is used.
      if (!description && !l.itemId?.trim()) throw new Error(`Please write what is needed on line ${n}, or choose an item.`);
      const q = parseQty(String(l.quantity ?? "").trim());
      if (q == null || Number(q) <= 0) throw new Error(`Please write the quantity on line ${n} as a number more than 0, like 5 or 2.5.`);
      if (Number(q) > 999_999_999) throw new Error(`The quantity on line ${n} is too large.`);
      return { itemId: l.itemId?.trim() || null, description, quantity: q, unit: cleanLine(l.unit, 30, `the unit on line ${n}`) };
    });
  const fileIds = [...new Set((raw.fileIds ?? []).map((x) => String(x)))];
  if (fileIds.length > LIMIT.files) throw new Error(`A request can have up to ${LIMIT.files} files.`);
  const vendorIds = [...new Set((raw.vendorIds ?? []).map((x) => String(x).trim()).filter(Boolean))];
  if (vendorIds.length > LIMIT.preferredVendors) throw new Error(`A request can name up to ${LIMIT.preferredVendors} preferred vendors.`);
  return { deptCode, title, reason, urgency, requiredBy: requiredBy || null, estimatedPaise, link: cleanLine(raw.link, 60, "the project or enquiry reference") || null, lines: out, fileIds, vendorIds };
}

/** What is still missing before a request can be sent for approval, in plain words; null when it is ready. */
export function readyToAsk(v: Pick<RequestValues, "lines" | "estimatedPaise" | "reason">): string | null {
  if (!v.lines.length) return "Please add at least one line: what is needed and how many.";
  if (v.estimatedPaise <= 0) return "Please write the estimated amount.";
  if (v.reason.trim().length < 5) return "Please write why this is needed.";
  return null;
}

// ---- The Approval Form's bands (guidance only) -------------------------------------------------------------------------------------------

export interface Band {
  id: string;
  amountFromPaise: number;
  /** Empty means "and above". */
  amountToPaise: number | null;
  method: string;
  signatories: string;
}

/** The band an amount falls in (from is included, to is not), or null when no band is set up for it. */
export function bandFor(bands: readonly Band[], paise: number): Band | null {
  return bands.find((b) => paise >= b.amountFromPaise && (b.amountToPaise == null || paise < b.amountToPaise)) ?? null;
}

/** "Up to 1,00,000", "1,00,000 to 5,00,000", "5,00,000 and above" for the guidance line. */
export function bandRange(b: Band, money: (paise: number) => string): string {
  if (b.amountToPaise == null) return `${money(b.amountFromPaise)} and above`;
  if (b.amountFromPaise === 0) return `Below ${money(b.amountToPaise)}`;
  return `${money(b.amountFromPaise)} up to ${money(b.amountToPaise)}`;
}

/** What is wrong with a list of bands (they must not overlap, and each range must make sense); null when fine. */
export function bandsProblem(bands: readonly { amountFromPaise: number; amountToPaise: number | null }[]): string | null {
  const sorted = [...bands].sort((a, b) => a.amountFromPaise - b.amountFromPaise);
  for (let i = 0; i < sorted.length; i++) {
    const b = sorted[i];
    if (b.amountFromPaise < 0) return "An amount cannot be below 0.";
    if (b.amountToPaise != null && b.amountToPaise <= b.amountFromPaise) return "In each band, the upper amount must be more than the lower one.";
    const next = sorted[i + 1];
    if (next && (b.amountToPaise == null || b.amountToPaise > next.amountFromPaise)) return "Two bands overlap. Each amount should fall in one band only.";
  }
  return null;
}
