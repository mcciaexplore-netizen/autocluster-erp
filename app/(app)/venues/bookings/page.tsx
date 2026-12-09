import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { BookingsView } from "@/components/venues/bookings-view";
import { getVenueBookings } from "@/lib/venue-bookings-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Venue bookings" };

type Sp = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

export default function VenueBookingsPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <PageHeader title="Bookings" description="Every hall booking, from the website and by staff: requests, holds, payments and confirmations." />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Bookings searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Bookings({ searchParams }: { searchParams: Sp }) {
  const sp = await searchParams;
  const data = await getVenueBookings({ hall: one(sp.hall), status: one(sp.status), q: one(sp.q), from: one(sp.from), to: one(sp.to), show: one(sp.show) });
  return <BookingsView data={data} />;
}
