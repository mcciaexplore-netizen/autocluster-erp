import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { StructureManager } from "@/components/payadv/masters/structure-manager";
import { Skeleton } from "@/components/ui/skeleton";
import { can } from "@/lib/auth/can";
import { getCurrentUser } from "@/lib/auth/current-user";
import { getStructurePage } from "@/lib/payadv/data/structure";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Departments" };

export default function Page() {
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Departments" description="The departments of your organisation. Staff belong to one, request approvals can go to its head, and a workflow can be set up for one." />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const d = await getStructurePage("department");
  const me = await getCurrentUser();
  return <StructureManager kind="department" items={d.items} people={d.people} listsHref={me && can(me, "settings.edit") ? "/settings/lists" : null} />;
}
