import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/approvals/PageHeader";
import { HrForm } from "@/components/approvals/RequestForms";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { hrFormProps } from "@/lib/approvals/form-data";
import { requirePage } from "@/lib/approvals/guard";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "HR" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  const user = await requirePage();
  return (
    <>
      <PageHeader title="HR" />
      <HrForm {...await hrFormProps(user)} />
    </>
  );
}
