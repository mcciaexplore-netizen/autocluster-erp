import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { ChallansView } from "@/components/projects/challans-view";
import { getChallanList } from "@/lib/projects-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Challans" };

export default function ChallansPage() {
  return (
    <>
      <PageHeader title="Challans" description="Returnable challans of outsourced jobs: what went to a vendor, what came back, and what is late." />
      <Suspense fallback={<ListSkeleton />}>
        <Body />
      </Suspense>
    </>
  );
}

async function Body() {
  const { rows } = await getChallanList();
  return <ChallansView rows={rows} />;
}
