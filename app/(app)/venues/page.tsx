import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { VenueRegistrations } from "@/components/venues/venue-registrations";
import { getVenueBookings } from "@/lib/venue-bookings-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Hall booking registration" };

type Sp = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

export default function VenuesPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <PageHeader title="Hall booking registration" description="Every hall booking and registration, with its payment status. Filter by hall, payment, event dates, booking dates, or search by registration number or company." />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Records searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Records({ searchParams }: { searchParams: Sp }) {
  const sp = await searchParams;
  const records = await getVenueBookings({ hall: one(sp.hall), tab: one(sp.tab), pay: one(sp.pay), q: one(sp.q), from: one(sp.from), to: one(sp.to), bkFrom: one(sp.bkFrom), bkTo: one(sp.bkTo), order: "booked" });
  return <VenueRegistrations records={records} />;
}
