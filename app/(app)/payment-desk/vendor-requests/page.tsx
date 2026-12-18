import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { VendorRequestsView } from "@/components/payadv/vendor-requests/vendor-requests-view";
import { Skeleton } from "@/components/ui/skeleton";
import { getVendorRequestsPage } from "@/lib/payadv/data/vendor-requests";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Vendor Addition Requests" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function VendorRequestsPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <PageHeader
        title="Vendor Addition Requests"
        description="New vendor requests from submitters, and historical Payment Advice payees still waiting on a canonical vendor link."
      />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const d = await getVendorRequestsPage(await searchParams);
  return <VendorRequestsView tab={d.tab} rows={d.rows} reviewRows={d.reviewRows} pendingCount={d.pendingCount} msmeFollowUpCount={d.msmeFollowUpCount} />;
}
