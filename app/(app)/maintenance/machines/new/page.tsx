import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { NewEquipment } from "@/components/maintenance/new-equipment";
import { getNewEquipment } from "@/lib/maintenance-data";

export const instant = false;

export const metadata: Metadata = { title: "Add a machine" };

export default function NewMachinePage() {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <NewEquipment data={await getNewEquipment()} />;
}
