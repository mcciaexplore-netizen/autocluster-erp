import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { VendorForm } from "@/components/payadv/masters/vendor-form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { needPa } from "@/lib/payadv/context";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "New Vendor" };

export default function NewVendorPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2">
        <Link href="/payment-desk/vendors">
          <ArrowLeft aria-hidden /> Back to Vendors
        </Link>
      </Button>
      <PageHeader title="New Vendor" />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  await needPa("vendors.manage");
  return <VendorForm />;
}
