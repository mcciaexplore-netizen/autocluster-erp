/**
 * Fixed-rate contracts with a vendor for a set period (Pratik's answer 2, approval row 17). While one is active and covers the order's vendor,
 * department and day, an order to that vendor needs no new vendor quotation or approved PCS. Plain data and functions, safe in the browser,
 * the server and the tests.
 */
import { MAX_RUPEES } from "./pcs";
import { cleanLine, cleanText, LIMIT } from "./limits";
import { rupeesToPaise } from "@/lib/quotes/lines";

export const CONTRACT_STATUSES = ["WAITING", "ACTIVE", "REJECTED", "ENDED", "CANCELLED"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = { WAITING: "Waiting for approval", ACTIVE: "Active", REJECTED: "Not approved", ENDED: "Ended", CANCELLED: "Withdrawn" };
export const isContractStatus = (v: string): v is ContractStatus => (CONTRACT_STATUSES as readonly string[]).includes(v);

/** What is typed on a contract (text; the rate is rupees). */
export interface ContractInput {
  vendorId: string;
  /** Empty: every department. */
  deptCode: string;
  title: string;
  scope: string;
  rate: string;
  unit: string;
  validFrom: string;
  validTo: string;
  fileId: string | null;
}

export const emptyContractInput = (): ContractInput => ({ vendorId: "", deptCode: "", title: "", scope: "", rate: "", unit: "", validFrom: "", validTo: "", fileId: null });

export interface ContractValues {
  vendorId: string;
  deptCode: string | null;
  title: string;
  scope: string;
  /** Rupees with four decimals as text (the column is a numeric), or null. */
  rate: string | null;
  unit: string;
  validFrom: string;
  validTo: string;
  fileId: string | null;
}

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** Cleans and checks one contract. Throws a plain message for the first problem. */
export function cleanContractInput(raw: Partial<ContractInput>): ContractValues {
  const vendorId = cleanLine(raw.vendorId, 60, "the vendor");
  if (!vendorId) throw new Error("Please choose the vendor.");
  const title = cleanLine(raw.title, LIMIT.short, "the title");
  if (title.length < 3) throw new Error("Please give the contract a title, like “CNC job work, 2027”.");
  const scope = cleanText(raw.scope, LIMIT.line, "what the contract covers");
  const rateText = cleanLine(raw.rate, 20, "the rate");
  let rate: string | null = null;
  if (rateText) {
    const p = rupeesToPaise(rateText);
    if (p == null || p > MAX_RUPEES * 100) throw new Error("Please write the rate in rupees, like 850 or 1,250.50.");
    rate = (p / 100).toFixed(4);
  }
  const unit = cleanLine(raw.unit, 30, "the unit");
  if (rate != null && !unit) throw new Error("Please say what the rate is for, like “hour” or “piece”.");
  if (rate == null && !scope) throw new Error("Please write the fixed rate, or say in “What it covers” how the contract is priced.");
  const validFrom = cleanLine(raw.validFrom, 10, "the start date");
  const validTo = cleanLine(raw.validTo, 10, "the end date");
  if (!isDay(validFrom)) throw new Error("Please choose the day the contract starts.");
  if (!isDay(validTo)) throw new Error("Please choose the day the contract ends. A contract is for a set period.");
  if (validTo < validFrom) throw new Error("The contract cannot end before it starts.");
  return { vendorId, deptCode: cleanLine(raw.deptCode, 20, "the department") || null, title, scope, rate, unit, validFrom, validTo, fileId: raw.fileId?.trim() || null };
}

/** The part of a contract that decides whether it covers an order. */
export interface ContractCover {
  vendorId: string;
  deptCode: string | null;
  status: string;
  validFrom: string;
  validTo: string;
}

/** True when this contract is active on `day` for that vendor and department (a contract with no department covers all of them). */
export function contractCovers(c: ContractCover, want: { vendorId: string; deptCode: string; day: string }): boolean {
  return c.status === "ACTIVE" && c.vendorId === want.vendorId && (c.deptCode == null || c.deptCode === want.deptCode) && c.validFrom <= want.day && want.day <= c.validTo;
}

/** The contract that covers an order: the most specific one (a department's own before an all-departments one), then the latest to end. Null when none does. */
export function bestContract<T extends ContractCover & { id: string }>(list: readonly T[], want: { vendorId: string; deptCode: string; day: string }): T | null {
  const hits = list.filter((c) => contractCovers(c, want));
  hits.sort((a, b) => Number(b.deptCode != null) - Number(a.deptCode != null) || (a.validTo < b.validTo ? 1 : a.validTo > b.validTo ? -1 : 0) || (a.id < b.id ? -1 : 1));
  return hits[0] ?? null;
}

/** The same for the order screens: what the contract is, in a line. */
export const contractLine = (c: { title: string; validTo: string }, formatDate: (iso: string) => string): string => `${c.title} (until ${formatDate(c.validTo)})`;
