import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { IncubateeList } from "@/components/incubation/incubatee-list";
import { getIncubatees } from "@/lib/incubation-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Incubation" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <IncubateeList data={await getIncubatees()} />;
}
