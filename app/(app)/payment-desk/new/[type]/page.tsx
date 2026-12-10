import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { RequestForm } from "@/components/payadv/form/request-form";
import { Skeleton } from "@/components/ui/skeleton";
import { getNewRequestForm } from "@/lib/payadv/data/requests";

/** Reads who is signed in and what the organisation has switched on (404 / forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "New request" };

const INTRO = "Fill this form to request a payment. Fields marked Required must be completed. After submitting, you'll receive a reference number.";

export default function NewRequestFormPage({ params }: { params: Promise<{ type: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  const { config, prefill } = await getNewRequestForm(type);
  return (
    <div>
      <PageHeader title={config.title} description={INTRO} />
      <RequestForm config={config} prefill={prefill} />
    </div>
  );
}
