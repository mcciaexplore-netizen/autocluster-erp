import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { AmcForm } from "@/components/maintenance/amc-form";
import { getAmcForm } from "@/lib/maintenance-data";

export const instant = false;

export const metadata: Metadata = { title: "Add an AMC" };

export default function NewAmcPage() {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <AmcForm data={await getAmcForm()} />;
}
