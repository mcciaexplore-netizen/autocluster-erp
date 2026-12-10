import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { BudgetForm } from "@/components/approvals/BudgetForm";
import { PageHeader } from "@/components/approvals/PageHeader";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { budgetRevisionProps } from "@/lib/approvals/form-data";
import { requirePage } from "@/lib/approvals/guard";
import { getRequestDetail } from "@/lib/approvals/request-queries";
import { idSchema } from "@/lib/approvals/validation";

/** Reads who is signed in and the request, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Revise Budget" };

type Params = Promise<{ id: string }>;

export default function Page({ params }: { params: Params }) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

/**
 * Asking for a revision of a budget, at any stage. Only the person who raised it may; anyone else goes back to the request's page. The form
 * starts from the latest version still standing. The server checks all of it again on submit.
 */
async function Body({ params }: { params: Params }) {
  const user = await requirePage();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();
  const asked = await getRequestDetail(id, user);
  if (!asked?.budget) notFound();
  if (!asked.budget.canRevise) redirect(`/approvals/requests/${id}?app=hr`);
  const baseId = asked.budget.baseId;
  const base = !baseId || baseId === asked.id ? asked : await getRequestDetail(baseId, user);
  if (!base?.budget) redirect(`/approvals/requests/${id}?app=hr`);
  return (
    <>
      <PageHeader intro="Change the budget at any stage. Every version already sent is kept, and the revision needs its own approval." />
      <BudgetForm {...await budgetRevisionProps(user, asked, base)} />
    </>
  );
}
