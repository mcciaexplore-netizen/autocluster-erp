import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { DashboardSettings } from "@/components/dashboard/settings-view";
import { getDashboardSettingsPage } from "@/lib/dashboard-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Dashboard settings" };

/** Settings > Dashboard: the month the financial year starts. */
export default function DashboardSettingsPage() {
  return (
    <AreaGate perm="dashboard.settings" module="dashboard" area="the Dashboard settings">
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Dashboard" description="The month the financial year starts, for the quarters, half-years and the year on the Management dashboard." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <DashboardSettings {...(await getDashboardSettingsPage())} />;
}
