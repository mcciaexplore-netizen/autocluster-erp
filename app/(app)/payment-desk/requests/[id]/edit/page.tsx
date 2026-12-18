import type { Metadata } from "next";
import { Suspense } from "react";
import { CorrectionScreen } from "@/components/payadv/request/correction-screen";
import { Skeleton } from "@/components/ui/skeleton";
import { getCorrectionForm } from "@/lib/payadv/data/requests";

/** Reads who is signed in and whether this is their own sent-back request (notFound() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Correct and resubmit" };

export default function CorrectRequestPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="mx-auto h-96 max-w-4xl rounded-2xl" />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const correction = await getCorrectionForm(id);
  return <CorrectionScreen correction={correction} />;
}
