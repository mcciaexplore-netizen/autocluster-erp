import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { OptionLists } from "@/components/payadv/admin/option-lists";
import { BackLink } from "@/components/payadv/admin/shared";
import { getListsPage } from "@/lib/payadv/data/admin";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Dropdown lists" };

export default function ListsPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/settings/payment-desk">Payment Desk set-up</BackLink>
      <PageHeader title="Dropdown lists" description="The choices people pick from, such as the TDS percentages. Add, rename, reorder or switch one off." />
      <Suspense fallback={<FormSkeleton />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const { lists } = await getListsPage();
  return <OptionLists lists={lists} />;
}
