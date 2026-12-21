import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { TargetsView } from "@/components/dashboard/targets-view";
import { getTargetsPage } from "@/lib/dashboard-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Targets and budgets" };

/** Settings > Targets and budgets: empty until ACDRI gives its figures. */
export default function TargetsPage() {
  return (
    <AreaGate perm="dashboard.targets" module="dashboard" area="the Targets and budgets">
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Targets and budgets" description="The revenue and expenditure targets and the budgets that the Management dashboard compares with. A budget is the amount allotted to a department; a target is the goal management sets. Every change is kept with its reason." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <TargetsView data={await getTargetsPage()} />;
}
