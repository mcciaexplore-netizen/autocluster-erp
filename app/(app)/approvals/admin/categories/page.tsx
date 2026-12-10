import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/approvals/PageHeader";
import { MasterManager } from "@/components/approvals/MasterManager";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { requirePage } from "@/lib/approvals/guard";
import { listMaster } from "@/lib/approvals/masters";

/** Reads who is signed in (a 404 for anyone but the Support Admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Expense Categories" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  await requirePage("approvals_admin");
  const items = await listMaster("categories", true);
  return (
    <>
      <PageHeader title="Expense Categories" intro="The Category dropdown on both expenditure forms. Items are never deleted, only made inactive, so old requests stay readable." />
      <MasterManager kind="categories" noun="category" items={items} />
    </>
  );
}
