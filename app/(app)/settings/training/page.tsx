import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { TrainingSettings } from "@/components/training/settings-view";
import { getTrainingSettings } from "@/lib/training-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Skill Development settings" };

export default function TrainingSettingsPage() {
  return (
    <AreaGate perm="training.settings" module="training" area="the Skill Development settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Skill Development" description="Feedback questions, the GST of a paid programme, and what is printed on a certificate." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <TrainingSettings data={await getTrainingSettings()} />;
}
