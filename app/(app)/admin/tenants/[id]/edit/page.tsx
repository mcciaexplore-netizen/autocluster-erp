import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { TenantForm } from "@/components/admin/tenant-form";
import { Skeleton } from "@/components/ui/skeleton";
import { getTenantForm } from "@/lib/admin-module-data";

export const instant = false;

export const metadata: Metadata = { title: "Change a tenant" };

export default function Route({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const tenant = await getTenantForm(id);
  if (!tenant) notFound();
  return <TenantForm tenant={tenant} />;
}
