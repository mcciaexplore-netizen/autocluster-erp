import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { AnalyticsPanels } from "@/components/payadv/finance/analytics-panels";
import { DashboardSkeleton } from "@/components/payadv/finance/skeletons";
import { FinanceFilterForm } from "@/components/payadv/finance/filter-form";
import { FinanceTable, FinancePager } from "@/components/payadv/finance/finance-table";
import { FINANCE_PATH, FinanceTabs } from "@/components/payadv/finance/finance-tabs";
import { PipelineSummary } from "@/components/payadv/finance/pipeline-summary";
import { getFinanceDashboard } from "@/lib/payadv/data/finance";
import { searchParamsRecordToURLSearchParams, type SearchParamsRecord } from "@/lib/payadv/finance/filters";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Finance" };

type Sp = Promise<SearchParamsRecord>;

export default function FinancePage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <PageHeader title="Finance" description="Every Payment Advice, Cash Voucher and Staff Reimbursement, from the authority's recommendation to payment. Receive, verify and pay here." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const money = (value: number) => `₹ ${value.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

async function Body({ searchParams }: { searchParams: Sp }) {
  const sp = await searchParams;
  const data = await getFinanceDashboard(sp);
  const { query } = data;
  const exportParams = searchParamsRecordToURLSearchParams(sp).toString();
  const needsPayableOn = query.needsPayable;
  const needsPayableHref = (on: boolean) => {
    const params = searchParamsRecordToURLSearchParams(sp);
    params.set("tab", "verified_ready_payment");
    params.delete("page");
    if (on) params.set("needsPayable", "1");
    else params.delete("needsPayable");
    return `${FINANCE_PATH}?${params.toString()}`;
  };

  return (
    <div className="flex flex-col gap-8">
      <PipelineSummary
        metrics={data.summary}
        hrefFor={(tab) => `${FINANCE_PATH}?tab=${tab}${data.defaultMode ? `&paymentMode=${data.defaultMode}` : ""}`}
      />

      <section className="flex flex-col gap-6" aria-label="Submissions">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-title text-2xl text-primary">Submissions</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {data.total.count} matching · {money(data.total.amount)} total
            </p>
          </div>
          {data.can.export ? (
            <a href={`/api/payment-desk/export${exportParams ? `?${exportParams}` : ""}`} className="inline-flex h-10 items-center rounded-lg border border-primary px-4 text-sm font-medium text-primary hover:bg-primary/5">
              Export to Excel
            </a>
          ) : null}
        </div>

        <FinanceTabs tabs={data.tabs} active={query.tab} searchParams={sp} />
        <FinanceFilterForm tab={query.tab} filters={query.filters} />

        {query.tab === "verified_ready_payment" && (data.needsPayableCount > 0 || needsPayableOn) ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
            <p>
              <strong>{data.needsPayableCount}</strong> item{data.needsPayableCount === 1 ? " has" : "s have"} no payable calculation. Bulk payment will use the Basic amount with no deductions.
            </p>
            <Link
              href={needsPayableHref(!needsPayableOn)}
              className={`rounded-md border px-3 py-1.5 text-sm font-medium ${needsPayableOn ? "border-primary bg-primary text-primary-foreground" : "border-sky-300 bg-white text-sky-900 hover:bg-sky-100"}`}
            >
              {needsPayableOn ? "Show all Verified" : "Needs payable calculation"}
            </Link>
          </div>
        ) : null}

        <FinanceTable data={data} searchParams={sp} />
        <FinancePager page={data.page} totalPages={data.totalPages} searchParams={sp} />
      </section>

      <section aria-label="Overview" className="flex flex-col gap-3">
        <h2 className="font-title text-xl text-primary">Overview</h2>
        <p className="-mt-2 text-xs text-muted-foreground">Financial year {data.financialYear}{data.defaultMode ? ` · ${data.defaultMode}-focused` : " · all submissions"}</p>
        <AnalyticsPanels analytics={data.analytics} />
      </section>
    </div>
  );
}
