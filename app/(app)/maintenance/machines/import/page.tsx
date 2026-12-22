import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { EquipmentImport } from "@/components/maintenance/equipment-import";
import { getImportPage } from "@/lib/maintenance-data";

export const instant = false;

export const metadata: Metadata = { title: "Import machines" };

export default function ImportMachinesPage() {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  await getImportPage(); // refuses anyone who may not add machines
  return (
    <>
      <PageHeader title="Import machines" description="Add many machines at once from an Excel or CSV file. You see every row, with its problems, before anything is saved." />
      <EquipmentImport />
    </>
  );
}
