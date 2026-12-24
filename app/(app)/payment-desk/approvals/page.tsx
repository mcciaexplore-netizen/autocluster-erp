import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { DashboardFilters, FilteredEmptyState } from "@/components/payadv/dashboard/dashboard-filters";
import { DashboardTable } from "@/components/payadv/dashboard/dashboard-table";
import { DashboardTabs } from "@/components/payadv/dashboard/dashboard-tabs";
import { ExecutiveDashboard } from "@/components/payadv/dashboard/executive-dashboard";
import { StageLegend } from "@/components/payadv/dashboard/stage-legend";
import { Skeleton } from "@/components/ui/skeleton";
import { getApprovalsPage } from "@/lib/payadv/data/approvals";
import { approvalsPath } from "@/lib/payadv/links";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Approvals" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function ApprovalsPage({ searchParams }: { searchParams: Sp }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const d = await getApprovalsPage(await searchParams);
  const pendingLabel = d.canAuthority ? "Pending My Recommendation" : "Pending My Approval";
  const tabs = [
    ...(d.isExecutive ? [{ href: `${approvalsPath}?tab=executive`, label: "Executive Dashboard", active: d.tab === "executive" }] : []),
    { href: d.isExecutive ? `${approvalsPath}?tab=pending` : approvalsPath, label: pendingLabel, active: d.tab === "pending" },
    { href: `${approvalsPath}?tab=history`, label: "History", active: d.tab === "history" },
  ];

  if (d.tab === "executive") {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Executive Dashboard" description="Organization-wide payment pipeline overview" />
        <DashboardTabs tabs={tabs} label="Approvals" />
        <ExecutiveDashboard metrics={d.metrics} intervals={d.intervals} perMonth={d.perMonth} withApprovalLevels={d.withApprovalLevels} />
      </div>
    );
  }

  const { table, filters } = d;
  const rows = table.rows;
  const history = d.tab === "history";
  const subtitle = history ? "Your previous decisions" : `${rows.length} submission${rows.length === 1 ? "" : "s"} waiting for you`;
  const base = { tab: d.tab };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={d.canAuthority ? "Authority Recommendations" : "Approvals"} description={subtitle} />
      <DashboardTabs tabs={tabs} label="Approvals">
        <StageLegend withApprovalLevels={table.levels > 0} />
      </DashboardTabs>
      {d.pendingRefunds > 0 ? (
        <Link href={`${approvalsPath}/refund`} className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100">
          <span>
            <strong>
              {d.pendingRefunds} third party refund request{d.pendingRefunds === 1 ? "" : "s"}
            </strong>{" "}
            waiting for you
          </span>
          <span className="font-medium">Review →</span>
        </Link>
      ) : null}
      {history && (table.counts.total > 0 || d.hasFilters) ? (
        <DashboardFilters path={approvalsPath} base={base} filters={filters} counts={table.counts} levels={table.levels} showDecision report="history" />
      ) : null}
      {rows.length === 0 && d.hasFilters ? (
        <FilteredEmptyState path={approvalsPath} base={base} filters={filters} />
      ) : rows.length === 0 ? (
        <div className="rounded-lg border p-10 text-center text-sm text-muted-foreground">{history ? "No decisions recorded yet." : d.canAuthority ? "Nothing is waiting for your recommendation." : "Nothing is waiting for your approval."}</div>
      ) : (
        <>
          <DashboardTable rows={rows} variant={history ? "history" : "pending"} />
          {table.truncated ? <p className="text-xs text-muted-foreground">Showing the first {rows.length} submissions. Use the filters to narrow the list; the report downloads everything that matches.</p> : null}
        </>
      )}
    </div>
  );
}
