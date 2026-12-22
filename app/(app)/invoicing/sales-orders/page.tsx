import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { SalesOrderList } from "@/components/invoicing/lists";
import { getSalesOrderList } from "@/lib/invoicing-docs-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Sales orders" };

export default function Route({ searchParams }: PageProps<"/invoicing/sales-orders">) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <SalesOrderList data={await getSalesOrderList(await searchParams)} />;
}
