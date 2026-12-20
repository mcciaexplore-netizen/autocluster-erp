import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { RequestList } from "@/components/maintenance/request-list";
import { getRequestList } from "@/lib/maintenance-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Maintenance requests" };

export default function RequestsPage({ searchParams }: { searchParams: Promise<{ machine?: string }> }) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Promise<{ machine?: string }> }) {
  const { machine } = await searchParams;
  return <RequestList data={await getRequestList(machine)} />;
}
