import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { VenueOnlinePayments } from "@/components/settings/venue-online-payments";
import { WebsiteSettings } from "@/components/settings/website-settings";
import { getVenuePaymentSettings } from "@/lib/venues-data";
import { getWebsiteSettings } from "@/lib/website-settings-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Website settings" };

export default function WebsiteSettingsPage() {
  return (
    <AreaGate perm="crm.routing.view" area="the website settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Website" description="Where website enquiries go, the emails about them, and how hall bookings are paid." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  const [data, payments] = await Promise.all([getWebsiteSettings(), getVenuePaymentSettings()]);
  return (
    <div className="flex flex-col gap-6">
      <WebsiteSettings data={data} />
      <VenueOnlinePayments data={payments} />
    </div>
  );
}
