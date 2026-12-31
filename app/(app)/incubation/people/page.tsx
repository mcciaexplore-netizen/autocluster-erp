import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { IncubationPeople } from "@/components/incubation/people-view";
import { getIncPeople } from "@/lib/incubation-more-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Mentors and jury" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <IncubationPeople data={await getIncPeople()} />;
}
