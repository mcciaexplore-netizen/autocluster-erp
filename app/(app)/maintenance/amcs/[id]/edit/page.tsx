import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { AmcForm } from "@/components/maintenance/amc-form";
import { getAmcForm } from "@/lib/maintenance-data";

export const instant = false;

export const metadata: Metadata = { title: "Change an AMC" };

export default function EditAmcPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AmcForm data={await getAmcForm(id)} />;
}
