/** What the housekeeping and security register shows (Module 10, part 1, stage A5): plain data, no database types. */
import type { BlobEnv } from "@/lib/files";
import type { ExpensePeriod } from "./expenses";
import type { BillTotals } from "./vendor-bills";
import type { FileRef } from "./views";

export interface VendorBillRowView {
  id: string;
  vendorId: string;
  vendorName: string;
  serviceId: string;
  serviceName: string;
  /** yyyy-mm-01: the month covered. */
  month: string;
  billNo: string;
  billDate: string;
  amountPaise: number;
  narration: string;
  file: FileRef | null;
  adviceNo: string;
  /** The linked Payment Desk request's state, read only. */
  adviceState: string | null;
  by: string;
  /** `file`: the old bill, when the change replaced or removed it (it opens with the same right as the current one). */
  history: { id: number; detail: string; reason: string | null; by: string; at: string; file: FileRef | null }[];
}

export interface VendorBillsPageData {
  can: { manage: boolean };
  today: string;
  period: ExpensePeriod;
  months: { value: string; label: string }[];
  /** The financial years offered: `value` is the calendar year it starts in, `label` like "Financial year 2026-27". */
  years: { value: string; label: string }[];
  vendors: { id: string; name: string; approved: boolean; services: string[] }[];
  /** Services that can be chosen for a new bill; a bill being revised also keeps its own. */
  services: { id: string; name: string; isActive: boolean }[];
  rows: VendorBillRowView[];
  totals: BillTotals;
  monthTotals: { month: string; label: string; totalPaise: number }[];
  uploadEnv: BlobEnv;
}

export interface BillServicesView {
  services: { id: string; name: string; isActive: boolean; uses: number }[];
}
