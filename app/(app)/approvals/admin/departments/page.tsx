import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/approvals/PageHeader";
import { MasterManager } from "@/components/approvals/MasterManager";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { requirePage } from "@/lib/approvals/guard";
import { listMaster } from "@/lib/approvals/masters";

/** Reads who is signed in (a 404 for anyone but the Support Admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Departments" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

/** The Budget form's Department list (besides the hub's own departments, which are shown there too and are changed in the hub). */
async function Body() {
  await requirePage("approvals_admin");
  const items = await listMaster("departments", true);
  return (
    <>
      <PageHeader title="Departments" intro="The Department dropdown on the Budget form, alongside the hub's own departments. Staff can add one by typing it on the form; rename or retire them here." />
      <MasterManager kind="departments" noun="department" items={items} />
    </>
  );
}
