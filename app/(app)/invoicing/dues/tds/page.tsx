import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { TdsView } from "@/components/invoicing/tds-view";
import { getTdsPage } from "@/lib/invoicing-docs-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "TDS receivable" };

export default function Route({ searchParams }: PageProps<"/invoicing/dues/tds">) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <TdsView data={await getTdsPage(await searchParams)} />;
}
