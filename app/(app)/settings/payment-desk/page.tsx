import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { AdminHub } from "@/components/payadv/admin/admin-hub";
import { Skeleton } from "@/components/ui/skeleton";
import { getAdminHub } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Payment Desk set-up" };

export default function BackOfficePage() {
  return (
    <div>
      <PageHeader title="Payment Desk set-up" description="Set up and run your organisation's Payment Desk: details, numbers, documents, people and roles." />
      <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const { sections } = await getAdminHub();
  return <AdminHub sections={sections} />;
}
