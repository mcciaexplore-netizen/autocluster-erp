import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { VendorForm } from "@/components/purchase/vendor-form";
import { VendorHistory } from "@/components/purchase/vendor-history";
import { Button } from "@/components/ui/button";
import { blobEnv } from "@/lib/blob";
import { getVendorHistory } from "@/lib/purchase-extras-data";
import { getVendorPage } from "@/lib/purchase-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Vendor" };

export default function Route({ params }: PageProps<"/purchase/vendors/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/purchase/vendors">
          <ArrowLeft aria-hidden /> Vendors
        </Link>
      </Button>
      <Suspense fallback={<ListSkeleton />}>
        <Body params={params} />
      </Suspense>
    </>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getVendorPage(id);
  if (!data) notFound();
  const history = data.id !== "new" ? await getVendorHistory(id) : null;
  return (
    <>
      <VendorForm data={data} uploadEnv={blobEnv()} />
      {history ? <VendorHistory data={history} /> : null}
    </>
  );
}
