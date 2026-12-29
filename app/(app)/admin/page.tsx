import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminHome } from "@/components/admin/home";
import { PageHeader } from "@/components/common/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { getAdminHome } from "@/lib/admin-module-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Admin" };

export default function Route() {
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Admin" description="The Admin department's own records: tenants and agreements, rent and electricity, expenses, bills and maintenance requests." />
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  return <AdminHome data={await getAdminHome()} />;
}
