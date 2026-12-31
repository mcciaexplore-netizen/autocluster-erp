import type { Metadata } from "next";
import { Suspense } from "react";
import { RequestsView } from "@/components/admin/requests-view";
import { PageHeader } from "@/components/common/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { getRequestsPage } from "@/lib/admin-request-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Maintenance requests to Admin" };

/**
 * Outside the /admin area on purpose: a head of department who is not in the Admin department raises a request here without opening Admin. The loader checks
 * who the person is (a right to raise, or the Admin department) and that the module is on.
 */
export default function Route() {
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Maintenance requests to Admin" description="Raise a request for the building (a tap, a light, a lock, cleaning) and follow it until the Admin department marks it done. For a machine, use Maintenance." />
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  return <RequestsView data={await getRequestsPage()} />;
}
