import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { ProgrammeList } from "@/components/training/programme-list";
import { getProgrammeList } from "@/lib/training-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Skill Development" };

export default function TrainingPage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <ProgrammeList data={await getProgrammeList()} />;
}
