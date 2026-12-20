import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { RequestDetail } from "@/components/maintenance/request-detail";
import { getRequestDetail } from "@/lib/maintenance-data";

export const instant = false;

export const metadata: Metadata = { title: "Maintenance request" };

export default function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RequestDetail data={await getRequestDetail(id)} />;
}
