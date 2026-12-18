import type { Metadata } from "next";
import { Suspense } from "react";
import { BudgetForm } from "@/components/approvals/BudgetForm";
import { PageHeader } from "@/components/approvals/PageHeader";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { budgetFormProps } from "@/lib/approvals/form-data";
import { requirePage } from "@/lib/approvals/guard";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Budget Approval" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

/**
 * The Budget Approval form, for an event's budget: open to everyone who can open the Approval System, like the HR and Expenditure forms. It
 * goes to the one approver the requester picks; once approved, the requester can ask for a revision from the request's page.
 */
async function Body() {
  const user = await requirePage();
  return (
    <>
      <PageHeader intro="An event's budget, sent to the approver you choose. Total income, total expense and the surplus or deficit are worked out as you type." />
      <BudgetForm {...await budgetFormProps(user)} />
    </>
  );
}
