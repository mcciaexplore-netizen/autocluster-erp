import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { VenueHallsView } from "@/components/venues/venue-halls";
import { getVenueHalls } from "@/lib/venues-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Halls" };

export default function HallsPage() {
  return (
    <div>
      <PageHeader title="Halls" description="Each hall's capacity, rates, GST and deposit, and whether the website shows it." />
      <Suspense fallback={<ListSkeleton rows={4} />}>
        <Halls />
      </Suspense>
    </div>
  );
}

async function Halls() {
  return <VenueHallsView data={await getVenueHalls()} />;
}
