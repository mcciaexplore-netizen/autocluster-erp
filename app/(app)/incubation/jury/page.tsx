import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { JuryRounds } from "@/components/incubation/jury-view";
import { getRounds } from "@/lib/incubation-more-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Jury rounds" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <JuryRounds data={await getRounds()} />;
}
