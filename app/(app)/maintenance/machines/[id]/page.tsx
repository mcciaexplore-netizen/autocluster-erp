import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { EquipmentDetail } from "@/components/maintenance/equipment-detail";
import { getEquipmentDetail } from "@/lib/maintenance-data";

export const instant = false;

export const metadata: Metadata = { title: "Machine" };

export default function MachinePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EquipmentDetail data={await getEquipmentDetail(id)} />;
}
