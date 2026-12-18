import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { FinanceRefundsTable } from "@/components/payadv/refund/refund-tables";
import { Skeleton } from "@/components/ui/skeleton";
import { getFinanceRefunds } from "@/lib/payadv/data/refunds";
import { financeRefundsPath } from "@/lib/payadv/links";
import { formatRupees } from "@/lib/payadv/refund/decision";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Refund Requests" };

export default function FinanceRefundsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

const fieldClass = "rounded-md border border-input bg-card px-2 py-1.5 text-sm";

/**
 * Every Refund request of the organisation, newest first, for Finance (needs refunds.view). Branch and date filters as
 * in the original (app/admin/refunds/page.tsx). Documents open through the permission-checked route, never a raw storage
 * address; the printable request is the refund's PDF route.
 */
async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { items, count, total, branches, filters, filtered } = await getFinanceRefunds(await searchParams);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Refund Requests"
        description={`${count} request${count === 1 ? "" : "s"}${filtered ? " matching the filters" : ""}, total ${formatRupees(total)}. Newest first.`}
        className="mb-0 md:mb-0"
      />

      <form method="GET" action={financeRefundsPath} className="flex flex-wrap items-end gap-3 rounded-md border bg-muted/40 p-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="refund-branch" className="text-xs font-medium text-muted-foreground">
            Branch
          </label>
          <select id="refund-branch" name="branch" defaultValue={filters.branch ?? ""} className={fieldClass}>
            <option value="">All branches</option>
            {branches.map((branch) => (
              <option key={branch} value={branch}>
                {branch}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="refund-date-from" className="text-xs font-medium text-muted-foreground">
            From
          </label>
          <input id="refund-date-from" type="date" name="dateFrom" defaultValue={filters.dateFrom ?? ""} className={fieldClass} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="refund-date-to" className="text-xs font-medium text-muted-foreground">
            To
          </label>
          <input id="refund-date-to" type="date" name="dateTo" defaultValue={filters.dateTo ?? ""} className={fieldClass} />
        </div>
        <button type="submit" className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground">
          Filter
        </button>
        {filtered ? (
          <Link href={financeRefundsPath} className="text-sm text-muted-foreground underline">
            Clear
          </Link>
        ) : null}
      </form>

      <FinanceRefundsTable items={items} />
    </div>
  );
}
