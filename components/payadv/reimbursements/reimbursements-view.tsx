import Link from "next/link";
import { PageHeader } from "@/components/common/page-header";
import { Input } from "@/components/ui/input";
import type { getReimbursementsPage, ReimbursementRow } from "@/lib/payadv/data/reimbursements";
import { formatDateOnly } from "@/lib/payadv/date-time";
import { displayNoFor, type PaymentMode } from "@/lib/payadv/document-identity";
import { financeRequestPath, requestPdfPath } from "@/lib/payadv/links";
import { APPROVAL_STAGE_STYLE, STAGE_FOR_TAB, STAGE_STYLE, type FixedStageTab } from "@/lib/payadv/pipeline";
import { MODE_LABEL, REIMBURSEMENTS_PATH, formatAmount, reimbursementsHeading, reimbursementsQuery } from "@/lib/payadv/vendor-review/reimbursements";
import { cn } from "@/lib/utils";
import { StageBadge } from "./stage-badge";

type SearchParams = Record<string, string | string[] | undefined>;
type PageData = Awaited<ReturnType<typeof getReimbursementsPage>>;

const filterInput = "h-10 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * The Reimbursements list itself: data in, markup out (the original's ReimbursementsView). Same stage tabs
 * as the Finance dashboard, the original's filters, 25 per page.
 */
export function ReimbursementsView({ sp, data }: { sp: SearchParams; data: PageData }) {
  const { tab, tabs, page, filters, rows, totalCount, totalAmount, totalPages, label } = data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={reimbursementsHeading(label)}
        description={`${totalCount} matching · ₹ ${formatAmount(totalAmount)} total. Open a reimbursement to review it and take action, exactly as in Submissions.`}
      />

      <div className="flex flex-wrap items-center gap-2">
        {tabs.map((item) => {
          const style = item.tab === "all" ? null : item.tab.startsWith("approval_") ? APPROVAL_STAGE_STYLE : STAGE_STYLE[STAGE_FOR_TAB[item.tab as Exclude<FixedStageTab, "all">]];
          const active = item.tab === tab;
          const classes = active
            ? style ? style.tabActive : "border-primary bg-primary text-primary-foreground"
            : style ? style.tabInactive : "border-border bg-card text-muted-foreground hover:border-primary hover:text-primary";
          return (
            <Link key={item.tab} href={reimbursementsQuery(sp, { tab: item.tab, page: undefined })} className={cn("rounded-lg border px-4 py-2 text-sm font-medium", classes)}>
              {item.label}
              {item.count === null ? "" : ` (${item.count})`}
            </Link>
          );
        })}
      </div>

      <form method="get" action={REIMBURSEMENTS_PATH} className="grid grid-cols-2 gap-4 rounded-2xl border bg-card p-4 sm:grid-cols-4 lg:grid-cols-6">
        <input type="hidden" name="tab" value={tab} />
        <FilterField label="From (Form Date)">
          <Input type="date" name="dateFrom" defaultValue={filters.dateFrom ?? ""} className={filterInput} />
        </FilterField>
        <FilterField label="To (Form Date)">
          <Input type="date" name="dateTo" defaultValue={filters.dateTo ?? ""} className={filterInput} />
        </FilterField>
        <FilterField label="Department">
          <Input type="text" name="department" defaultValue={filters.department ?? ""} className={filterInput} />
        </FilterField>
        <FilterField label="Payment Mode">
          <select name="paymentMode" defaultValue={filters.paymentMode ?? ""} className={filterInput}>
            <option value="">All</option>
            <option value="CASH">Cash</option>
            <option value="NEFT">Online</option>
          </select>
        </FilterField>
        <FilterField label="Search">
          <Input type="text" name="q" defaultValue={filters.q ?? ""} className={filterInput} />
        </FilterField>
        <div className="flex items-end gap-2">
          <button type="submit" className="h-10 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            Apply
          </button>
          <Link href={`${REIMBURSEMENTS_PATH}?paymentMode=`} className="inline-flex h-10 items-center rounded-lg border px-4 text-sm text-muted-foreground hover:bg-secondary">
            Clear
          </Link>
        </div>
      </form>

      <ReimbursementsTable rows={rows} tab={tab} label={label} />

      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>
          Page {page} of {totalPages}
        </span>
        <div className="flex gap-2">
          <Link
            aria-disabled={page <= 1}
            href={reimbursementsQuery(sp, { page: String(Math.max(1, page - 1)) })}
            className={cn("rounded-lg border px-3 py-1.5", page <= 1 ? "pointer-events-none opacity-40" : "hover:bg-secondary")}
          >
            Previous
          </Link>
          <Link
            aria-disabled={page >= totalPages}
            href={reimbursementsQuery(sp, { page: String(Math.min(totalPages, page + 1)) })}
            className={cn("rounded-lg border px-3 py-1.5", page >= totalPages ? "pointer-events-none opacity-40" : "hover:bg-secondary")}
          >
            Next
          </Link>
        </div>
      </div>
    </div>
  );
}

/** The reimbursements table: shared by the Reimbursements tab and the Finance dashboard section. */
export function ReimbursementsTable({ rows, tab = "all", label }: { rows: ReimbursementRow[]; tab?: string; label: string }) {
  return (
    <div className="overflow-x-auto rounded-2xl border bg-card">
      <table className="w-full text-left text-sm">
        <thead className="border-b bg-secondary/50 text-xs tracking-wide text-muted-foreground uppercase">
          <tr>
            <th className="px-4 py-3">Reference No.</th>
            <th className="px-4 py-3">Form Date</th>
            <th className="px-4 py-3">Submitted By</th>
            <th className="px-4 py-3">Department / Branch</th>
            <th className="px-4 py-3">Mode</th>
            <th className="px-4 py-3 text-right">Amount</th>
            <th className="px-4 py-3">Status</th>
            <th className="px-4 py-3">Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                No reimbursements match these filters.
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={row.id}
                className={cn(
                  "border-b last:border-0 hover:bg-secondary/40",
                  tab === "sent_back" && row.sendBackFlag === "expired" && "bg-red-50/70",
                  tab === "sent_back" && row.sendBackFlag === "stale" && "bg-amber-50/70",
                )}
              >
                <td className="px-4 py-3 font-medium whitespace-nowrap text-primary">
                  {displayNoFor(row.paymentMode as PaymentMode, row.serialNo, row.cashVoucherNo)}
                  <span className="mt-1 flex w-fit rounded-full bg-fuchsia-50 px-2 py-0.5 text-[11px] font-normal text-fuchsia-800">{label}</span>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{formatDateOnly(row.formDate)}</td>
                <td className="px-4 py-3">
                  <div>{row.submittedByName}</div>
                  <div className="text-xs text-muted-foreground">{row.submittedByEmail}</div>
                </td>
                <td className="px-4 py-3">
                  <div>{row.submittedByDepartment}</div>
                  <div className="text-xs text-muted-foreground">{row.branch ?? ""}</div>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{MODE_LABEL[row.paymentMode] ?? row.paymentMode}</td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">₹ {formatAmount(row.amount)}</td>
                <td className="px-4 py-3">
                  <StageBadge label={row.stageLabel} />
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <Link href={financeRequestPath(row.id)} className="font-medium text-primary hover:underline">
                    Open
                  </Link>
                  <a href={requestPdfPath(row.id)} target="_blank" rel="noreferrer" className="ml-4 font-medium text-primary hover:underline">
                    PDF
                  </a>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function FilterField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
      {label}
      {children}
    </label>
  );
}
