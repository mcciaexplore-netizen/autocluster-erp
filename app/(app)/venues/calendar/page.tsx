import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { VenueCalendarHome } from "@/components/venues/venue-calendar-home";
import { getVenueTimeline } from "@/lib/venues-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Venues calendar" };

type Sp = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

export default function VenueCalendarPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <PageHeader title="Calendar" description="Which halls are free, held, blocked or booked: a box for each hall with its week, dates and timings." />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Calendar searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Calendar({ searchParams }: { searchParams: Sp }) {
  const sp = await searchParams;
  const layout = one(sp.layout) === "timeline" ? "timeline" : "boxes";
  // The boxes show one week per hall; the timeline shows the Day, Week, 2 weeks or Month chosen; phones also get the month grid.
  const timeline = await getVenueTimeline({ hall: one(sp.hall), view: layout === "boxes" ? "week" : one(sp.view), date: one(sp.date), grid: true });
  return <VenueCalendarHome timeline={timeline} layout={layout} full24={one(sp.full) === "1"} />;
}
