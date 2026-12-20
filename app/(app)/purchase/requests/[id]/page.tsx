import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { RequestForm } from "@/components/purchase/request-form";
import { Button } from "@/components/ui/button";
import { blobEnv } from "@/lib/blob";
import { getRequestPage } from "@/lib/purchase-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Purchase request" };

export default function Route({ params }: PageProps<"/purchase/requests/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/purchase/requests">
          <ArrowLeft aria-hidden /> Requests
        </Link>
      </Button>
      <Suspense fallback={<FormSkeleton />}>
        <Body params={params} />
      </Suspense>
    </>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getRequestPage(id);
  if (!data) notFound();
  return <RequestForm data={data} uploadEnv={blobEnv()} />;
}
