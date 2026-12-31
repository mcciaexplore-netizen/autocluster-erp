import type { Metadata } from "next";
import { Suspense } from "react";
import { VendorBillsView } from "@/components/admin/vendor-bills-view";
import { PageHeader } from "@/components/common/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { getVendorBillsPage } from "@/lib/admin-vendor-bill-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Housekeeping and security bills" };

export default function Route({ searchParams }: { searchParams: Promise<{ month?: string; year?: string }> }) {
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Housekeeping and security bills" description="The bills of the housekeeping and security vendors, by the month they cover. A register only: nothing is paid or approved here." />
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Promise<{ month?: string; year?: string }> }) {
  const sp = await searchParams;
  return <VendorBillsView data={await getVendorBillsPage({ month: typeof sp.month === "string" ? sp.month : undefined, year: typeof sp.year === "string" ? sp.year : undefined })} />;
}
