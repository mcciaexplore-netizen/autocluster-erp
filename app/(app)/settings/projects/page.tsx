import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { ProjectSettingsView } from "@/components/projects/settings-view";
import { getProjectSettingsData } from "@/lib/projects-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Project settings" };

/** Settings > Projects: the board columns, the number patterns, the machine fields and the vendor list. */
export default function ProjectSettingsPage() {
  return (
    <AreaGate perm="settings.edit" module="projects" area="the project settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Projects" description="The columns of the Project board, number patterns for the inward register and challans, machine IDs and calibration dates, and the vendor list." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <ProjectSettingsView data={await getProjectSettingsData()} />;
}
