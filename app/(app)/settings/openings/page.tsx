import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { OpeningsView } from "@/components/settings/openings";
import { getOpenings } from "@/lib/openings-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Job openings" };

export default function OpeningsPage() {
  return (
    <AreaGate perm="openings.manage" area="the job openings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Job openings" description="The roles the website's Careers page lists. Publish, take off or retire them; nothing is deleted." />
        <Suspense fallback={<ListSkeleton rows={4} />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  return <OpeningsView data={await getOpenings()} />;
}
