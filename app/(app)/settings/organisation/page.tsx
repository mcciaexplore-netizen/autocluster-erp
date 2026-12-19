import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { PageHeader } from "@/components/common/page-header";
import { ApprovalTableCard } from "@/components/settings/organisation/approval-table-card";
import { DepartmentsCard } from "@/components/settings/organisation/departments-card";
import { HrAdminHeadCard } from "@/components/settings/organisation/hr-admin-head-card";
import { LeadersCard } from "@/components/settings/organisation/leaders-card";
import { LevelsCard } from "@/components/settings/organisation/levels-card";
import { LimitsCard } from "@/components/settings/organisation/limits-card";
import { Skeleton } from "@/components/ui/skeleton";
import { getOrganisationPage } from "@/lib/org-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Organisation" };

export default function OrganisationPage() {
  return (
    <AreaGate perm="org.setup" module="organisation" area="the Organisation set-up">
      <PageHeader title="Organisation" description="Who heads each department, the AGM and MD, ACDRI's 13 authority levels, and who approves what." />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body />
      </Suspense>
    </AreaGate>
  );
}

async function Body() {
  const d = await getOrganisationPage();
  return (
    <div className="flex flex-col gap-6">
      <DepartmentsCard departments={d.departments} people={d.people} />
      <LeadersCard people={d.people} leaders={d.leaders} />
      <HrAdminHeadCard people={d.people} head={d.hrAdminHead} steps={d.hrAdminHeadSteps} />
      <LevelsCard levels={d.levels} />
      <ApprovalTableCard rules={d.rules} approverOptions={d.approverOptions} requesterOptions={d.requesterOptions} />
      <LimitsCard emergencyLimit={d.emergencyLimit} />
    </div>
  );
}
