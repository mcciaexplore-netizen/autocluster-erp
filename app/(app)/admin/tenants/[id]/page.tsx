import type { Metadata } from "next";
import { Suspense } from "react";
import { TenantBilling } from "@/components/admin/tenant-billing";
import { TenantDetail } from "@/components/admin/tenant-detail";
import { Skeleton } from "@/components/ui/skeleton";
import { getTenantBilling } from "@/lib/admin-bill-data";
import { getTenantDetail } from "@/lib/admin-module-data";

export const instant = false;

export const metadata: Metadata = { title: "Tenant" };

export default function Route({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [detail, billing] = await Promise.all([getTenantDetail(id), getTenantBilling(id)]);
  return (
    <>
      <TenantDetail data={detail} />
      <TenantBilling tenantId={id} data={billing} />
    </>
  );
}
