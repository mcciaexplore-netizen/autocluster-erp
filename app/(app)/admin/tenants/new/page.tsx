import type { Metadata } from "next";
import { Suspense } from "react";
import { TenantForm } from "@/components/admin/tenant-form";
import { Skeleton } from "@/components/ui/skeleton";
import { getTenantForm } from "@/lib/admin-module-data";

export const instant = false;

export const metadata: Metadata = { title: "Add a tenant" };

export default function Route() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <TenantForm tenant={await getTenantForm(null)} />;
}
