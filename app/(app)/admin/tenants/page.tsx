import type { Metadata } from "next";
import { Suspense } from "react";
import { TenantList } from "@/components/admin/tenant-list";
import { PageHeader } from "@/components/common/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { getTenantList } from "@/lib/admin-module-data";

export const instant = false;

export const metadata: Metadata = { title: "Admin: tenants" };

export default function Route() {
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Tenants" description="The companies that rent a space, with their agreements and rent." />
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  return <TenantList data={await getTenantList()} />;
}
