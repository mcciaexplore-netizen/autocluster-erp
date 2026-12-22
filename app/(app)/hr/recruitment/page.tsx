import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { RecruitmentView } from "@/components/recruitment/recruitment-view";
import { getRecruitment } from "@/lib/recruitment-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Recruitment" };

/**
 * HR > Recruitment (Issue #92): the one list of job openings and the applicant pipeline, for HR and Admin (careers.applications).
 * HR Studio's Recruitment tab shows this page in its frame (components/hr-link/tabs.ts); it also opens on its own.
 */
export default function RecruitmentPage() {
  return (
    <AreaGate perm="careers.applications" area="Recruitment">
      <div className="mx-auto max-w-7xl">
        <PageHeader
          title="Recruitment"
          description="Job openings and applicants in one place. Openings with Show on website on are on the website's Careers page; its applications arrive under Applied, with their CV. Only HR and Admin see this page."
        />
        <Suspense fallback={<ListSkeleton rows={5} />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <RecruitmentView data={await getRecruitment()} />;
}
