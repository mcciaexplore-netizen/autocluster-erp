import Link from "next/link";
import { FINANCE_PATH } from "@/components/payadv/finance/finance-tabs";
import type { FinanceFilterParams } from "@/lib/payadv/finance/filters";
import type { StageTab } from "@/lib/payadv/pipeline";

const inputClass = "h-10 rounded-lg border bg-background px-3 text-sm text-foreground";

function FilterField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
      {label}
      {children}
    </label>
  );
}

/**
 * The filter boxes (same fields as the original): form date range, payee, department, payment mode, search; Status only on "All".
 * A plain GET form, so the filters live in the address bar. `paymentMode` is always submitted (an empty value is the explicit "All"
 * choice, which the default payment-mode rule then leaves alone).
 */
export function FinanceFilterForm({ tab, filters }: { tab: StageTab; filters: FinanceFilterParams }) {
  return (
    <form method="get" action={FINANCE_PATH} className="grid grid-cols-2 gap-4 rounded-2xl border bg-card p-4 sm:grid-cols-4 lg:grid-cols-7">
      <input type="hidden" name="tab" value={tab} />
      {tab === "all" ? (
        <FilterField label="Status">
          <select name="status" defaultValue={filters.status ?? ""} className={inputClass}>
            <option value="">All</option>
            <option value="SUBMITTED">Submitted</option>
            <option value="SENT_BACK">Sent Back</option>
            <option value="REJECTED">Rejected</option>
            <option value="APPROVED">Approved</option>
          </select>
        </FilterField>
      ) : null}
      <FilterField label="From (Form Date)">
        <input type="date" name="dateFrom" defaultValue={filters.dateFrom ?? ""} className={inputClass} />
      </FilterField>
      <FilterField label="To (Form Date)">
        <input type="date" name="dateTo" defaultValue={filters.dateTo ?? ""} className={inputClass} />
      </FilterField>
      <FilterField label="Payee">
        <input type="text" name="payee" defaultValue={filters.payee ?? ""} className={inputClass} />
      </FilterField>
      <FilterField label="Department">
        <input type="text" name="department" defaultValue={filters.department ?? ""} className={inputClass} />
      </FilterField>
      <FilterField label="Payment Mode">
        <select name="paymentMode" defaultValue={filters.paymentMode ?? ""} className={inputClass}>
          <option value="">All</option>
          <option value="NEFT">NEFT</option>
          <option value="CASH">Cash</option>
        </select>
      </FilterField>
      <FilterField label="Search (serial/bill/submitter)">
        <input type="text" name="q" defaultValue={filters.q ?? ""} className={inputClass} />
      </FilterField>
      <div className="col-span-2 flex items-end gap-2 sm:col-span-4 lg:col-span-7">
        <button type="submit" className="h-10 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          Apply filters
        </button>
        <Link href={FINANCE_PATH} className="inline-flex h-10 items-center rounded-lg border px-4 text-sm text-muted-foreground hover:bg-muted">
          Clear
        </Link>
      </div>
    </form>
  );
}
