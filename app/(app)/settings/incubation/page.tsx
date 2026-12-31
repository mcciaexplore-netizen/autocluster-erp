import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { IncubationSettings } from "@/components/incubation/settings-view";
import { getIncubationSettings } from "@/lib/incubation-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Incubation settings" };

export default function IncubationSettingsPage() {
  return (
    <AreaGate perm="incubation.settings" module="incubation" area="the Incubation settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Incubation" description="Who bills the incubatees, the stages of a start-up, and the services they may ask for." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <IncubationSettings data={await getIncubationSettings()} />;
}
