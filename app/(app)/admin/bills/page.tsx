import type { Metadata } from "next";
import { Suspense } from "react";
import { BillsView } from "@/components/admin/bills-view";
import { PageHeader } from "@/components/common/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { getBillsPage } from "@/lib/admin-bill-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Rent bills" };

export default function Route({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Rent bills" description="Each month's draft rent bills, made from the agreements, the electricity terms and the meter readings." />
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  return <BillsView data={await getBillsPage(typeof sp.month === "string" ? sp.month : undefined)} />;
}
