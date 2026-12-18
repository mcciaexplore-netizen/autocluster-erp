import Link from "next/link";
import { Fragment } from "react";
import { BankDetailsMismatchBadge, SentBackIndicators, StageAgingIndicator, StageBadge } from "@/components/payadv/finance/badges";
import { BulkFinanceProvider, BulkRowCheckbox, BulkSelectAll, type BulkRow } from "@/components/payadv/finance/bulk-actions";
import { SubmissionDownloadButtons } from "@/components/payadv/finance/download-buttons";
import { financeQuery } from "@/components/payadv/finance/finance-tabs";
import { formatDateOnly, formatIstDate } from "@/lib/payadv/date-time";
import { STAGE_AGE_SORT, type SearchParamsRecord, type SortColumn } from "@/lib/payadv/finance/filters";
import { formatMoney } from "@/lib/payadv/finance/display";
import type { FinanceDashboard } from "@/lib/payadv/finance/queries";
import { cn } from "@/lib/utils";

function SortHeader({ label, column, searchParams, sort, dir }: { label: string; column: SortColumn | typeof STAGE_AGE_SORT; searchParams: SearchParamsRecord; sort?: string; dir?: string }) {
  const isActive = sort === column;
  // The "longest in stage" sort starts with the oldest; every other column starts with the highest / latest.
  const first = column === STAGE_AGE_SORT ? "asc" : "desc";
  const nextDir = isActive ? (dir === "desc" ? "asc" : "desc") : first;
  return (
    <Link href={financeQuery(searchParams, { sort: column, dir: nextDir, page: undefined })} className="flex items-center gap-1 hover:text-primary">
      {label}
      {isActive ? <span>{dir === "asc" ? "▲" : "▼"}</span> : null}
    </Link>
  );
}

/** The matching submissions: sortable columns, a coloured stage badge with how long it has been there, per-tab extras, and (where one applies) the bulk selection. */
export function FinanceTable({ data, searchParams }: { data: FinanceDashboard; searchParams: SearchParamsRecord }) {
  const { rows, query, bulkAction } = data;
  const { tab, sort, dir } = query;
  const columnCount = (tab === "rejected" ? 12 : tab === "sent_back" ? 11 : 10) + (bulkAction ? 1 : 0);
  const header = (label: string, column: SortColumn, right = false) => (
    <th className={cn("px-4 py-3", right && "text-right")}>
      <SortHeader label={label} column={column} searchParams={searchParams} sort={sort} dir={dir} />
    </th>
  );

  const table = (
    <div className="overflow-x-auto rounded-2xl border bg-card">
      <table className="w-full min-w-[1100px] text-left text-sm">
        <thead className="border-b bg-muted/50 text-xs tracking-wide text-muted-foreground uppercase">
          <tr>
            {bulkAction ? (
              <th className="w-10 px-4 py-3">
                <BulkSelectAll />
              </th>
            ) : null}
            {header("Reference No.", "serialNo")}
            {header("Form Date", "formDate")}
            {header("Payee", "payeeName")}
            {header("Amount", "amount", true)}
            {header("Mode", "paymentMode")}
            {header("Submitted By", "submittedByName")}
            {header("Department", "submittedByDepartment")}
            <th className="px-4 py-3">
              <div className="flex flex-col gap-1">
                <SortHeader label="Status" column="status" searchParams={searchParams} sort={sort} dir={dir} />
                <SortHeader label="Longest in stage" column={STAGE_AGE_SORT} searchParams={searchParams} sort={sort} dir={dir} />
              </div>
            </th>
            {tab === "sent_back" || tab === "rejected" ? <th className="px-4 py-3">{tab === "rejected" ? "Rejected By / When" : "Remarks"}</th> : null}
            {tab === "rejected" ? <th className="px-4 py-3">Remarks</th> : null}
            <th className="px-4 py-3">Download</th>
            <th className="px-4 py-3">Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columnCount} className="px-4 py-8 text-center text-muted-foreground">
                No submissions match these filters.
              </td>
            </tr>
          ) : (
            rows.map((row, index) => {
              const previous = rows[index - 1];
              return (
                <Fragment key={row.id}>
                  {row.typeLabel !== previous?.typeLabel ? (
                    <tr className="border-y bg-primary/5">
                      <td colSpan={columnCount} className="px-4 py-2 text-xs font-semibold tracking-wide text-primary uppercase">
                        {row.typeLabel}
                      </td>
                    </tr>
                  ) : null}
                  <tr
                    className={cn(
                      "border-b last:border-0 hover:bg-muted/40",
                      tab === "sent_back" && row.sentBack?.isExpired ? "bg-red-50/70" : tab === "sent_back" && row.sentBack?.isStale ? "bg-amber-50/70" : "",
                    )}
                  >
                    {bulkAction ? (
                      <td className="px-4 py-3 align-top">
                        <BulkRowCheckbox id={row.id} />
                      </td>
                    ) : null}
                    <td className="px-4 py-3 font-medium whitespace-nowrap text-primary">
                      <div>{row.reference}</div>
                      <span className="mt-1 inline-flex rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">{row.typeLabel}</span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatDateOnly(row.formDate)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <span>{row.payeeName}</span>
                        <BankDetailsMismatchBadge bankDetailsMismatch={row.bankDetailsMismatch} />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">₹ {formatMoney(row.amount)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{row.paymentMode}</td>
                    <td className="px-4 py-3">{row.submittedByName}</td>
                    <td className="px-4 py-3">{row.submittedByDepartment}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-2">
                        <StageBadge stage={row.stage} />
                        {tab !== "sent_back" ? <StageAgingIndicator aging={row.aging} /> : null}
                        {tab === "verified_ready_payment" && !row.payableSet ? (
                          <span className="text-xs text-muted-foreground">
                            {row.payableNotSet}.{" "}
                            <Link href={row.href} className="font-medium underline">
                              Open to set
                            </Link>
                          </span>
                        ) : null}
                        {tab === "sent_back" ? <SentBackIndicators status={row.sentBack} /> : null}
                      </div>
                    </td>
                    {tab === "sent_back" ? (
                      <td className="max-w-[240px] truncate px-4 py-3" title={row.adminRemarks ?? ""}>
                        {row.adminRemarks ?? "-"}
                      </td>
                    ) : null}
                    {tab === "rejected" ? (
                      <td className="px-4 py-3">
                        <div>{row.rejectedBy ?? "-"}</div>
                        <div className="text-xs text-muted-foreground">{row.rejectedAt ? formatIstDate(row.rejectedAt) : "-"}</div>
                      </td>
                    ) : null}
                    {tab === "rejected" ? <td className="max-w-[260px] px-4 py-3 whitespace-pre-wrap">{row.rejectionRemarks ?? "-"}</td> : null}
                    <td className="px-4 py-3 align-top">
                      <SubmissionDownloadButtons attachments={row.attachments} pdfHref={row.pdfHref} pdfLabel={row.pdfLabel} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Link href={row.href} className="font-medium text-primary hover:underline">
                        View
                      </Link>
                    </td>
                  </tr>
                </Fragment>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );

  if (!bulkAction) return table;
  const bulkRows = rows.map(
    (row): BulkRow => ({
      id: row.id,
      reference: row.reference,
      payeeName: row.payeeName,
      amount: row.amount,
      paymentMode: row.paymentMode,
      payableAmount: row.payableAmount,
      billPassedFor: row.billPassedFor,
      totalPaid: row.totalPaid,
      basicAmount: row.basicAmount,
      gstAmount: row.gstAmount,
      href: row.href,
      selectable: row.selectable,
    }),
  );
  return (
    <BulkFinanceProvider action={bulkAction} rows={bulkRows} limit={data.bulkLimit}>
      {table}
    </BulkFinanceProvider>
  );
}

/** "Page 2 of 7" with Previous / Next that keep every filter. */
export function FinancePager({ page, totalPages, searchParams }: { page: number; totalPages: number; searchParams: SearchParamsRecord }) {
  const link = (label: string, target: number, disabled: boolean) => (
    <Link
      aria-disabled={disabled}
      href={financeQuery(searchParams, { page: String(target) })}
      className={cn("rounded-md border px-3 py-1.5", disabled ? "pointer-events-none opacity-40" : "hover:bg-muted")}
    >
      {label}
    </Link>
  );
  return (
    <div className="flex items-center justify-between text-sm text-muted-foreground">
      <span>
        Page {page} of {totalPages}
      </span>
      <div className="flex gap-2">
        {link("Previous", Math.max(1, page - 1), page <= 1)}
        {link("Next", Math.min(totalPages, page + 1), page >= totalPages)}
      </div>
    </div>
  );
}
