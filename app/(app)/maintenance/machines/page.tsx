import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { EquipmentList } from "@/components/maintenance/equipment-list";
import { getEquipmentList } from "@/lib/maintenance-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Machines" };

export default function MachinesPage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <EquipmentList data={await getEquipmentList()} />;
}
