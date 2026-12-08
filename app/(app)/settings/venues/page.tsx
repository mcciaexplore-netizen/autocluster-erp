import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { VenueSettingsForm } from "@/components/settings/venue-settings";
import { getVenueSettings } from "@/lib/venues-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Venue settings" };

export default function VenueSettingsPage() {
  return (
    <AreaGate perm="venues.view" area="the venue settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Venues" description="The booking rules: holds, payment, deposits and refunds." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <VenueSettingsForm data={await getVenueSettings()} />;
}
