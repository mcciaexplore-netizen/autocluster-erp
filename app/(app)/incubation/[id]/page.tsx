import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { IncubateeDetail } from "@/components/incubation/incubatee-detail";
import { getIncubatee } from "@/lib/incubation-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Incubatee" };

export default function Page(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body {...props} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  return <IncubateeDetail data={await getIncubatee((await params).id)} />;
}
