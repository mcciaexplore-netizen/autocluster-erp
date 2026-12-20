import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { LabSettingsView } from "@/components/lab/settings-view";
import { blobEnv } from "@/lib/blob";
import { getLabSettingsPage } from "@/lib/lab-report-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Lab work settings" };

/** Settings > Lab work: report numbers, document control, dropdown lists, sign-off lines, tests and data sheet templates. */
export default function LabSettingsPage() {
  return (
    <AreaGate perm="lab.settings" module="lab" area="the Lab work settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Lab work" description="Report numbers and sample retention, the document-control details of each form, dropdown lists, sign-off lines, the test list and the raw data sheet templates." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <LabSettingsView data={await getLabSettingsPage()} uploadEnv={blobEnv()} />;
}
