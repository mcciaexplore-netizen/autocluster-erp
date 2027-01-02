/**
 * The register of housekeeping and security bills (Module 10, part 1, stage A5): the pure parts. What a period's totals are, what a revision says in plain
 * words, and how a Payment Desk request's state is put. No database, no Next.js. Money is whole paise; dates are yyyy-mm-dd.
 */
import { formatDate } from "../format";
import { rupees } from "./format";
import { narrationChange } from "./rules";

/** The most one bill may be: 10 crore rupees, in paise. */
export const MAX_BILL_PAISE = 10_000_000_000;

export interface BillLine {
  serviceId: string;
  serviceName: string;
  vendorId: string;
  vendorName: string;
  amountPaise: number;
}

export interface VendorTotal {
  vendorId: string;
  name: string;
  totalPaise: number;
}

export interface ServiceTotal {
  serviceId: string;
  name: string;
  totalPaise: number;
  vendors: VendorTotal[];
}

export interface BillTotals {
  grandPaise: number;
  /** Each service that has a bill in the period, by name, with its vendors. */
  byService: ServiceTotal[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

export function billTotals(lines: readonly BillLine[]): BillTotals {
  const services = new Map<string, { serviceId: string; name: string; vendors: Map<string, VendorTotal> }>();
  let grandPaise = 0;
  for (const l of lines) {
    grandPaise += l.amountPaise;
    const s = services.get(l.serviceId) ?? { serviceId: l.serviceId, name: l.serviceName, vendors: new Map<string, VendorTotal>() };
    const v = s.vendors.get(l.vendorId) ?? { vendorId: l.vendorId, name: l.vendorName, totalPaise: 0 };
    v.totalPaise += l.amountPaise;
    s.vendors.set(l.vendorId, v);
    services.set(l.serviceId, s);
  }
  const byService = [...services.values()]
    .map((s) => ({ serviceId: s.serviceId, name: s.name, vendors: [...s.vendors.values()].sort(byName), totalPaise: [...s.vendors.values()].reduce((n, v) => n + v.totalPaise, 0) }))
    .sort(byName);
  return { grandPaise, byService };
}

export interface BillFacts {
  vendorName: string;
  serviceName: string;
  /** yyyy-mm-01 */
  month: string;
  billNo: string;
  billDate: string;
  amountPaise: number;
  narration: string;
  fileId: string | null;
  /** The number of the Payment Desk request it is linked to, or "". */
  adviceNo: string;
}

/** What changed between two versions of a bill, in plain words; empty when nothing did. */
export function describeBillChange(before: BillFacts, after: BillFacts): string[] {
  const out: string[] = [];
  if (before.vendorName !== after.vendorName) out.push(`vendor ${before.vendorName} to ${after.vendorName}`);
  if (before.serviceName !== after.serviceName) out.push(`service ${before.serviceName} to ${after.serviceName}`);
  if (before.month !== after.month) out.push(`month covered ${before.month.slice(0, 7)} to ${after.month.slice(0, 7)}`);
  if (before.billNo !== after.billNo) out.push(`bill number ${before.billNo} to ${after.billNo}`);
  if (before.billDate !== after.billDate) out.push(`bill date ${before.billDate} to ${after.billDate}`);
  if (before.amountPaise !== after.amountPaise) out.push(`amount ${rupees(before.amountPaise)} to ${rupees(after.amountPaise)}`);
  if (before.narration !== after.narration) out.push(narrationChange(before.narration, after.narration));
  if (before.fileId !== after.fileId) out.push(!after.fileId ? "bill file removed (the old file stays in History)" : before.fileId ? "bill file replaced (the old file stays in History)" : "bill file attached");
  if (before.adviceNo !== after.adviceNo) out.push(!after.adviceNo ? `link to Payment Desk request ${before.adviceNo} removed` : before.adviceNo ? `Payment Desk request ${before.adviceNo} to ${after.adviceNo}` : `linked to Payment Desk request ${after.adviceNo}`);
  return out;
}

/** The state of a Payment Desk request in plain words, for the register to show. Read only: nothing here changes it. */
export function adviceStateText(a: { status: string; paymentDoneAt: string | null }): string {
  // The day in India, written like the other dates ("10 Dec 2026"); the stored time is UTC, so its first ten letters can be the day before (Issue #190).
  if (a.paymentDoneAt) return `Paid on ${formatDate(a.paymentDoneAt)}`;
  switch (a.status) {
    case "APPROVED":
      return "Approved, payment not done yet";
    case "SUBMITTED":
      return "Waiting for approval";
    case "SENT_BACK":
      return "Sent back to the person who made it";
    case "REJECTED":
      return "Rejected";
    default:
      return a.status;
  }
}

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Does a vendor's list of services in Purchase mention the service? Whole words only, ignoring capitals: every word of the one must be among the words of
 * the other ("Housekeeping and cleaning" lists "Housekeeping"; "IT" does not list "Security", although "security" contains the letters "it": Issue #190).
 */
export function vendorListsService(labels: readonly string[], service: string): boolean {
  const s = wordsOf(service);
  if (!s.length) return false;
  return labels.some((l) => {
    const t = wordsOf(l);
    return t.length > 0 && (s.every((w) => t.includes(w)) || t.every((w) => s.includes(w)));
  });
}
