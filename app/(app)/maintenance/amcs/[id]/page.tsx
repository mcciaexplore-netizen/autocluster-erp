import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { AmcDetail } from "@/components/maintenance/amc-detail";
import { getAmcDetail } from "@/lib/maintenance-data";

export const instant = false;

export const metadata: Metadata = { title: "AMC contract" };

export default function AmcPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AmcDetail data={await getAmcDetail(id)} />;
}
