import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { EnquiryList } from "@/components/purchase/enquiry-list";
import { getEnquiryList } from "@/lib/purchase-enquiry-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Vendor enquiries" };

export default function EnquiriesPage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  return <EnquiryList data={await getEnquiryList()} />;
}
