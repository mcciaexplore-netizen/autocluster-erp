import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { BillsView } from "@/components/admin/bills-view";
import { PageHeader } from "@/components/common/page-header";
import { makeIncubateeDraftsAction } from "@/lib/actions/incubation";
import { getIncubationBills } from "@/lib/incubation-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Rent bills of the incubatees" };

export default function Page(props: { searchParams: Promise<{ month?: string | string[] }> }) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body {...props} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  const { month } = await searchParams;
  const { data, entityName } = await getIncubationBills(typeof month === "string" ? month : undefined);
  return (
    <div>
      <PageHeader title="Rent bills of the incubatees" />
      <BillsView data={data} make={makeIncubateeDraftsAction} path="/incubation/bills" hint={`Billed by ${entityName}. The Admin department adds the electricity of a bill that waits for a meter reading.`} />
    </div>
  );
}
