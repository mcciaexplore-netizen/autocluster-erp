import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { VenueCalendarView } from "@/components/venues/venue-calendar";
import { getVenueCalendar } from "@/lib/venues-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Venues" };

type Sp = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

export default function VenuesPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <PageHeader title="Venues" description="Which halls are free, held, blocked or booked, day by day." />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Calendar searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Calendar({ searchParams }: { searchParams: Sp }) {
  const sp = await searchParams;
  const data = await getVenueCalendar({ hall: one(sp.hall), view: one(sp.view), date: one(sp.date) });
  return <VenueCalendarView data={data} />;
}
