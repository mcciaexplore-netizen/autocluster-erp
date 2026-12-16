import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { VenueHolidaysView } from "@/components/venues/venue-holidays";
import { getVenueHolidays } from "@/lib/venue-holidays-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Holidays" };

type Sp = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

export default function VenueHolidaysPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <PageHeader title="Holidays" description="Auto Cluster holidays and national holidays. They are marked on the Venues calendar, and machines that need an operator don't work on them." />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Holidays searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Holidays({ searchParams }: { searchParams: Sp }) {
  const sp = await searchParams;
  return <VenueHolidaysView data={await getVenueHolidays({ kind: one(sp.kind), past: one(sp.past) })} />;
}
