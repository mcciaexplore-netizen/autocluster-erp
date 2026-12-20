import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { RequestForm } from "@/components/maintenance/request-form";
import { getNewRequest } from "@/lib/maintenance-data";

export const instant = false;

export const metadata: Metadata = { title: "Raise a maintenance request" };

export default function NewRequestPage({ searchParams }: { searchParams: Promise<{ machine?: string }> }) {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: { searchParams: Promise<{ machine?: string }> }) {
  const { machine } = await searchParams;
  return <RequestForm data={await getNewRequest(machine)} />;
}
