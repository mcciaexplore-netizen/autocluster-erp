import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NextStepOf } from "@/components/common/next-step";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PcsWorkspace } from "@/components/purchase/pcs-workspace";
import { Button } from "@/components/ui/button";
import { blobEnv } from "@/lib/blob";
import { getPcsPage } from "@/lib/purchase-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Quotations and PCS" };

export default function Route({ params }: PageProps<"/purchase/quotations/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/purchase/quotations">
          <ArrowLeft aria-hidden /> Quotations and PCS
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
  const data = await getPcsPage(id);
  if (!data) notFound();
  return (
    <>
      <NextStepOf kind="pcs" id={id} />
      <PcsWorkspace data={data} uploadEnv={blobEnv()} />
    </>
  );
}
