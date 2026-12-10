import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { BackLink } from "@/components/payadv/admin/shared";
import { WorkflowEditor } from "@/components/payadv/workflows/workflow-editor";
import { getWorkflowEditor } from "@/lib/payadv/data/workflows";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Approval workflow" };

export default function WorkflowPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="mx-auto max-w-4xl">
      <BackLink href="/settings/payment-desk/workflows">All workflows</BackLink>
      <Suspense fallback={<FormSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const page = await getWorkflowEditor(id);
  if (!page) notFound();
  const { workflow } = page;
  return (
    <>
      <header className="mb-6">
        <h1 className="font-title text-3xl text-primary md:text-4xl">{workflow.name}</h1>
        <p className="mt-1 text-muted-foreground">
          {page.typeLabel} · {workflow.departmentName ?? "All departments"}
        </p>
      </header>
      <WorkflowEditor key={`${workflow.id}-${workflow.name}-${workflow.isActive}-${workflow.stages.map((s) => `${s.id}:${s.name}:${s.isActive}:${s.approverMode}:${s.approverMemberId}:${s.approverRoleId}:${s.alternateMemberId}`).join("|")}`} workflow={workflow} typeLabel={page.typeLabel} options={page.options} />
    </>
  );
}
