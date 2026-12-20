import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { LabHomeView } from "@/components/lab/lab-home";
import { getLabHome } from "@/lib/lab-report-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Lab work" };

export default function LabPage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <LabHomeView data={await getLabHome()} />;
}
