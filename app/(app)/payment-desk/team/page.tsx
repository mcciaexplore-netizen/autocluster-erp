import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { DashboardFilters, FilteredEmptyState } from "@/components/payadv/dashboard/dashboard-filters";
import { DashboardTable } from "@/components/payadv/dashboard/dashboard-table";
import { DashboardTabs } from "@/components/payadv/dashboard/dashboard-tabs";
import { StageLegend } from "@/components/payadv/dashboard/stage-legend";
import { Skeleton } from "@/components/ui/skeleton";
import { getTeamPage } from "@/lib/payadv/data/approvals";
import { teamPath } from "@/lib/payadv/links";
import { teamGrantLabel } from "@/lib/payadv/dashboard/scope";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Team submissions" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function TeamPage({ searchParams }: { searchParams: Sp }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const d = await getTeamPage(await searchParams);
  if (!d.grant || !d.table) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Team submissions" />
        <div className="rounded-lg border p-10 text-center text-sm text-muted-foreground">No branch or department has been given to your role yet. Ask your organisation administrator.</div>
      </div>
    );
  }
  const { table, filters, grant } = d;
  const total = table.counts.total;
  const base = { scope: grant.key };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Team submissions" description={`${total} submission${total === 1 ? "" : "s"} in ${grant.value}`} actions={<StageLegend withApprovalLevels={table.levels > 0} />} />
      {d.grants.length > 1 ? <DashboardTabs label="Branch or department" tabs={d.grants.map((g) => ({ href: `${teamPath}?scope=${encodeURIComponent(g.key)}`, label: teamGrantLabel(g), active: g.key === grant.key }))} /> : null}
      {total > 0 || d.hasFilters ? <DashboardFilters path={teamPath} base={base} filters={filters} counts={table.counts} levels={table.levels} showDecision={false} report="team" /> : null}
      {table.rows.length === 0 && d.hasFilters ? (
        <FilteredEmptyState path={teamPath} base={base} filters={filters} />
      ) : table.rows.length === 0 ? (
        <div className="rounded-lg border p-10 text-center text-sm text-muted-foreground">No submissions found for this team scope.</div>
      ) : (
        <>
          <DashboardTable rows={table.rows} variant="team" attachments={table.attachments} />
          {table.truncated ? <p className="text-xs text-muted-foreground">Showing the first {table.rows.length} submissions. Use the filters to narrow the list; the report downloads everything that matches.</p> : null}
        </>
      )}
    </div>
  );
}
