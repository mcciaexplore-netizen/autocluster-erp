import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { RatesView } from "@/components/quotations/rates-view";
import { blobEnv } from "@/lib/blob";
import { getRatesPage } from "@/lib/quotes-data";
import { todayInIndia } from "@/lib/tickets";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Rates" };

export default function RatesPageRoute() {
  return (
    <>
      <PageHeader title="Rates" description="Customer rate cards, special rates and rate contracts. A rate that is different from the authorised one needs approval." />
      <Suspense fallback={<ListSkeleton />}>
        <Body />
      </Suspense>
    </>
  );
}

async function Body() {
  const data = await getRatesPage();
  return <RatesView data={data} today={todayInIndia()} uploadEnv={blobEnv()} />;
}
