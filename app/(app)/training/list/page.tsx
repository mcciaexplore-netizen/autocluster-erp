import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { Catalogue } from "@/components/training/catalogue-view";
import { getCatalogue } from "@/lib/training-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Programme list" };

export default function ProgrammeCataloguePage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <Catalogue data={await getCatalogue()} />;
}
