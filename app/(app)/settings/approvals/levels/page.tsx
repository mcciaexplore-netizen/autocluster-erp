import type { Metadata } from "next";
import { Suspense } from "react";
import { ApprovalLevels } from "@/components/approvals/ApprovalLevels";
import { PageHeader } from "@/components/approvals/PageHeader";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { requirePage } from "@/lib/approvals/guard";
import { allLevels, levelPickers } from "@/lib/approvals/levels";

/** Reads who is signed in (a 404 for anyone but an Approvals admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Approval levels" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  await requirePage("approvals_admin");
  const [forms, people] = await Promise.all([allLevels(), levelPickers()]);
  return (
    <>
      <PageHeader
        title="Approval levels"
        intro="Who approves each kind of request, level by level. A level can apply only within an amount range, so small amounts stop at the first level. Requests already submitted keep the route they were given."
      />
      <ApprovalLevels forms={forms} people={people} />
    </>
  );
}
