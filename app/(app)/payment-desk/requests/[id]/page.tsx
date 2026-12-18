import type { Metadata } from "next";
import { Suspense } from "react";
import { SubmittedView } from "@/components/payadv/request/submitted-view";
import { Skeleton } from "@/components/ui/skeleton";
import { getRequestView } from "@/lib/payadv/data/requests";

/** Reads who is signed in and whether they may see this request (notFound() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Request" };

export default function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="mx-auto h-96 max-w-2xl rounded-2xl" />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const view = await getRequestView(id);
  return <SubmittedView view={view} />;
}
