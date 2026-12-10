import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/approvals/PageHeader";
import { MasterManager } from "@/components/approvals/MasterManager";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { requirePage } from "@/lib/approvals/guard";
import { listMaster } from "@/lib/approvals/masters";

/** Reads who is signed in (a 404 for anyone but the Support Admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "HR Approval Categories" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  await requirePage("approvals_admin");
  const items = await listMaster("hr-categories", true);
  return (
    <>
      <PageHeader title="HR Approval Categories" intro="The Category dropdown on the HR form. Add a new one any time; it shows up for staff straight away." />
      <MasterManager kind="hr-categories" noun="HR category" items={items} />
    </>
  );
}
