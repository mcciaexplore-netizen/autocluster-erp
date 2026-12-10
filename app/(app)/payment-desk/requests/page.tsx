import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { DashboardFilters, FilteredEmptyState } from "@/components/payadv/dashboard/dashboard-filters";
import { DashboardTable } from "@/components/payadv/dashboard/dashboard-table";
import { StageLegend } from "@/components/payadv/dashboard/stage-legend";
import { Skeleton } from "@/components/ui/skeleton";
import { getMyRequestsPage } from "@/lib/payadv/data/approvals";
import { myRequestsPath } from "@/lib/payadv/links";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "My requests" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function MyRequestsPage({ searchParams }: { searchParams: Sp }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const d = await getMyRequestsPage(await searchParams);
  const { table, filters } = d;
  const total = table.counts.total;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="My requests" description={`${total} submission${total === 1 ? "" : "s"} made using ${d.email}`} actions={<StageLegend withApprovalLevels={table.levels > 0} />} />
      {total > 0 || d.hasFilters ? <DashboardFilters path={myRequestsPath} base={{}} filters={filters} counts={table.counts} levels={table.levels} showDecision={false} report="requests" /> : null}
      {table.rows.length === 0 && d.hasFilters ? (
        <FilteredEmptyState path={myRequestsPath} base={{}} filters={filters} />
      ) : table.rows.length === 0 ? (
        <div className="rounded-lg border p-10 text-center text-sm text-muted-foreground">No submissions found for your login email.</div>
      ) : (
        <>
          <DashboardTable rows={table.rows} variant="requests" attachments={table.attachments} />
          {table.truncated ? <p className="text-xs text-muted-foreground">Showing the first {table.rows.length} submissions. Use the filters to narrow the list; the report downloads everything that matches.</p> : null}
        </>
      )}
    </div>
  );
}
