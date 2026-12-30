import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { GrnForm } from "@/components/purchase/grn-form";
import { GrnVendorReport } from "@/components/purchase/grn-vendor-report";
import { PaymentLinks } from "@/components/purchase/payment-links";
import { Button } from "@/components/ui/button";
import { blobEnv } from "@/lib/blob";
import { getGrnVendorReport, getPaymentLinks } from "@/lib/purchase-extras-data";
import { getGrnPage } from "@/lib/purchase-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Goods receipt" };

export default function Route({ params }: PageProps<"/purchase/grn/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/purchase/grn">
          <ArrowLeft aria-hidden /> Goods receipt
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
  const data = await getGrnPage(id);
  if (!data) notFound();
  const payments = data.id && data.id !== "new" ? await getPaymentLinks("grn", id) : null;
  const report = data.id && data.id !== "new" && data.status !== "CANCELLED" ? await getGrnVendorReport(id) : null;
  return (
    <>
      <GrnForm data={data} uploadEnv={blobEnv()} />
      {report ? <GrnVendorReport grnId={id} data={report} uploadEnv={blobEnv()} /> : null}
      {payments ? <PaymentLinks data={payments} /> : null}
    </>
  );
}
