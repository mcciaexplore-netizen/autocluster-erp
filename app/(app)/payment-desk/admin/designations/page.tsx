import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { StructureManager } from "@/components/payadv/masters/structure-manager";
import { Skeleton } from "@/components/ui/skeleton";
import { getStructurePage } from "@/lib/payadv/data/structure";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Designations" };

export default function Page() {
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Designations" description="The job titles used on the staff roster." />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const d = await getStructurePage("designation");
  return <StructureManager kind="designation" items={d.items} people={d.people} />;
}
