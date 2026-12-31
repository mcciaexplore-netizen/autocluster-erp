import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { ServiceRequests } from "@/components/incubation/requests-view";
import { getServiceRequests } from "@/lib/incubation-data";

/** Reads who is signed in, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Service requests" };

export default function Page(props: { searchParams: Promise<{ open?: string | string[] }> }) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body {...props} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Promise<{ open?: string | string[] }> }) {
  const { open } = await searchParams;
  return <ServiceRequests data={await getServiceRequests()} open={typeof open === "string" ? open : undefined} />;
}
