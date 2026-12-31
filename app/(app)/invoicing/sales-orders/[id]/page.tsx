import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NextApproval } from "@/components/common/next-step";
import { ListSkeleton } from "@/components/common/form-skeleton";
import { SalesOrderView } from "@/components/invoicing/sales-order-view";
import { Button } from "@/components/ui/button";
import { blobEnv } from "@/lib/blob";
import { getSalesOrderPage } from "@/lib/invoicing-docs-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Sales order" };

export default function Route({ params }: PageProps<"/invoicing/sales-orders/[id]">) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 print:hidden">
        <Link href="/invoicing/sales-orders">
          <ArrowLeft aria-hidden /> Sales orders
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
  const data = await getSalesOrderPage(id);
  if (!data) notFound();
  return (
    <>
      <NextApproval kinds={["sales_order_cancel"]} id={id} />
      <SalesOrderView data={data} uploadEnv={blobEnv()} />
    </>
  );
}
