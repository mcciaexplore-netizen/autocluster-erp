import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { InwardView } from "@/components/projects/inward-view";
import { getInwardRegister } from "@/lib/projects-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Inward register" };

export default function InwardRegisterPage() {
  return (
    <>
      <PageHeader title="Inward register" description="Material received for projects and for feasibility checks: what, how many, whether it comes back, who received it and when." />
      <Suspense fallback={<ListSkeleton />}>
        <Body />
      </Suspense>
    </>
  );
}

async function Body() {
  return <InwardView data={await getInwardRegister()} />;
}
