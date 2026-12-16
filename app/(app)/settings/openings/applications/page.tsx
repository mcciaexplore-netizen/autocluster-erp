import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { JobApplicationsView } from "@/components/settings/job-applications";
import { getJobApplications } from "@/lib/job-applications-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Job applications" };

type Search = Promise<{ opening?: string; status?: string }>;

export default function ApplicationsPage({ searchParams }: { searchParams: Search }) {
  return (
    <AreaGate perm="careers.applications" area="job applications">
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Job applications" description="Applications from the website's Careers page, with their CVs. Only HR and Admin see this page." />
        <Suspense fallback={<ListSkeleton rows={5} />}>
          <Body searchParams={searchParams} />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  return <JobApplicationsView data={await getJobApplications(q)} opening={q.opening ?? ""} status={q.status ?? ""} />;
}
