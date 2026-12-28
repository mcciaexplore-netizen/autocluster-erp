import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { EnquiryWorkspace } from "@/components/purchase/enquiry-workspace";
import { Button } from "@/components/ui/button";
import { blobEnv } from "@/lib/blob";
import { getEnquiryPage } from "@/lib/purchase-enquiry-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Vendor enquiries" };

/** The id is the enquiry's (the CRM enquiry flagged Outsource), not a vendor enquiry's. */
export default function Route({ params }: PageProps<"/purchase/enquiries/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/purchase/enquiries">
          <ArrowLeft aria-hidden /> Vendor enquiries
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
  const data = await getEnquiryPage(id);
  if (!data) notFound();
  return <EnquiryWorkspace data={data} uploadEnv={blobEnv()} />;
}
