import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { BackLink } from "@/components/payadv/admin/shared";
import { WorkflowList } from "@/components/payadv/workflows/workflow-list";
import { Skeleton } from "@/components/ui/skeleton";
import { getWorkflowsPage } from "@/lib/payadv/data/workflows";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Approval workflows" };

export default function WorkflowsPage() {
  return (
    <div className="mx-auto max-w-4xl">
      <BackLink href="/settings/payment-desk">Payment Desk set-up</BackLink>
      <PageHeader title="Approval workflows" description="Who has to approve a request, and in which order. Add your own approval levels between the original steps." />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const data = await getWorkflowsPage();
  return <WorkflowList data={data} />;
}
