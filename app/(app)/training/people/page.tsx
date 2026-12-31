import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { TrainingPeople } from "@/components/training/people-view";
import { getTrainingPeople } from "@/lib/training-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Faculty and committee" };

export default function TrainingPeoplePage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <TrainingPeople data={await getTrainingPeople()} />;
}
