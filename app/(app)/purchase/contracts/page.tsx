import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { ContractsView } from "@/components/purchase/contracts-view";
import { blobEnv } from "@/lib/blob";
import { getContractsPage } from "@/lib/purchase-extras-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Rate contracts" };

export default function ContractsPage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <ContractsView data={await getContractsPage()} uploadEnv={blobEnv()} />;
}
