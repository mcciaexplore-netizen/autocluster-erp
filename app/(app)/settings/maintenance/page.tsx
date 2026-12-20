import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { MaintenanceSettings } from "@/components/maintenance/settings-view";
import { getMaintenanceSettingsPage } from "@/lib/maintenance-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Maintenance settings" };

/** Settings > Maintenance: the equipment ID pattern, the calibration interval, the reminder days and the out-of-calibration policy. */
export default function MaintenanceSettingsPage() {
  return (
    <AreaGate perm="maintenance.settings" module="maintenance" area="the Maintenance settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Maintenance" description="How machines are numbered, how often they are calibrated, when reminders go out, and what happens when a machine is out of calibration." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <MaintenanceSettings data={await getMaintenanceSettingsPage()} />;
}
