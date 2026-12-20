import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { EquipmentDetail } from "@/components/maintenance/equipment-detail";
import { getEquipmentDetail } from "@/lib/maintenance-data";

export const instant = false;

export const metadata: Metadata = { title: "Machine" };

export default function MachinePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ calibrate?: string }> }) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ calibrate?: string }> }) {
  const { id } = await params;
  const { calibrate } = await searchParams;
  return <EquipmentDetail data={await getEquipmentDetail(id)} openCalibration={calibrate === "1"} />;
}
