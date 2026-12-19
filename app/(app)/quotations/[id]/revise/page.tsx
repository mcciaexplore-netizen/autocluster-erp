import type { Metadata } from "next";
import { FileWarning } from "lucide-react";
import { Suspense } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { QuotationBuilder } from "@/components/quotations/acdri/builder";
import { blobEnv } from "@/lib/blob";
import { getBuilderData } from "@/lib/quotes-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Revise quotation" };

export default function ReviseQuotationPage({ params }: PageProps<"/quotations/[id]/revise">) {
  return (
    <>
      <PageHeader title="Revise quotation" description="A revision or amendment keeps its own number (R1, R2 ...). A supplementary quotation adds work after the first one. The earlier version is always kept." />
      <Suspense fallback={<FormSkeleton />}>
        <Builder params={params} />
      </Suspense>
    </>
  );
}

async function Builder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getBuilderData({ quotationId: id, mode: "revise", uploadEnv: blobEnv() });
  if ("error" in data) return <EmptyState icon={FileWarning} title="This quotation cannot be revised" description={data.error} />;
  return <QuotationBuilder data={data} />;
}
