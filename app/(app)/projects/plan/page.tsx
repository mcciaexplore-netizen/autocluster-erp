import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { PlanDayView } from "@/components/projects/plan-day-view";
import { getPlanDay } from "@/lib/projects-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Project plans" };

export default function ProjectPlansPage() {
  return (
    <>
      <PageHeader title="Plans" description="What each department has planned, day by day. The head of a department plans it, on the project's page." />
      <Suspense fallback={<ListSkeleton />}>
        <Body />
      </Suspense>
    </>
  );
}

async function Body() {
  return <PlanDayView data={await getPlanDay()} />;
}
