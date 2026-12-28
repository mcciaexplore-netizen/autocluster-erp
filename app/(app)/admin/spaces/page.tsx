import type { Metadata } from "next";
import { Suspense } from "react";
import { SpaceList } from "@/components/admin/space-list";
import { PageHeader } from "@/components/common/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { getSpaceList } from "@/lib/admin-module-data";

export const instant = false;

export const metadata: Metadata = { title: "Admin: spaces" };

export default function Route() {
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Spaces" description="The shops, halls and rooms that Admin lets out, and who has each today." />
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  return <SpaceList data={await getSpaceList()} />;
}
