import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/approvals/PageHeader";
import { ExpenditureForm } from "@/components/approvals/RequestForms";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { expenditureFormProps } from "@/lib/approvals/form-data";
import { requirePage } from "@/lib/approvals/guard";

/** Reads who is signed in and the address's query, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Expenses" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function Page({ searchParams }: { searchParams: Sp }) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * The one expense form, for any amount, with the same fields. Below the threshold the first approver's decision is final; from the threshold
 * up the first approver recommends it to the Director General.
 */
async function Body({ searchParams }: { searchParams: Sp }) {
  const user = await requirePage();
  const props = await expenditureFormProps("small", user, await searchParams);
  return (
    <>
      <PageHeader title="Expenses" />
      <ExpenditureForm {...props} byAmount />
    </>
  );
}
